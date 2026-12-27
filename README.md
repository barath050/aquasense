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

## 5. Login (v2.1)

- The first time you open the app it asks you to **create the admin account**.
- Admin can add family members in **Settings → Users** (role *viewer* = can see, can't change settings).
- Passwords are stored as PBKDF2 hashes, never as plain text. 5 wrong tries → locked for 5 minutes.
- Public demo login: `demo` / `demo123`.
- **Sign up with email:** on the login screen, *Create an account* → enter Gmail → a 6-digit code is emailed →
  enter the code and choose a username/password → the account waits until the admin taps **Approve**
  in Settings → Users. Then the person can log in with their username **or** email.
  Codes expire in 10 minutes, 5 wrong tries cancel a code, one new code per minute.

## 6. Cloud (v2.1) – works without your PC

| Service on Render | What it is |
|---|---|
| `aquasense` | Public demo, fake sensor |
| `aquasense-live` | Your real tank. Data saved in **Neon PostgreSQL** |

On Render → `aquasense-live` → **Environment**, add:
- `DATABASE_URL` – the Neon connection string (keep it secret, never put it in GitHub)
- `DEVICE_API_KEY` – any long random text; the ESP32 must send the same
- `BREVO_API_KEY` and `MAIL_FROM` – for emailing sign-up codes (see below)

### Email for sign-up codes (Brevo, free 300 emails/day)
Render's free plan blocks normal email (SMTP), so codes are sent through Brevo's HTTPS API.
1. Make a free account at brevo.com.
2. *Senders, domains & IPs* → add your Gmail as a sender and verify it (Brevo emails you a link).
3. *SMTP & API* → *API keys* → create a key.
4. On Render add `BREVO_API_KEY` = that key and `MAIL_FROM` = your verified Gmail.
Without these, codes are printed in the server log instead (useful for testing on your PC).

Without `DATABASE_URL` the backend uses a local SQLite file (`backend/water_tank.db`), handy for testing on your PC.

## 7. ESP32

1. In `esp32/water_tank/`, copy `secrets.example.h` and rename the copy to `secrets.h`.
2. Fill in Wi-Fi name, password, `SERVER_URL` (`https://aquasense-live.onrender.com/api/readings`) and `API_KEY` (same as `DEVICE_API_KEY` on Render).
   `secrets.h` is in `.gitignore`, so it never goes to GitHub.
3. Open `water_tank.ino` in the Arduino IDE, upload, open the Serial Monitor at 115200 baud.
   `Sent -> {...}` means the cloud accepted the reading.

## API

| Method | URL | Used by |
|---|---|---|
| POST | `/api/readings` `{ "distance_cm": 60.5 }` + header `X-API-Key` | ESP32 |
| GET | `/api/auth/status` · POST `/api/auth/login` · `/api/auth/setup` · `/api/auth/logout` | Login screen |
| GET / POST / DELETE | `/api/users` | Settings → Users (admin) |
| GET | `/api/latest` | Dashboard (every 3 s) – needs login (`Authorization: Bearer <token>`) |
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
