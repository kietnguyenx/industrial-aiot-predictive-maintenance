import os
import urllib.request
import joblib
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt
import seaborn as sns
import shap

from sklearn.model_selection import train_test_split
from sklearn.preprocessing import StandardScaler
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier, IsolationForest
from sklearn.metrics import (
    accuracy_score,
    precision_score,
    recall_score,
    f1_score,
    roc_auc_score,
    confusion_matrix,
    roc_curve,
)
from imblearn.over_sampling import SMOTE
from xgboost import XGBClassifier

# 1. CẤU HÌNH ĐƯỜNG DẪN
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_PATH = os.path.join(BASE_DIR, "data", "ai4i2020.csv")
MODELS_DIR = os.path.join(BASE_DIR, "models")
PLOTS_DIR = os.path.join(BASE_DIR, "plots")
os.makedirs(os.path.dirname(DATA_PATH), exist_ok=True)
os.makedirs(MODELS_DIR, exist_ok=True)
os.makedirs(PLOTS_DIR, exist_ok=True)

DATASET_URL = (
    "https://archive.ics.uci.edu/ml/machine-learning-databases/00601/ai4i2020.csv"
)


def download_dataset():
    if not os.path.exists(DATA_PATH):
        print("⏳ Đang tải bộ dữ liệu chuẩn AI4I 2020 từ UCI...")
        urllib.request.urlretrieve(DATASET_URL, DATA_PATH)
        print(f"✅ Đã tải xong và lưu tại: {DATA_PATH}")
    else:
        print(f"✅ Đã tìm thấy dữ liệu sẵn có: {DATA_PATH}")


def load_and_prepare_data():
    df = pd.read_csv(DATA_PATH)
    print(f"\n📊 Tổng số mẫu dữ liệu: {len(df)}")
    print("Phân bố nhãn (0 = Bình thường, 1 = Lỗi):")
    print(df["Machine failure"].value_counts())

    # Tạo 4 đặc trưng vật lý dễ quy đổi từ cảm biến Wokwi (Nhiệt độ + Độ rung)
    df["temp_c"] = df["Process temperature [K]"] - 273.15
    df["temp_diff"] = df["Process temperature [K]"] - df["Air temperature [K]"]
    df["vibration_load"] = df["Torque [Nm]"]
    df["power_index"] = df["Torque [Nm]"] * df["Rotational speed [rpm]"] / 1000.0

    feature_names = ["temp_c", "temp_diff", "vibration_load", "power_index"]
    X = df[feature_names]
    y = df["Machine failure"]

    # Lưu thống kê nền của trạng thái bình thường để Backend quy đổi (scaling) dữ liệu Wokwi
    normal_df = df[df["Machine failure"] == 0]
    baseline_stats = {
        "temp_c_mean": float(normal_df["temp_c"].mean()),
        "temp_diff_mean": float(normal_df["temp_diff"].mean()),
        "vibration_load_mean": float(normal_df["vibration_load"].mean()),
        "vibration_load_std": float(normal_df["vibration_load"].std()),
        "rpm_normal": float(normal_df["Rotational speed [rpm]"].mean()),
    }
    return X, y, feature_names, baseline_stats


