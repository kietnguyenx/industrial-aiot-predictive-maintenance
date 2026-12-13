#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ESP32Servo.h>

// ================= CẤU HÌNH HỆ THỐNG =================
const char* WIFI_SSID = "Wokwi-GUEST";
const char* WIFI_PASS = "";

// Dán link API thật từ Thành viên 1 khi ghép nối (không có dấu / ở cuối)
const char* API_BASE_URL = "https://industrial-aiot-predictive-maintenance.onrender.com/api/v1";
const char* DEVICE_ID = "motor_01";

// Đặt true để tự giả lập phản hồi API khi test độc lập; đặt false khi có link Backend thật
const bool USE_MOCK_API = false;

// ================= KHAI BÁO CHÂN PHẦN CỨNG =================
#define PIN_VIB_SLIDE 34
#define PIN_DS18B20   4
#define PIN_LED_GREEN 25
#define PIN_LED_YEL   26
#define PIN_LED_RED   27
#define PIN_BUZZER    14
#define PIN_RELAY     12
#define PIN_SERVO     13

#define SCREEN_WIDTH  128
#define SCREEN_HEIGHT 64

Adafruit_SSD1306 display(SCREEN_WIDTH, SCREEN_HEIGHT, &Wire, -1);
OneWire oneWire(PIN_DS18B20);
DallasTemperature tempSensor(&oneWire);
Servo motorServo;
int servoAngle = 0;
int servoDir = 15;
unsigned long lastServoStep = 0;

// ================= BIẾN TRẠNG THÁI =================
unsigned long lastSendTime = 0;
const unsigned long SEND_INTERVAL = 2000;

String currentStatus = "NORMAL";
int currentHealthScore = 100;
bool relayState = true;

bool isDangerAlarmActive = false;
unsigned long lastBuzzerToggle = 0;
bool buzzerHighTone = false;

// ================= TÍNH ĐỘ RUNG RMS (g) TỪ SLIDE POTENTIOMETER =================
float readVibrationRMS() {
  int raw = analogRead(PIN_VIB_SLIDE);
  float normalized = raw / 4095.0;
  return normalized * 2.50;
}

// ================= MÔ PHỎNG TRỤC ĐỘNG CƠ QUAY (DỪNG KHI NGẮT RELAY) =================
void updateSimulatedMotor() {
  if (!relayState) return; // Relay ngắt -> động cơ dừng quay ngay lập tức
  unsigned long now = millis();
  if (now - lastServoStep >= 120) {
    lastServoStep = now;
    servoAngle += servoDir;
    if (servoAngle >= 180 || servoAngle <= 0) {
      servoDir = -servoDir;
      servoAngle = constrain(servoAngle, 0, 180);
    }
    motorServo.write(servoAngle);
  }
}

// ================= CÒI BÁO KHI DANGER =================
void updateDangerAlarm() {
  if (!isDangerAlarmActive) {
    noTone(PIN_BUZZER);
    return;
  }

  unsigned long now = millis();
  if (now - lastBuzzerToggle >= 180) {
    lastBuzzerToggle = now;
    buzzerHighTone = !buzzerHighTone;
    tone(PIN_BUZZER, buzzerHighTone ? 2700 : 2100);
  }
}

// ================= ĐIỀU KHIỂN LED, BUZZER, RELAY =================
void applyHardwareState(String status, bool relayCmd) {
  digitalWrite(PIN_LED_GREEN, LOW);
  digitalWrite(PIN_LED_YEL, LOW);
  digitalWrite(PIN_LED_RED, LOW);

  if (status == "NORMAL") {
    digitalWrite(PIN_LED_GREEN, HIGH);
    isDangerAlarmActive = false;
    noTone(PIN_BUZZER);
  } else if (status == "WARNING") {
    digitalWrite(PIN_LED_YEL, HIGH);
    isDangerAlarmActive = false;
    noTone(PIN_BUZZER);
  } else if (status == "DANGER") {
    digitalWrite(PIN_LED_RED, HIGH);
    isDangerAlarmActive = true;
  }

  relayState = relayCmd;
  digitalWrite(PIN_RELAY, relayState ? HIGH : LOW);
}

