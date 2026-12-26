import atexit
import base64
import json
import os
import shutil
import sys
import tempfile
import time
import unittest
from pathlib import Path

# ---------------------------------------------------------------------------
# Isolate database BEFORE importing app.main so Neon PostgreSQL is NEVER hit.
# ---------------------------------------------------------------------------
BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_TEMP_DIR = tempfile.mkdtemp(prefix="aiot_auth_test_")
_TEST_DB_PATH = Path(_TEMP_DIR) / "test_auth_rbac.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ["JWT_SECRET_KEY"] = "unit-test-jwt-secret-key-2026"
os.environ["JWT_EXPIRE_SECONDS"] = "86400"
os.environ["SEED_ADMIN_PASSWORD"] = "Admin@123"
os.environ["SEED_STAFF_PASSWORD"] = "Staff@123"
os.environ["DEVICE_API_KEY"] = ""

import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from starlette.websockets import WebSocketDisconnect  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402

from app.auth import (  # noqa: E402
    ADMIN_ONLY_DETAIL,
    INVALID_CREDENTIALS_DETAIL,
    create_access_token,
    decode_access_token,
    seed_default_users,
    verify_password,
)
from app.database import Base, engine as app_engine, get_db  # noqa: E402
from app.main import (  # noqa: E402
    _sanitize_csv_cell,
    active_websockets,
    alert_email_sent,
    app,
    danger_streak,
    relay_states,
)
from app.models import IncidentAlert, TelemetryLog, User  # noqa: E402

# Use a SQLite engine with check_same_thread=False for multi-threaded TestClient calls
_test_engine = create_engine(
    f"sqlite:///{_TEST_DB_PATH.as_posix()}",
    connect_args={"check_same_thread": False},
)
_TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=_test_engine)


def _override_get_db():
    db = _TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


app.dependency_overrides[get_db] = _override_get_db


def _cleanup():
    app.dependency_overrides.clear()
    _test_engine.dispose()
    app_engine.dispose()
    shutil.rmtree(_TEMP_DIR, ignore_errors=True)


atexit.register(_cleanup)