def main():
    download_dataset()
    X, y, feature_names, baseline_stats = load_and_prepare_data()

    # 2. CHIA TẬP TRAIN / TEST (80% / 20%, giữ nguyên tỷ lệ lỗi bằng stratify)
    X_train, X_test, y_train, y_test = train_test_split(
        X, y, test_size=0.2, random_state=42, stratify=y
    )

    # Chuẩn hóa dữ liệu
    scaler = StandardScaler()
    X_train_scaled = scaler.fit_transform(X_train)
    X_test_scaled = scaler.transform(X_test)

    # 3. XỬ LÝ MẤT CÂN BẰNG DỮ LIỆU BẰNG SMOTE (Chỉ áp dụng trên tập TRAIN!)
    smote = SMOTE(random_state=42)
    X_train_res, y_train_res = smote.fit_resample(X_train_scaled, y_train)
    print(f"\n⚖️ Sau khi cân bằng SMOTE: {np.bincount(y_train_res)} (0 / 1)")

    # 4. SO SÁNH 3 THUẬT TOÁN SUPERVISED
    models = {
        "Logistic Regression": LogisticRegression(max_iter=1000, random_state=42),
        "Random Forest": RandomForestClassifier(
            n_estimators=200, max_depth=10, random_state=42, n_jobs=-1
        ),
        "XGBoost": XGBClassifier(
            n_estimators=200,
            max_depth=6,
            learning_rate=0.08,
            eval_metric="logloss",
            random_state=42,
        ),
    }

    print("\n" + "=" * 72)
    print(f"{'Thuật toán':<22} {'Accuracy':>9} {'Precision':>10} {'Recall':>9} {'F1-Score':>10} {'ROC-AUC':>9}")
    print("=" * 72)

    plt.figure(figsize=(7, 5))
    trained_models = {}

    for name, clf in models.items():
        clf.fit(X_train_res, y_train_res)
        trained_models[name] = clf

        y_pred = clf.predict(X_test_scaled)
        y_prob = clf.predict_proba(X_test_scaled)[:, 1]

        acc = accuracy_score(y_test, y_pred)
        prec = precision_score(y_test, y_pred)
        rec = recall_score(y_test, y_pred)
        f1 = f1_score(y_test, y_pred)
        auc = roc_auc_score(y_test, y_prob)

        print(f"{name:<22} {acc:>9.4f} {prec:>10.4f} {rec:>9.4f} {f1:>10.4f} {auc:>9.4f}")

        fpr, tpr, _ = roc_curve(y_test, y_prob)
        plt.plot(fpr, tpr, label=f"{name} (AUC = {auc:.3f})")

    print("=" * 72)

    # Lưu biểu đồ ROC Curve
    plt.plot([0, 1], [0, 1], "k--", alpha=0.5)
    plt.xlabel("False Positive Rate")
    plt.ylabel("True Positive Rate")
    plt.title("So sánh đường cong ROC-AUC giữa 3 thuật toán")
    plt.legend(loc="lower right")
    plt.tight_layout()
    plt.savefig(os.path.join(PLOTS_DIR, "roc_comparison.png"), dpi=150)
    plt.close()

    # Chọn XGBoost làm Model 1 (Supervised)
    xgb_model = trained_models["XGBoost"]
    y_pred_xgb = xgb_model.predict(X_test_scaled)

    # Lưu biểu đồ Confusion Matrix cho XGBoost
    cm = confusion_matrix(y_test, y_pred_xgb)
    plt.figure(figsize=(5, 4))
    sns.heatmap(
        cm,
        annot=True,
        fmt="d",
        cmap="Blues",
        xticklabels=["Normal (0)", "Failure (1)"],
        yticklabels=["Normal (0)", "Failure (1)"],
    )
    plt.xlabel("Dự đoán")
    plt.ylabel("Thực tế")
    plt.title("Confusion Matrix - XGBoost + SMOTE")
    plt.tight_layout()
    plt.savefig(os.path.join(PLOTS_DIR, "confusion_matrix_xgb.png"), dpi=150)
    plt.close()

    # 5. HUẤN LUYỆN MODEL 2: ISOLATION FOREST (Phát hiện bất thường chưa từng thấy)
    X_train_normal = X_train_scaled[y_train == 0]
    iso_forest = IsolationForest(
        n_estimators=200, contamination=0.04, random_state=42
    )
    iso_forest.fit(X_train_normal)
    print("✅ Đã huấn luyện xong Model 2: Isolation Forest (Anomaly Detection)")

    # 6. EXPLAINABLE AI (SHAP) — Xuất biểu đồ mức độ ảnh hưởng của từng cảm biến
    explainer = shap.TreeExplainer(xgb_model)
    shap_values = explainer.shap_values(X_test_scaled[:300])
    plt.figure(figsize=(7, 4))
    shap.summary_plot(
        shap_values,
        X_test_scaled[:300],
        feature_names=feature_names,
        show=False,
    )
    plt.tight_layout()
    plt.savefig(os.path.join(PLOTS_DIR, "shap_feature_importance.png"), dpi=150)
    plt.close()
    print("✅ Đã xuất 3 biểu đồ đánh giá vào thư mục: ml-model/plots/")

    # 7. ĐÓNG GÓI TOÀN BỘ DUAL-MODEL RA 1 FILE DUY NHẤT CHO BACKEND
    bundle = {
        "scaler": scaler,
        "xgb_model": xgb_model,
        "iso_forest": iso_forest,
        "feature_names": feature_names,
        "baseline_stats": baseline_stats,
    }
    bundle_path = os.path.join(MODELS_DIR, "dual_model_bundle.joblib")
    joblib.dump(bundle, bundle_path)
    print(f"🚀 Hoàn tất! Đã lưu Dual-Model tại: {bundle_path}")


if __name__ == "__main__":
    main()