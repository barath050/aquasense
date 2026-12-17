/*
  Smart Water Tank - ESP32 + JSN-SR04T / SN-SR04T

  Reads the distance to the water every 3 seconds and sends it to the
  FastAPI backend running on your PC.

  WIRING
    Sensor 5V   -> ESP32 VIN (5V from USB)
    Sensor GND  -> ESP32 GND
    Sensor Trig -> GPIO 5
    Sensor Echo -> 1k resistor -> GPIO 18
                   GPIO 18 -> 1k -> 1k -> GND   (voltage divider, 5V -> 3.3V)

  BEFORE UPLOADING, change the 4 values in the CONFIG section.
*/

#include <WiFi.h>
#include <HTTPClient.h>

// ===================== CONFIG =====================
const char* WIFI_SSID     = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
// Your PC's IP address (run "ipconfig" in CMD, look for IPv4 Address)
const char* SERVER_URL    = "http://192.168.1.10:8000/api/readings";
const char* API_KEY       = "tank-secret-123";   // must match the backend
// ==================================================

#define TRIG_PIN 5
#define ECHO_PIN 18
#define LED_PIN  2           // onboard LED: blinks when a reading is sent

const unsigned long SEND_INTERVAL_MS = 3000;
const int SAMPLES = 5;       // take 5 readings and use the middle one (removes spikes)

float readDistanceOnce() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(5);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(20);
  digitalWrite(TRIG_PIN, LOW);

  long duration = pulseIn(ECHO_PIN, HIGH, 30000);   // timeout 30 ms (~5 m)
  if (duration == 0) return -1;                     // no echo
  return duration * 0.0343 / 2.0;                  // cm
}

// Median of several readings: more stable than a single reading
float readDistance() {
  float v[SAMPLES];
  int n = 0;
  for (int i = 0; i < SAMPLES; i++) {
    float d = readDistanceOnce();
    if (d > 20 && d < 450) v[n++] = d;   // ignore blind zone and impossible values
    delay(60);                           // sensor needs a gap between pings
  }
  if (n == 0) return -1;
  for (int i = 0; i < n - 1; i++)        // simple sort
    for (int j = i + 1; j < n; j++)
      if (v[j] < v[i]) { float t = v[i]; v[i] = v[j]; v[j] = t; }
  return v[n / 2];
}

void connectWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  Serial.print("Connecting to WiFi");
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 15000) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("\nConnected. ESP32 IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\nWiFi failed, will retry.");
  }
}

void sendReading(float distance) {
  HTTPClient http;
  http.begin(SERVER_URL);
  http.setTimeout(4000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", API_KEY);

  // distance + Wi-Fi signal strength (shown on the dashboard's device card)
  String body = "{\"distance_cm\":" + String(distance, 1) +
                ",\"rssi\":" + String(WiFi.RSSI()) + "}";
  int code = http.POST(body);

  if (code == 201) {
    Serial.println("Sent -> " + http.getString());
    digitalWrite(LED_PIN, HIGH); delay(50); digitalWrite(LED_PIN, LOW);
  } else {
    Serial.printf("Send failed, HTTP code %d\n", code);   // -1 = PC not reachable
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  connectWiFi();
}

void loop() {
  static unsigned long last = 0;
  if (millis() - last < SEND_INTERVAL_MS) return;
  last = millis();

  connectWiFi();
  float d = readDistance();
  if (d < 0) {
    Serial.println("No valid echo - check wiring / sensor angle");
    return;
  }
  Serial.printf("Distance: %.1f cm\n", d);
  if (WiFi.status() == WL_CONNECTED) sendReading(d);
}