class TestAuthAndRBAC(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        Base.metadata.create_all(bind=_test_engine)
        cls._client_cm = TestClient(app)
        cls.client = cls._client_cm.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls._client_cm.__exit__(None, None, None)

    def _login(self, username: str, password: str):
        return self.client.post(
            "/api/v1/auth/login",
            json={"username": username, "password": password},
        )

    def _auth_header(self, token: str):
        return {"Authorization": f"Bearer {token}"}

    # 1. Seed idempotency & password hash format
    def test_01_seed_idempotency_and_password_hash(self):
        db = _TestingSessionLocal()
        try:
            created_again = seed_default_users(db)
            self.assertEqual(created_again, 0)

            users = db.query(User).order_by(User.id.asc()).all()
            usernames = [u.username for u in users]
            self.assertIn("admin", usernames)
            self.assertIn("nhanvien", usernames)
            self.assertEqual(len([u for u in users if u.username == "admin"]), 1)
            self.assertEqual(len([u for u in users if u.username == "nhanvien"]), 1)

            admin_user = db.query(User).filter(User.username == "admin").first()
            staff_user = db.query(User).filter(User.username == "nhanvien").first()
            self.assertTrue(admin_user.password_hash.startswith("pbkdf2_sha256$260000$"))
            self.assertTrue(staff_user.password_hash.startswith("pbkdf2_sha256$260000$"))
            self.assertTrue(verify_password("Admin@123", admin_user.password_hash))
            self.assertTrue(verify_password("Staff@123", staff_user.password_hash))
            self.assertFalse(verify_password("wrong", admin_user.password_hash))
        finally:
            db.close()

    # 2. Admin & Staff Login + Wrong credentials
    def test_02_login_admin_staff_and_invalid(self):
        res_admin = self._login("admin", "Admin@123")
        self.assertEqual(res_admin.status_code, 200)
        body = res_admin.json()
        self.assertEqual(body["token_type"], "bearer")
        self.assertEqual(body["expires_in"], 86400)
        self.assertTrue(isinstance(body["access_token"], str) and body["access_token"].count(".") == 2)
        self.assertEqual(
            set(body["user"].keys()),
            {"id", "username", "full_name", "role"},
        )
        self.assertEqual(body["user"]["username"], "admin")
        self.assertEqual(body["user"]["full_name"], "Quản trị viên (Kỹ sư trưởng)")
        self.assertEqual(body["user"]["role"], "admin")

        claims = decode_access_token(body["access_token"])
        self.assertEqual(claims["sub"], str(body["user"]["id"]))
        self.assertEqual(claims["username"], "admin")
        self.assertEqual(claims["role"], "admin")
        self.assertEqual(claims["exp"] - claims["iat"], 86400)

        res_staff = self._login("nhanvien", "Staff@123")
        self.assertEqual(res_staff.status_code, 200)
        staff_body = res_staff.json()
        self.assertEqual(staff_body["token_type"], "bearer")
        self.assertEqual(staff_body["user"]["username"], "nhanvien")
        self.assertEqual(staff_body["user"]["full_name"], "Nhân viên vận hành")
        self.assertEqual(staff_body["user"]["role"], "staff")

        res_wrong_pw = self._login("admin", "WrongPassword!")
        self.assertEqual(res_wrong_pw.status_code, 401)
        self.assertEqual(res_wrong_pw.json()["detail"], INVALID_CREDENTIALS_DETAIL)

        res_wrong_user = self._login("nonexistent", "Admin@123")
        self.assertEqual(res_wrong_user.status_code, 401)
        self.assertEqual(res_wrong_user.json()["detail"], INVALID_CREDENTIALS_DETAIL)

    # 3. /auth/me & /auth/users
    def test_03_auth_me_and_users(self):
        admin_token = self._login("admin", "Admin@123").json()["access_token"]
        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]

        # /auth/me without token -> 401
        self.assertEqual(self.client.get("/api/v1/auth/me").status_code, 401)
        # /auth/me with query param token only -> 401 (only CSV supports ?token=)
        self.assertEqual(
            self.client.get(f"/api/v1/auth/me?token={admin_token}").status_code, 401
        )

        # /auth/me with Bearer tokens -> 200
        me_admin = self.client.get("/api/v1/auth/me", headers=self._auth_header(admin_token))
        self.assertEqual(me_admin.status_code, 200)
        self.assertEqual(set(me_admin.json().keys()), {"id", "username", "full_name", "role"})
        self.assertEqual(me_admin.json()["role"], "admin")

        me_staff = self.client.get("/api/v1/auth/me", headers=self._auth_header(staff_token))
        self.assertEqual(me_staff.status_code, 200)
        self.assertEqual(me_staff.json()["role"], "staff")

        # /auth/users unauthenticated -> 401
        self.assertEqual(self.client.get("/api/v1/auth/users").status_code, 401)

        # /auth/users as staff -> 403
        users_staff = self.client.get(
            "/api/v1/auth/users", headers=self._auth_header(staff_token)
        )
        self.assertEqual(users_staff.status_code, 403)
        self.assertEqual(users_staff.json()["detail"], ADMIN_ONLY_DETAIL)

        # /auth/users as admin -> 200 without password_hash
        users_admin = self.client.get(
            "/api/v1/auth/users", headers=self._auth_header(admin_token)
        )
        self.assertEqual(users_admin.status_code, 200)
        items = users_admin.json()
        self.assertGreaterEqual(len(items), 2)
        for item in items:
            self.assertEqual(
                set(item.keys()),
                {"id", "username", "full_name", "role", "is_active", "created_at"},
            )
            self.assertNotIn("password_hash", item)

    # 4. Unauthenticated access to all protected routes returns 401
    def test_04_unauthenticated_access_returns_401(self):
        self.assertEqual(self.client.get("/api/v1/telemetry/latest").status_code, 401)
        self.assertEqual(self.client.get("/api/v1/telemetry/history").status_code, 401)
        self.assertEqual(self.client.get("/api/v1/alerts").status_code, 401)
        self.assertEqual(
            self.client.post(
                "/api/v1/predict/simulate",
                json={"temperature": 45.0, "vibration_rms": 0.5},
            ).status_code,
            401,
        )
        self.assertEqual(self.client.get("/api/v1/export/csv").status_code, 401)
        self.assertEqual(
            self.client.post(
                "/api/v1/control/relay",
                json={"device_id": "motor_01", "relay_command": False, "note": "test"},
            ).status_code,
            401,
        )

    # 5. Public health + Wokwi ESP32 POST /telemetry without JWT (+ optional DEVICE_API_KEY)
    def test_05_public_health_and_wokwi_telemetry(self):
        self.assertEqual(self.client.get("/health").status_code, 200)
        self.assertEqual(self.client.get("/").status_code, 200)

        # Normal reading without JWT
        res_ok = self.client.post(
            "/api/v1/telemetry",
            json={"device_id": "motor_01", "temperature": 35.0, "vibration_rms": 0.35},
        )
        self.assertEqual(res_ok.status_code, 200)
        self.assertIn("relay_command", res_ok.json())

        # High reading to generate an unresolved IncidentAlert for relay audit test
        res_danger = self.client.post(
            "/api/v1/telemetry",
            json={"device_id": "motor_01", "temperature": 85.0, "vibration_rms": 2.8},
        )
        self.assertEqual(res_danger.status_code, 200)

        # Optional X-Device-Key enforcement when DEVICE_API_KEY env var is set
        os.environ["DEVICE_API_KEY"] = "esp32-secret-key"
        try:
            self.assertEqual(
                self.client.post(
                    "/api/v1/telemetry",
                    json={"device_id": "motor_01", "temperature": 36.0, "vibration_rms": 0.4},
                ).status_code,
                401,
            )
            self.assertEqual(
                self.client.post(
                    "/api/v1/telemetry",
                    headers={"X-Device-Key": "wrong-key"},
                    json={"device_id": "motor_01", "temperature": 36.0, "vibration_rms": 0.4},
                ).status_code,
                401,
            )
            self.assertEqual(
                self.client.post(
                    "/api/v1/telemetry",
                    headers=httpx.Headers([(b"x-device-key", b"k\xe9y-non-ascii")]),
                    json={"device_id": "motor_01", "temperature": 36.0, "vibration_rms": 0.4},
                ).status_code,
                401,
            )
            self.assertEqual(
                self.client.post(
                    "/api/v1/telemetry",
                    headers={"X-Device-Key": "esp32-secret-key"},
                    json={"device_id": "motor_01", "temperature": 36.0, "vibration_rms": 0.4},
                ).status_code,
                200,
            )
        finally:
            os.environ["DEVICE_API_KEY"] = ""

    # 6. Staff permissions (read + simulate + CSV via header & query) and RBAC denial on relay
    def test_06_staff_can_read_and_export_but_cannot_control_relay(self):
        # Ensure telemetry exists
        self.client.post(
            "/api/v1/telemetry",
            json={"device_id": "motor_01", "temperature": 38.0, "vibration_rms": 0.45},
        )

        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]
        headers = self._auth_header(staff_token)

        self.assertEqual(
            self.client.get("/api/v1/telemetry/latest", headers=headers).status_code, 200
        )
        self.assertEqual(
            self.client.get("/api/v1/telemetry/history", headers=headers).status_code, 200
        )
        self.assertEqual(
            self.client.get("/api/v1/alerts", headers=headers).status_code, 200
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/predict/simulate",
                headers=headers,
                json={"temperature": 55.0, "vibration_rms": 1.2},
            ).status_code,
            200,
        )

        # CSV export via Bearer header
        csv_header = self.client.get("/api/v1/export/csv", headers=headers)
        self.assertEqual(csv_header.status_code, 200)
        self.assertIn("text/csv", csv_header.headers["content-type"])
        self.assertIn("Device ID", csv_header.text)

        # CSV export via ?token= query param
        csv_query = self.client.get(f"/api/v1/export/csv?token={staff_token}")
        self.assertEqual(csv_query.status_code, 200)
        self.assertIn("Device ID", csv_query.text)

        # Staff attempting relay control -> 403
        relay_res = self.client.post(
            "/api/v1/control/relay",
            headers=headers,
            json={"device_id": "motor_01", "relay_command": False, "note": "Staff thử tắt"},
        )
        self.assertEqual(relay_res.status_code, 403)
        self.assertEqual(relay_res.json()["detail"], ADMIN_ONLY_DETAIL)

    # 7. Admin relay control succeeds and records [admin] in audit note
    def test_07_admin_relay_control_and_audit_trail(self):
        # Create an unresolved DANGER alert
        self.client.post(
            "/api/v1/telemetry",
            json={"device_id": "motor_audit", "temperature": 90.0, "vibration_rms": 3.0},
        )

        admin_token = self._login("admin", "Admin@123").json()["access_token"]
        headers = self._auth_header(admin_token)

        res = self.client.post(
            "/api/v1/control/relay",
            headers=headers,
            json={
                "device_id": "motor_audit",
                "relay_command": True,
                "note": "Đã thay vòng bi và tra dầu",
            },
        )
        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertTrue(body["relay_state"])
        self.assertEqual(body["operated_by"], "admin")
        self.assertEqual(body["note"], "[admin] Đã thay vòng bi và tra dầu")

        alerts_res = self.client.get(
            "/api/v1/alerts?device_id=motor_audit", headers=headers
        )
        self.assertEqual(alerts_res.status_code, 200)
        alerts = alerts_res.json()
        self.assertGreaterEqual(len(alerts), 1)
        self.assertTrue(alerts[0]["is_resolved"])
        self.assertEqual(
            alerts[0]["resolved_note"], "[admin] Đã thay vòng bi và tra dầu"
        )

    # 8. Tampered, expired, alg:none, and inactive-user tokens all return 401
    def test_08_tampered_and_expired_jwt_return_401(self):
        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]
        header_b64, payload_b64, sig_b64 = staff_token.split(".")

        # Tamper payload: escalate role from staff -> admin without re-signing
        padding = "=" * (-len(payload_b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(payload_b64 + padding).decode("utf-8"))
        payload["role"] = "admin"
        tampered_payload_b64 = (
            base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8"))
            .rstrip(b"=")
            .decode("ascii")
        )
        tampered_token = f"{header_b64}.{tampered_payload_b64}.{sig_b64}"
        self.assertEqual(
            self.client.get(
                "/api/v1/auth/me", headers=self._auth_header(tampered_token)
            ).status_code,
            401,
        )

        # Tamper signature
        bad_sig = ("A" if sig_b64[0] != "A" else "B") + sig_b64[1:]
        self.assertEqual(
            self.client.get(
                "/api/v1/auth/me",
                headers=self._auth_header(f"{header_b64}.{payload_b64}.{bad_sig}"),
            ).status_code,
            401,
        )

        # alg: none attack
        none_header_b64 = (
            base64.urlsafe_b64encode(json.dumps({"alg": "none", "typ": "JWT"}).encode("utf-8"))
            .rstrip(b"=")
            .decode("ascii")
        )
        none_token = f"{none_header_b64}.{payload_b64}.signature"
        self.assertEqual(
            self.client.get(
                "/api/v1/auth/me", headers=self._auth_header(none_token)
            ).status_code,
            401,
        )

        # Expired token
        db = _TestingSessionLocal()
        try:
            admin_user = db.query(User).filter(User.username == "admin").first()
            expired_token = create_access_token(admin_user, expires_in=-10)
        finally:
            db.close()

        self.assertEqual(
            self.client.get(
                "/api/v1/auth/me", headers=self._auth_header(expired_token)
            ).status_code,
            401,
        )
        self.assertEqual(
            self.client.get(f"/api/v1/export/csv?token={expired_token}").status_code,
            401,
        )

        # Deactivated user -> 401
        db = _TestingSessionLocal()
        try:
            temp_user = User(
                username="inactive_user",
                password_hash="pbkdf2_sha256$260000$00$00",
                full_name="Inactive User",
                role="staff",
                is_active=False,
            )
            db.add(temp_user)
            db.commit()
            db.refresh(temp_user)
            inactive_token = create_access_token(temp_user, expires_in=3600)
        finally:
            db.close()

        self.assertEqual(
            self.client.get(
                "/api/v1/auth/me", headers=self._auth_header(inactive_token)
            ).status_code,
            401,
        )

        # Non-ASCII tokens must cleanly return 401 (never unhandled 500)
        self.assertEqual(
            self.client.get(
                "/api/v1/export/csv?token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.%C3%A9.sig"
            ).status_code,
            401,
        )
        self.assertEqual(
            self.client.get(
                "/api/v1/export/csv?token=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.%C3%A9"
            ).status_code,
            401,
        )

    # 9. Public registration enforces staff role, PBKDF2 hashing, validation & 409 duplicate check
    def test_09_register_account_validation_and_rbac(self):
        # Extra role="admin" in body MUST be ignored; user must be created as "staff"
        reg_res = self.client.post(
            "/api/v1/auth/register",
            json={
                "username": "  KySu.Moi_01  ",
                "password": "Password123",
                "full_name": "  Nguyễn Văn Kỹ Sư  ",
                "role": "admin",
            },
        )
        self.assertEqual(reg_res.status_code, 201)
        body = reg_res.json()
        self.assertEqual(body["token_type"], "bearer")
        self.assertEqual(body["expires_in"], 86400)
        self.assertTrue(body["access_token"].count(".") == 2)
        self.assertEqual(body["user"]["username"], "kysu.moi_01")
        self.assertEqual(body["user"]["full_name"], "Nguyễn Văn Kỹ Sư")
        self.assertEqual(body["user"]["role"], "staff")

        # Verify password hash in DB uses PBKDF2-HMAC-SHA256
        db = _TestingSessionLocal()
        try:
            db_user = db.query(User).filter(User.username == "kysu.moi_01").first()
            self.assertIsNotNone(db_user)
            self.assertEqual(db_user.role, "staff")
            self.assertTrue(db_user.is_active)
            self.assertTrue(db_user.password_hash.startswith("pbkdf2_sha256$260000$"))
            self.assertTrue(verify_password("Password123", db_user.password_hash))
        finally:
            db.close()

        # New user can immediately read telemetry & export CSV, but gets 403 on relay control
        new_token = body["access_token"]
        headers = self._auth_header(new_token)
        self.assertEqual(
            self.client.get("/api/v1/telemetry/latest", headers=headers).status_code, 200
        )
        self.assertEqual(
            self.client.get(f"/api/v1/export/csv?token={new_token}").status_code, 200
        )
        relay_res = self.client.post(
            "/api/v1/control/relay",
            headers=headers,
            json={"device_id": "motor_01", "relay_command": False, "note": "Thử tắt"},
        )
        self.assertEqual(relay_res.status_code, 403)
        self.assertEqual(relay_res.json()["detail"], ADMIN_ONLY_DETAIL)

        # Duplicate username (case-insensitive) -> 409 Conflict
        dup_res = self.client.post(
            "/api/v1/auth/register",
            json={
                "username": "KYSU.MOI_01",
                "password": "AnotherPassword123",
                "full_name": "Người Trùng Tên",
            },
        )
        self.assertEqual(dup_res.status_code, 409)
        self.assertEqual(
            dup_res.json()["detail"],
            "Tên đăng nhập đã tồn tại. Vui lòng chọn tên khác.",
        )

        # Duplicate against seeded admin -> 409 Conflict
        dup_admin = self.client.post(
            "/api/v1/auth/register",
            json={
                "username": "Admin",
                "password": "AnotherPassword123",
                "full_name": "Fake Admin",
            },
        )
        self.assertEqual(dup_admin.status_code, 409)

        # Validation failures -> 400
        # Short password (< 6)
        short_pw = self.client.post(
            "/api/v1/auth/register",
            json={"username": "valid_user", "password": "12345", "full_name": "Valid Name"},
        )
        self.assertIn(short_pw.status_code, (400, 422))

        # Invalid username chars (spaces/special chars)
        bad_user = self.client.post(
            "/api/v1/auth/register",
            json={"username": "bad user!", "password": "Password123", "full_name": "Valid Name"},
        )
        self.assertIn(bad_user.status_code, (400, 422))

        # Short username (< 3)
        short_user = self.client.post(
            "/api/v1/auth/register",
            json={"username": "ab", "password": "Password123", "full_name": "Valid Name"},
        )
        self.assertIn(short_user.status_code, (400, 422))

        # Short full_name (< 2)
        short_name = self.client.post(
            "/api/v1/auth/register",
            json={"username": "valid_user2", "password": "Password123", "full_name": "A"},
        )
        self.assertIn(short_name.status_code, (400, 422))

    # 10. Admin role management PATCH /api/v1/auth/users/{id}/role
    def test_10_admin_update_user_role(self):
        admin_login = self._login("admin", "Admin@123").json()
        admin_id = admin_login["user"]["id"]
        admin_headers = self._auth_header(admin_login["access_token"])

        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]
        staff_headers = self._auth_header(staff_token)

        # Register a fresh staff account to promote
        reg = self.client.post(
            "/api/v1/auth/register",
            json={
                "username": "promo_target",
                "password": "Password123",
                "full_name": "Kỹ thuật viên nâng quyền",
            },
        )
        self.assertEqual(reg.status_code, 201)
        target_id = reg.json()["user"]["id"]
        target_token = reg.json()["access_token"]
        target_headers = self._auth_header(target_token)

        # Staff attempting PATCH role -> 403
        staff_patch = self.client.patch(
            f"/api/v1/auth/users/{target_id}/role",
            headers=staff_headers,
            json={"role": "admin"},
        )
        self.assertEqual(staff_patch.status_code, 403)

        # Unauthenticated PATCH role -> 401
        self.assertEqual(
            self.client.patch(
                f"/api/v1/auth/users/{target_id}/role",
                json={"role": "admin"},
            ).status_code,
            401,
        )

        # Admin cannot self-demote -> 400
        self_demote = self.client.patch(
            f"/api/v1/auth/users/{admin_id}/role",
            headers=admin_headers,
            json={"role": "staff"},
        )
        self.assertEqual(self_demote.status_code, 400)
        self.assertEqual(
            self_demote.json()["detail"],
            "Không thể tự hạ quyền tài khoản đang đăng nhập.",
        )

        # Missing user id -> 404
        missing_res = self.client.patch(
            "/api/v1/auth/users/999999/role",
            headers=admin_headers,
            json={"role": "admin"},
        )
        self.assertEqual(missing_res.status_code, 404)
        self.assertEqual(missing_res.json()["detail"], "Không tìm thấy tài khoản.")

        # Admin promotes promo_target to admin -> 200
        promote_res = self.client.patch(
            f"/api/v1/auth/users/{target_id}/role",
            headers=admin_headers,
            json={"role": "admin"},
        )
        self.assertEqual(promote_res.status_code, 200)
        promoted_body = promote_res.json()
        self.assertEqual(promoted_body["id"], target_id)
        self.assertEqual(promoted_body["role"], "admin")
        self.assertNotIn("password_hash", promoted_body)

        # Promoted user can now control relay -> 200 with [promo_target] audit note
        relay_ok = self.client.post(
            "/api/v1/control/relay",
            headers=target_headers,
            json={
                "device_id": "motor_01",
                "relay_command": True,
                "note": "Admin mới xác nhận bảo trì",
            },
        )
        self.assertEqual(relay_ok.status_code, 200)
        self.assertEqual(relay_ok.json()["operated_by"], "promo_target")
        self.assertEqual(
            relay_ok.json()["note"], "[promo_target] Admin mới xác nhận bảo trì"
        )

        # Admin demotes promo_target back to staff -> 200 and relay access immediately revoked (403)
        demote_res = self.client.patch(
            f"/api/v1/auth/users/{target_id}/role",
            headers=admin_headers,
            json={"role": "staff"},
        )
        self.assertEqual(demote_res.status_code, 200)
        self.assertEqual(demote_res.json()["role"], "staff")

        relay_revoked = self.client.post(
            "/api/v1/control/relay",
            headers=target_headers,
            json={"device_id": "motor_01", "relay_command": False, "note": "Sau hạ quyền"},
        )
        self.assertEqual(relay_revoked.status_code, 403)

    # 11. WebSocket /ws/telemetry enforces JWT auth (1008 on missing/invalid, accepts valid)
    def test_11_websocket_telemetry_requires_jwt(self):
        # Missing token -> rejected with 1008
        with self.assertRaises(WebSocketDisconnect) as ctx_missing:
            with self.client.websocket_connect("/ws/telemetry"):
                pass
        self.assertEqual(ctx_missing.exception.code, 1008)

        # Invalid token -> rejected with 1008
        with self.assertRaises(WebSocketDisconnect) as ctx_bad:
            with self.client.websocket_connect("/ws/telemetry?token=bad.jwt.sig"):
                pass
        self.assertEqual(ctx_bad.exception.code, 1008)
        self.assertEqual(len(active_websockets), 0)

        # Valid token via ?token= -> accepted and cleaned up after disconnect
        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]
        with self.client.websocket_connect(f"/ws/telemetry?token={staff_token}") as ws:
            self.assertEqual(len(active_websockets), 1)
            res = self.client.post(
                "/api/v1/telemetry",
                json={"device_id": "motor_ws", "temperature": 34.0, "vibration_rms": 0.32},
            )
            self.assertEqual(res.status_code, 200)
            msg = ws.receive_json()
            self.assertEqual(msg["device_id"], "motor_ws")
            self.assertEqual(msg["status"], "NORMAL")
        for _ in range(25):
            if len(active_websockets) == 0:
                break
            time.sleep(0.02)
        self.assertEqual(len(active_websockets), 0)

        # Valid token via Authorization header -> accepted and cleaned up
        with self.client.websocket_connect(
            "/ws/telemetry", headers=self._auth_header(staff_token)
        ):
            self.assertEqual(len(active_websockets), 1)
        for _ in range(25):
            if len(active_websockets) == 0:
                break
            time.sleep(0.02)
        self.assertEqual(len(active_websockets), 0)

    # 12. Query limit & sensor input bounds return 422
    def test_12_input_and_query_bounds(self):
        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]
        headers = self._auth_header(staff_token)

        # Query limits out of bounds -> 422
        self.assertEqual(
            self.client.get("/api/v1/telemetry/history?limit=99999", headers=headers).status_code,
            422,
        )
        self.assertEqual(
            self.client.get("/api/v1/telemetry/history?limit=0", headers=headers).status_code,
            422,
        )
        self.assertEqual(
            self.client.get("/api/v1/alerts?limit=99999", headers=headers).status_code,
            422,
        )
        self.assertEqual(
            self.client.get("/api/v1/export/csv?limit=99999", headers=headers).status_code,
            422,
        )

        # Telemetry out-of-bounds, NaN, and oversized device_id -> 422
        self.assertEqual(
            self.client.post(
                "/api/v1/telemetry",
                json={"device_id": "motor_01", "temperature": 999.0, "vibration_rms": 0.4},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/telemetry",
                json={"device_id": "motor_01", "temperature": -100.0, "vibration_rms": 0.4},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/telemetry",
                json={"device_id": "motor_01", "temperature": 35.0, "vibration_rms": 60.0},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/telemetry",
                json={"device_id": "x" * 51, "temperature": 35.0, "vibration_rms": 0.4},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/telemetry",
                content='{"device_id":"motor_01","temperature":NaN,"vibration_rms":0.4}',
                headers={"Content-Type": "application/json"},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/telemetry",
                content='{"device_id":"motor_01","temperature":Infinity,"vibration_rms":0.4}',
                headers={"Content-Type": "application/json"},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/v1/predict/simulate",
                headers=headers,
                json={"temperature": 600.0, "vibration_rms": 0.5},
            ).status_code,
            422,
        )

    # 13. CSV formula injection escaping and safe Content-Disposition filename
    def test_13_csv_formula_escaping_and_safe_filename(self):
        self.assertEqual(_sanitize_csv_cell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0")
        self.assertEqual(_sanitize_csv_cell("+1+1"), "'+1+1")
        self.assertEqual(_sanitize_csv_cell("-2+3"), "'-2+3")
        self.assertEqual(_sanitize_csv_cell("@SUM(A1)"), "'@SUM(A1)")
        self.assertEqual(_sanitize_csv_cell("\t=1"), "'\t=1")
        self.assertEqual(_sanitize_csv_cell("motor_01"), "motor_01")

        malicious_dev = '=CMD|"calc"!A0'
        db = _TestingSessionLocal()
        try:
            db.add(
                TelemetryLog(
                    device_id=malicious_dev,
                    temperature=42.5,
                    vibration_rms=0.55,
                    health_score=85,
                    status="NORMAL",
                    relay_state=True,
                    recommendation="=HYPERLINK(\"http://evil\")",
                )
            )
            db.commit()
        finally:
            db.close()

        staff_token = self._login("nhanvien", "Staff@123").json()["access_token"]
        res = self.client.get(
            "/api/v1/export/csv",
            params={"device_id": malicious_dev},
            headers=self._auth_header(staff_token),
        )
        self.assertEqual(res.status_code, 200)
        disposition = res.headers.get("content-disposition", "")
        self.assertIn('filename="CMD__calc__A0_telemetry_report.csv"', disposition)
        self.assertNotIn("=", disposition.split("filename=")[1])
        self.assertIn("'=CMD|", res.text)
        self.assertIn("'=HYPERLINK", res.text)

    # 14. Relay state hydrates from DB after simulated Render restart (cache clear)
    def test_14_relay_state_hydration_after_restart(self):
        dev = "motor_restart_test"
        # Two consecutive DANGER readings trip the relay OFF and persist relay_state=False in DB
        res1 = self.client.post(
            "/api/v1/telemetry",
            json={"device_id": dev, "temperature": 90.0, "vibration_rms": 3.0},
        )
        self.assertEqual(res1.status_code, 200)
        res2 = self.client.post(
            "/api/v1/telemetry",
            json={"device_id": dev, "temperature": 92.0, "vibration_rms": 3.2},
        )
        self.assertEqual(res2.status_code, 200)
        self.assertFalse(res2.json()["relay_command"])

        # Simulate process restart by clearing in-memory state dicts
        relay_states.clear()
        danger_streak.clear()
        alert_email_sent.clear()

        # Next NORMAL reading MUST hydrate relay_state=False from DB (never silently turn ON)
        res3 = self.client.post(
            "/api/v1/telemetry",
            json={"device_id": dev, "temperature": 33.0, "vibration_rms": 0.3},
        )
        self.assertEqual(res3.status_code, 200)
        self.assertFalse(res3.json()["relay_command"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
