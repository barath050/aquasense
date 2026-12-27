// =====================================================================
//  COPY THIS FILE, rename the copy to  secrets.h  and fill in your values.
//  secrets.h is listed in .gitignore, so your Wi-Fi password and device
//  key never get uploaded to GitHub.
// =====================================================================
#pragma once

#define WIFI_SSID      "YOUR_WIFI_NAME"
#define WIFI_PASSWORD  "YOUR_WIFI_PASSWORD"

// Cloud server (Render). Use https:// and keep /api/readings at the end.
#define SERVER_URL     "https://aquasense-live.onrender.com/api/readings"
// For testing with the backend on your PC instead, use your PC's IP:
// #define SERVER_URL  "http://192.168.1.10:8000/api/readings"

// Must be exactly the same as DEVICE_API_KEY on Render (Environment tab)
#define API_KEY        "paste-the-same-long-key-here"
