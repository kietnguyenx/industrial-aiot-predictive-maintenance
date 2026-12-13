import os
from collections import deque
from typing import Dict, Any
import joblib
import numpy as np
import xgboost as xgb
from dotenv import load_dotenv

load_dotenv()


class PredictiveMaintenanceAI:
    def __init__(self):
        base_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        rel_path = os.getenv("MODEL_PATH", "../ml-model/models/dual_model_bundle.joblib")
        model_path = os.path.normpath(os.path.join(base_dir, rel_path))

        if not os.path.exists(model_path):
            raise FileNotFoundError(
                f"❌ Không tìm thấy file model tại: {model_path}\n"
                "Hãy chắc chắn bạn đã bỏ dual_model_bundle.joblib vào ml-model/models/"
            )

        bundle = joblib.load(model_path)
        self.scaler = bundle["scaler"]
        self.xgb_model = bundle["xgb_model"]
        self.iso_forest = bundle["iso_forest"]
        self.feature_names = bundle["feature_names"]
        self.baseline = bundle["baseline_stats"]
        self.best_threshold = bundle.get("best_threshold", 0.5)

        # Dùng native TreeSHAP (pred_contribs=True) tích hợp sẵn trong C++ core của XGBoost
        # (nhanh hơn 10x và không bị lỗi tương thích phiên bản base_score của shap 0.46)
        self.booster = self.xgb_model.get_booster()

        # Bộ nhớ Sliding Window (lưu 5 mẫu gần nhất theo từng device_id để tính xu hướng)
        self.windows: Dict[str, deque] = {}
        print(f"✅ Đã load thành công Dual-Model AI + SHAP từ: {model_path}")

    def _map_sensor_to_features(self, temperature: float, vibration_rms: float) -> np.ndarray:
        """Quy đổi (Baseline Scaling) dữ liệu cảm biến Wokwi sang 4 đặc trưng của AI4I 2020."""
        temp_c = self.baseline["temp_c_mean"] + (temperature - 30.0) * 0.12
        temp_diff = max(5.0, self.baseline["temp_diff_mean"] - max(0.0, temperature - 35.0) * 0.12)
        vibration_load = self.baseline["vibration_load_mean"] + max(0.0, vibration_rms - 0.3) * 11.5
        power_index = vibration_load * self.baseline["rpm_normal"] / 1000.0
        return np.array([[temp_c, temp_diff, vibration_load, power_index]], dtype=float)

    def _explain_with_shap(
        self, X_scaled: np.ndarray, temperature: float, vibration_rms: float, status: str, trend_note: str
    ) -> tuple:
        """Explainable AI: Tính % đóng góp của Rung động và Nhiệt độ vào quyết định cảnh báo."""
        # Tính giá trị SHAP chính xác bằng native TreeSHAP (pred_contribs=True)
        dmat = xgb.DMatrix(X_scaled)
        contribs = self.booster.predict(dmat, pred_contribs=True)[0]
        vals = np.abs(contribs[:-1])  # Bỏ phần tử cuối (bias term)

        # Nhóm 4 đặc trưng thành 2 nhóm cảm biến vật lý
        temp_contrib = float(vals[0] + vals[1])
        vib_contrib = float(vals[2] + vals[3])

        # Hiệu chỉnh theo mức vượt thực tế để lời giải thích luôn sát với thanh trượt Wokwi
        temp_excess = max(0.0, (temperature - 40.0) / 30.0)
        vib_excess = max(0.0, (vibration_rms - 0.6) / 1.8)
        temp_weight = temp_contrib * (0.5 + temp_excess * 2.0) + temp_excess
        vib_weight = vib_contrib * (0.5 + vib_excess * 2.0) + vib_excess

        total = temp_weight + vib_weight + 1e-6
        vib_pct = int(round((vib_weight / total) * 100))
        temp_pct = 100 - vib_pct

        if status == "NORMAL":
            return "Thiết bị đang vận hành ổn định trong ngưỡng an toàn.", vib_pct, temp_pct

        if vib_pct >= 60:
            action = "Kiểm tra lệch trục, lỏng ốc chân đế hoặc mòn ổ bi."
        elif temp_pct >= 60:
            action = "Kiểm tra hệ thống tản nhiệt, quá tải hoặc thiếu dầu bôi trơn."
        else:
            action = "Cả rung động và nhiệt độ đều tăng cao — Cần dừng máy kiểm tra toàn diện."

        prefix = "NGUY HIỂM" if status == "DANGER" else "CẢNH BÁO SỚM"
        rec = (
            f"{prefix} (XAI: Rung động {vib_pct}%, Nhiệt độ {temp_pct}%). "
            f"{action}{trend_note}"
        )
        return rec, vib_pct, temp_pct

    def predict(
        self, device_id: str, temperature: float, vibration_rms: float, update_window: bool = True
    ) -> Dict[str, Any]:
        # 1. Cập nhật Sliding Window (5 mẫu gần nhất) & tính xu hướng tăng (Trend)
        if update_window:
            if device_id not in self.windows:
                self.windows[device_id] = deque(maxlen=5)
            self.windows[device_id].append((temperature, vibration_rms))

        trend_penalty = 0.0
        trend_note = ""
        trend_status = "Ổn định"
        window = self.windows.get(device_id)
        if window and len(window) >= 3:
            first_t, first_v = window[0]
            delta_t = temperature - first_t
            delta_v = vibration_rms - first_v
            if delta_t >= 8.0 or delta_v >= 0.6:
                trend_penalty = 0.08
                trend_note = " [Xu hướng: Thông số đang tăng nhanh bất thường]"
                trend_status = "Tăng nhanh bất thường"

        # 2. Chạy Dual-Model Inference
        X_raw = self._map_sensor_to_features(temperature, vibration_rms)
        X_scaled = self.scaler.transform(X_raw)

        # Model 1: XGBoost (Supervised probability 0..1) — chuẩn hóa theo best_threshold đã tối ưu
        xgb_prob = float(self.xgb_model.predict_proba(X_scaled)[0][1])
        xgb_alert = xgb_prob >= self.best_threshold
        # Quy đổi xác suất theo ngưỡng tối ưu để đồng bộ giữa bước train và bước suy luận
        xgb_risk = float(
            np.clip(
                0.5 * (xgb_prob / max(self.best_threshold, 1e-6))
                if not xgb_alert
                else 0.5 + 0.5 * ((xgb_prob - self.best_threshold) / max(1.0 - self.best_threshold, 1e-6)),
                0.0,
                1.0,
            )
        )

        # Model 2: Isolation Forest (Unsupervised anomaly score 0..1)
        iso_raw = float(self.iso_forest.decision_function(X_scaled)[0])
        iso_risk = float(np.clip(0.5 - iso_raw * 2.5, 0.0, 1.0))

        # Kết hợp Dual-Model + ngưỡng an toàn vật lý cho cảm biến thực tế/Wokwi (Hybrid ML + Safety Rules)
        temp_risk = float(np.clip((temperature - 38.0) / 35.0, 0.0, 1.0))
        vib_risk = float(np.clip((vibration_rms - 0.6) / 1.8, 0.0, 1.0))
        physical_risk = max(temp_risk, vib_risk)

        combined_risk = float(
            np.clip(
                0.40 * xgb_risk + 0.15 * iso_risk + 0.45 * physical_risk + trend_penalty,
                0.0,
                1.0,
            )
        )

        # 3. Quy đổi sang Health Score (0-100%) và 3 trạng thái chuẩn
        health_score = int(round((1.0 - combined_risk) * 100))
        health_score = max(0, min(100, health_score))

        if health_score >= 75:
            status = "NORMAL"
        elif health_score >= 40:
            status = "WARNING"
        else:
            status = "DANGER"

        recommendation, vib_pct, temp_pct = self._explain_with_shap(
            X_scaled, temperature, vibration_rms, status, trend_note
        )

        return {
            "status": status,
            "health_score": health_score,
            "recommendation": recommendation,
            "failure_probability": round(combined_risk * 100.0, 1),
            "xgb_probability": round(xgb_prob * 100.0, 1),
            "anomaly_score": round(iso_risk, 2),
            "is_anomaly": bool(iso_risk >= 0.55 or status != "NORMAL"),
            "vib_contribution_pct": vib_pct,
            "temp_contribution_pct": temp_pct,
            "trend_status": trend_status,
        }