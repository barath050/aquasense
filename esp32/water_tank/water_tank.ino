/*
  Smart Water Tank (AquaSense v2.1) - ESP32 + JSN-SR04T / SN-SR04T

  Every 3 seconds: measure the distance to the water and send it to the
  cloud server (Render, over HTTPS). Works from any Wi-Fi with internet -
  your PC does not need to be on.

  WIRING
    Sensor 5V   -> ESP32 VIN (5V from USB)
    Sensor GND  -> ESP32 GND
    Sensor Trig -> GPIO 5
    Sensor Echo -> 1k resistor -> GPIO 18
                   GPIO 18 -> 1k -> 1k -> GND   (voltage divider, 5V -> 3.3V)

  SETUP
    1. Copy secrets.example.h, rename it to secrets.h (same folder).
    2. Put your Wi-Fi name/password, server URL and device key in it.
    3. Upload. Open Serial Monitor at 115200 baud.
*/

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include "secrets.h"            // WIFI_SSID, WIFI_PASSWORD, SERVER_URL, API_KEY

#define TRIG_PIN 5
#define ECHO_PIN 18
#define LED_PIN  2              // onboard LED: blinks when a reading is accepted

const unsigned long SEND_INTERVAL_MS = 3000;
const int SAMPLES = 5;          // take 5 readings and use the middle one (removes spikes)

// ---------------------------------------------------------------- sensor
float readDistanceOnce() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(5);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(20);
  digitalWrite(TRIG_PIN, LOW);

  long duration = pulseIn(ECHO_PIN, HIGH, 30000);   // timeout 30 ms (~5 m)
  if (duration == 0) return -1;                     // no echo
  return duration * 0.0343 / 2.0;                   // time x speed of sound / 2 = cm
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

// ---------------------------------------------------------------- Wi-Fi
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

// ---------------------------------------------------------------- cloud
WiFiClientSecure secureClient;   // for https:// (Render)
WiFiClient plainClient;          // for http:// (backend on your PC)
const bool USE_HTTPS = strncmp(SERVER_URL, "https://", 8) == 0;

void sendReading(float distance) {
  HTTPClient http;
  if (USE_HTTPS) http.begin(secureClient, SERVER_URL);
  else           http.begin(plainClient, SERVER_URL);

  // A sleeping free Render server can take a while to answer the first time
  http.setTimeout(15000);
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-API-Key", API_KEY);

  // distance + Wi-Fi signal strength (shown on the dashboard's device card)
  String body = "{\"distance_cm\":" + String(distance, 1) +
                ",\"rssi\":" + String(WiFi.RSSI()) + "}";
  int code = http.POST(body);

  if (code == 201) {
    Serial.println("Sent -> " + http.getString());
    digitalWrite(LED_PIN, HIGH); delay(50); digitalWrite(LED_PIN, LOW);
  } else if (code == 401) {
    Serial.println("Server says WRONG API KEY - check API_KEY in secrets.h matches Render");
  } else if (code < 0) {
    Serial.printf("Could not reach server (%s) - waking up or no internet?\n",
                  http.errorToString(code).c_str());
  } else {
    Serial.printf("Send failed, HTTP code %d: %s\n", code, http.getString().c_str());
  }
  http.end();
}

// ---------------------------------------------------------------- main
void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);

  // Encrypt the connection but skip checking the server's certificate.
  // Simple and fine for a student project (no certificate to update yearly).
  secureClient.setInsecure();

  Serial.printf("AquaSense ESP32 -> %s\n", SERVER_URL);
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