// ================= HIỂN THỊ OLED =================
void updateOLED(float tempC, float vibRMS, String status, int score, bool relay) {
  display.clearDisplay();
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);

  display.setCursor(0, 0);
  display.print("ID: ");
  display.println(DEVICE_ID);
  display.drawLine(0, 10, 128, 10, SSD1306_WHITE);

  display.setCursor(0, 15);
  display.print("Temp : ");
  display.print(tempC, 1);
  display.println(" C");

  display.setCursor(0, 27);
  display.print("Vib  : ");
  display.print(vibRMS, 2);
  display.println(" g");

  display.setCursor(0, 39);
  display.print("Score: ");
  display.print(score);
  display.print("% | R:");
  display.println(relay ? "ON" : "OFF");

  display.setCursor(0, 52);
  display.print("STATUS: ");
  display.println(status);

  display.display();
}

// ================= GỬI TELEMETRY =================
void sendTelemetry(float temperature, float vibrationRms) {
  StaticJsonDocument<256> reqDoc;
  reqDoc["device_id"] = DEVICE_ID;
  reqDoc["temperature"] = round(temperature * 100.0) / 100.0;
  reqDoc["vibration_rms"] = round(vibrationRms * 100.0) / 100.0;

  String requestBody;
  serializeJson(reqDoc, requestBody);
  Serial.println("POST -> " + requestBody);

  if (USE_MOCK_API) {
    if (temperature > 70.0 || vibrationRms > 1.8) {
      currentStatus = "DANGER";
      currentHealthScore = 25;
      applyHardwareState("DANGER", false);
    } else if (temperature > 50.0 || vibrationRms > 0.9) {
      currentStatus = "WARNING";
      currentHealthScore = 62;
      applyHardwareState("WARNING", true);
    } else {
      currentStatus = "NORMAL";
      currentHealthScore = 92;
      applyHardwareState("NORMAL", true);
    }
    return;
  }

  if (WiFi.status() == WL_CONNECTED) {
    WiFiClientSecure client;
    client.setInsecure();
    
    HTTPClient http;
    String url = String(API_BASE_URL) + "/telemetry";
    http.begin(client, url);
    http.setTimeout(15000);
    http.addHeader("Content-Type", "application/json");

    int httpCode = http.POST(requestBody);
    if (httpCode > 0) {
      String response = http.getString();
      Serial.println("RESP <- " + response);

      StaticJsonDocument<256> resDoc;
      DeserializationError err = deserializeJson(resDoc, response);
      if (!err) {
        currentStatus = resDoc["status"] | currentStatus.c_str();
        currentHealthScore = resDoc["health_score"] | currentHealthScore;
        bool relayCmd = resDoc["relay_command"].is<bool>()
                          ? resDoc["relay_command"].as<bool>()
                          : relayState;
        applyHardwareState(currentStatus, relayCmd);
      }
    } else {
      Serial.printf("HTTP Error: %s\n", http.errorToString(httpCode).c_str());
    }
    http.end();
  }
}

void setup() {
  Serial.begin(115200);
  analogReadResolution(12);

  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_YEL, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_RELAY, OUTPUT);
  motorServo.attach(PIN_SERVO);
  motorServo.write(0);

  applyHardwareState("NORMAL", true);

  Wire.begin(21, 22);
  if (!display.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("Khong tim thay OLED SSD1306!");
  }
  display.clearDisplay();
  display.setCursor(0, 20);
  display.setTextSize(1);
  display.setTextColor(SSD1306_WHITE);
  display.println("Dang khoi dong...");
  display.display();

  tempSensor.begin();

  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.print("Ket noi WiFi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(300);
    Serial.print(".");
  }
  Serial.println("\nDa ket noi WiFi: " + WiFi.localIP().toString());
}

void loop() {
  updateDangerAlarm();
  updateSimulatedMotor();

  unsigned long now = millis();
  if (now - lastSendTime >= SEND_INTERVAL) {
    lastSendTime = now;

    tempSensor.requestTemperatures();
    float tempC = tempSensor.getTempCByIndex(0);
    if (tempC == DEVICE_DISCONNECTED_C) {
      tempC = 32.0;
    }

    float vibRMS = readVibrationRMS();

    sendTelemetry(tempC, vibRMS);

    updateOLED(tempC, vibRMS, currentStatus, currentHealthScore, relayState);
  }
}