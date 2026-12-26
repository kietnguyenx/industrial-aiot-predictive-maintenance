import base64
import hashlib
import hmac
import json
import logging
import os
import secrets
import time
from typing import Any, Dict, Optional

from fastapi import Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .database import get_db
from .models import User

logger = logging.getLogger(__name__)

PBKDF2_ALGORITHM = "pbkdf2_sha256"
PBKDF2_ITERATIONS = 260_000
DEFAULT_JWT_SECRET = "aiot-pdm-jwt-secret-change-in-prod-2026"
DEFAULT_JWT_EXPIRE_SECONDS = 86400
DUMMY_PASSWORD_HASH = (
    f"{PBKDF2_ALGORITHM}${PBKDF2_ITERATIONS}${'00' * 16}${'00' * 32}"
)

ADMIN_ONLY_DETAIL = (
    "Chỉ tài khoản Quản trị viên (Admin) mới có quyền điều khiển Relay và xác nhận bảo trì."
)
INVALID_CREDENTIALS_DETAIL = "Sai tên đăng nhập hoặc mật khẩu."
UNAUTHORIZED_DETAIL = "Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại."

bearer_scheme = HTTPBearer(auto_error=False)


def get_jwt_secret() -> str:
    return os.getenv("JWT_SECRET_KEY", "").strip() or DEFAULT_JWT_SECRET


def warn_if_default_jwt_secret() -> None:
    if not os.getenv("JWT_SECRET_KEY", "").strip():
        logger.warning(
            "SECURITY WARNING: JWT_SECRET_KEY is not set; falling back to default development secret. "
            "Configure a strong random JWT_SECRET_KEY environment variable in production."
        )


def get_jwt_expire_seconds() -> int:
    raw = os.getenv("JWT_EXPIRE_SECONDS", "").strip()
    if not raw:
        return DEFAULT_JWT_EXPIRE_SECONDS
    try:
        value = int(raw)
        return value if value > 0 else DEFAULT_JWT_EXPIRE_SECONDS
    except ValueError:
        return DEFAULT_JWT_EXPIRE_SECONDS


def hash_password(password: str) -> str:
    """Hash password with PBKDF2-HMAC-SHA256 (260,000 iterations, random 16-byte salt)."""
    salt = secrets.token_bytes(16)
    salt_hex = salt.hex()
    dk = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return f"{PBKDF2_ALGORITHM}${PBKDF2_ITERATIONS}${salt_hex}${dk.hex()}"


def verify_password(plain_password: str, stored_hash: str) -> bool:
    """Constant-time verification for PBKDF2-HMAC-SHA256 password hash."""
    if not plain_password or not stored_hash:
        return False
    try:
        algorithm, iter_str, salt_hex, expected_hash_hex = stored_hash.split("$", 3)
        if algorithm != PBKDF2_ALGORITHM:
            return False
        iterations = int(iter_str)
        if iterations <= 0:
            return False
        salt = bytes.fromhex(salt_hex)
    except (ValueError, TypeError):
        return False

    dk = hashlib.pbkdf2_hmac(
        "sha256",
        plain_password.encode("utf-8"),
        salt,
        iterations,
    )
    return hmac.compare_digest(dk.hex().encode("utf-8"), expected_hash_hex.encode("utf-8"))


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode((segment + padding).encode("ascii"))


