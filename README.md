# AquaSense – Smart Water Tank Monitoring System

Final year project. An ESP32 measures the water level in a 1000 L home tank with
a JSN-SR04T ultrasonic sensor and shows it live on a mobile dashboard.

```
JSN-SR04T sensor → ESP32 → Wi-Fi → FastAPI + SQLite (PC) → React mobile dashboard
```

## Folders

| Folder | What it is |
|---|---|
| `backend/`  | Python FastAPI server + SQLite database (`water_tank.db` is created automatically) |
| `frontend/` | React + Vite mobile dashboard |
| `esp32/`    | Arduino code for the ESP32 |

## 1. Run the backend (Terminal 1)

```
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

Test it: open http://localhost:8000/docs in your browser.

## 2. Send test data without hardware (Terminal 2)

```
cd backend
venv\Scripts\activate
python simulator.py
```

This acts like a fake ESP32. Stop it with Ctrl+C before connecting the real one.

## 3. Run the dashboard while developing (Terminal 3)

```
cd frontend
npm install
npm run dev
```

Open the "Local" address it shows (http://localhost:5173).
To open it on your phone, use the "Network" address (e.g. http://192.168.1.10:5173).
Your phone must be on the same Wi-Fi as the PC.

## 4. Final version (one address for everything)

```
cd frontend
npm run build
```

Now the backend serves the dashboard too. Open **http://<your-PC-IP>:8000** on the phone.
In Chrome on Android: ⋮ menu → *Add to Home screen* to install it like an app.

## 5. ESP32

1. Open `esp32/water_tank/water_tank.ino` in the Arduino IDE.
2. Change `WIFI_SSID`, `WIFI_PASSWORD` and `SERVER_URL` (your PC's IP from `ipconfig`).
3. Upload, open the Serial Monitor at 115200 baud.

## API

| Method | URL | Used by |
|---|---|---|
| POST | `/api/readings` `{ "distance_cm": 60.5 }` + header `X-API-Key` | ESP32 |
| GET | `/api/latest` | Dashboard (every 3 s) |
| GET | `/api/history?hours=24` | Charts (averaged into 120 points) |
| GET | `/api/stats?hours=24` | Min / max / average |
| GET / PUT | `/api/settings` | Settings page |
| DELETE | `/api/readings` | Clear test data |

## How the level is calculated

```
empty_distance = tank_height + sensor_gap
level %        = (empty_distance − measured_distance) / tank_height × 100
litres         = level % × capacity
```

## Troubleshooting

- **Phone can't open the page:** allow Python through Windows Firewall (private networks), and check the phone is on the same Wi-Fi.
- **ESP32 shows HTTP code -1:** wrong PC IP in `SERVER_URL`, or the firewall is blocking port 8000.
- **"Device offline" on dashboard:** no reading received for 30 seconds.
