# AIoT Predictive Maintenance System

End-to-end AIoT system for real-time industrial equipment monitoring and predictive maintenance using **ESP32 (Wokwi)**, **Machine Learning (Scikit-learn/XGBoost)**, **FastAPI**, **PostgreSQL**, and **React Native (Expo)**.

## Project Structure

`	ext
ai-iot-predictive-maintenance/
├── ml-model/        # (TV1) Kaggle AI4I 2020 training scripts & exported model (.joblib)
├── backend/         # (TV1) FastAPI server, ML inference & PostgreSQL integration
├── wokwi-esp32/     # (TV2) Wokwi ESP32 circuit diagram & Arduino C++ firmware
└── mobile-app/      # (TV2) Cross-platform Mobile App (React Native + Expo Go)
`

## Team Workflow
- **Thành viên 1:** Làm việc trong thư mục ml-model/ và ackend/.
- **Thành viên 2:** Làm việc trong thư mục wokwi-esp32/ và mobile-app/.
- Chi tiết API Contract, Database và quy ước chung xem tại file Phan_Chia_Cong_Viec_Nhom_v2.docx.