def create_access_token(
    user: User,
    expires_in: Optional[int] = None,
    secret_key: Optional[str] = None,
) -> str:
    """Create a standard RFC 7519 HS256 JWT."""
    now = int(time.time())
    ttl = get_jwt_expire_seconds() if expires_in is None else int(expires_in)
    secret = get_jwt_secret() if secret_key is None else secret_key

    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": str(user.id),
        "username": user.username,
        "full_name": user.full_name,
        "role": user.role,
        "iat": now,
        "exp": now + ttl,
    }

    header_b64 = _b64url_encode(
        json.dumps(header, separators=(",", ":"), sort_keys=True).encode("utf-8")
    )
    payload_b64 = _b64url_encode(
        json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    )
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    signature = hmac.new(
        secret.encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    signature_b64 = _b64url_encode(signature)
    return f"{header_b64}.{payload_b64}.{signature_b64}"


def decode_access_token(
    token: str,
    secret_key: Optional[str] = None,
) -> Dict[str, Any]:
    """Verify HS256 signature and expiration, returning JWT payload claims."""
    if not token or not isinstance(token, str) or not token.isascii():
        raise _unauthorized_exception()

    parts = token.strip().split(".")
    if len(parts) != 3 or any(not p for p in parts):
        raise _unauthorized_exception()

    header_b64, payload_b64, signature_b64 = parts
    secret = get_jwt_secret() if secret_key is None else secret_key

    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
    except Exception:
        raise _unauthorized_exception()

    if not isinstance(header, dict) or header.get("alg") != "HS256":
        raise _unauthorized_exception()
    if header.get("typ") not in (None, "JWT"):
        raise _unauthorized_exception()

    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(
        secret.encode("utf-8"),
        signing_input,
        hashlib.sha256,
    ).digest()
    expected_sig_b64 = _b64url_encode(expected_sig)

    if not hmac.compare_digest(
        signature_b64.encode("ascii"),
        expected_sig_b64.encode("ascii"),
    ):
        raise _unauthorized_exception()

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        raise _unauthorized_exception()

    if not isinstance(payload, dict):
        raise _unauthorized_exception()

    exp = payload.get("exp")
    sub = payload.get("sub")
    if not isinstance(exp, (int, float)) or sub is None:
        raise _unauthorized_exception()

    if int(time.time()) >= int(exp):
        raise _unauthorized_exception()

    return payload


def _unauthorized_exception(detail: str = UNAUTHORIZED_DETAIL) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _resolve_user_from_token(token: Optional[str], db: Session) -> User:
    if not token:
        raise _unauthorized_exception()

    payload = decode_access_token(token)
    try:
        user_id = int(payload["sub"])
    except (TypeError, ValueError, KeyError):
        raise _unauthorized_exception()

    user = db.query(User).filter(User.id == user_id).first()
    if not user or not user.is_active:
        raise _unauthorized_exception()

    if payload.get("username") and user.username != payload.get("username"):
        raise _unauthorized_exception()

    return user


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    token = None
    if credentials and credentials.scheme.lower() == "bearer":
        token = credentials.credentials
    return _resolve_user_from_token(token, db)


def get_current_user_or_query(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
    token: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> User:
    raw_token = None
    if credentials and credentials.scheme.lower() == "bearer":
        raw_token = credentials.credentials
    elif token:
        raw_token = token
    return _resolve_user_from_token(raw_token, db)


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=ADMIN_ONLY_DETAIL,
        )
    return current_user


def seed_default_users(db: Session) -> int:
    """Idempotently seed default Admin and Staff accounts if they do not exist."""
    admin_password = os.getenv("SEED_ADMIN_PASSWORD", "").strip() or "Admin@123"
    staff_password = os.getenv("SEED_STAFF_PASSWORD", "").strip() or "Staff@123"

    default_accounts = [
        {
            "username": "admin",
            "password": admin_password,
            "full_name": "Quản trị viên (Kỹ sư trưởng)",
            "role": "admin",
        },
        {
            "username": "nhanvien",
            "password": staff_password,
            "full_name": "Nhân viên vận hành",
            "role": "staff",
        },
    ]

    created_count = 0
    for acct in default_accounts:
        existing = db.query(User).filter(User.username == acct["username"]).first()
        if existing:
            continue
        user = User(
            username=acct["username"],
            password_hash=hash_password(acct["password"]),
            full_name=acct["full_name"],
            role=acct["role"],
            is_active=True,
        )
        db.add(user)
        created_count += 1

    if created_count > 0:
        db.commit()

    return created_count
