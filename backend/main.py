"""
AquaSense - Smart Water Tank Monitoring - Backend (FastAPI)

The ESP32 sends the raw distance (sensor -> water surface) in cm.
The backend converts it into water level %, litres and alerts, saves it in the
database (cloud PostgreSQL on Neon, or local SQLite for testing) and serves it
to the website. Users must log in to see the data; new users can sign up
with an email code (OTP) and wait for the admin's approval.

Run locally:   uvicorn main:app --host 0.0.0.0 --port 8000 --reload
Cloud:         set DATABASE_URL (Neon connection string) on Render
API docs:      /docs
"""

import asyncio
import collections
import csv
import hmac
import io
import os
import random
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import auth
import mailer
from auth import admin_user, current_user
from db import create_tables, describe, get_db

APP_VERSION = "2.1"
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"

# Simple shared key so random devices can't post fake data.
# The ESP32 code must send the same key in the "X-API-Key" header.
DEVICE_API_KEY = os.getenv("DEVICE_API_KEY", "tank-secret-123")

# DEMO_MODE=1 -> the server makes its own fake readings (public demo without hardware).
DEMO_MODE = os.getenv("DEMO_MODE", "0") == "1"
DEMO_USER, DEMO_PASSWORD = "demo", "demo123"

OFFLINE_AFTER_SECONDS = 30       # no reading for 30 s -> device shown as offline
OUTAGE_EVENT_MINUTES = 10        # a gap longer than this is logged as an outage
HYSTERESIS_PERCENT = 3           # alerts clear only after the level moves 3 % back

# Smart saving: the live value updates every 3 s, but a reading is written to the
# database only when something changed - keeps the cloud database small and asleep less.
SAVE_CHANGE_PERCENT = 1.0        # level moved by at least 1 %
SAVE_EVERY_MINUTES = 10          # or 10 minutes passed since the last saved reading

DEFAULT_SETTINGS = {
    "tank_height_cm": 110.0,      # inside height of the tank (floor -> full-water line)
    "sensor_gap_cm": 25.0,        # distance from sensor to water when tank is FULL
    "capacity_litres": 1000.0,
    "low_alert_percent": 20.0,
    "high_alert_percent": 90.0,
}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec="milliseconds")


def load_settings(db) -> dict:
    return {r["key"]: r["value"] for r in db.all("SELECT key, value FROM settings")}


# ================================================================ calculations
def distance_to_level(distance_cm: float, s: dict) -> tuple[float, float]:
    """Convert sensor distance into (percent, litres)."""
    empty_distance = s["tank_height_cm"] + s["sensor_gap_cm"]   # sensor -> tank floor
    full_distance = s["sensor_gap_cm"]                           # sensor -> full water line
    usable = empty_distance - full_distance
    if usable <= 0:
        return 0.0, 0.0
    percent = (empty_distance - distance_cm) / usable * 100
    percent = max(0.0, min(100.0, percent))
    litres = percent / 100 * s["capacity_litres"]
    return round(percent, 1), round(litres, 1)


def next_status(percent: float, previous: Optional[str], s: dict) -> str:
    """low / normal / high with hysteresis, so sensor noise can't flip alerts on and off."""
    low, high = s["low_alert_percent"], s["high_alert_percent"]
    if previous == "low" and percent < low + HYSTERESIS_PERCENT:
        return "low"
    if previous == "high" and percent > high - HYSTERESIS_PERCENT:
        return "high"
    if percent <= low:
        return "low"
    if percent >= high:
        return "high"
    return "normal"


def format_duration(minutes: float) -> str:
    if minutes < 60:
        return f"{minutes:.0f} min"
    hours = minutes / 60
    return f"{hours:.1f} h" if hours < 24 else f"{hours / 24:.1f} days"


# ================================================================ live state + smart saving
class Live:
    """The newest reading is kept in memory, so the dashboard updates every 3 s
    without writing every reading to the database."""
    reading: Optional[dict] = None      # newest reading (saved or not)
    saved: Optional[dict] = None        # newest reading written to the database
    rssi = collections.deque(maxlen=20)
    received = collections.deque()      # times of readings received in the last 24 h


def restore_live(db):
    """After a restart, continue from the last reading in the database."""
    row = db.one("SELECT * FROM readings ORDER BY id DESC LIMIT 1")
    if row:
        Live.reading = dict(row)
        Live.saved = dict(row)


def add_event(db, type_: str, message: str, percent: Optional[float], when: datetime):
    db.execute("INSERT INTO events (type, message, level_percent, created_at) VALUES (?, ?, ?, ?)",
               (type_, message, percent, iso(when)))


def process_reading(db, distance_cm: float, s: dict, when: datetime,
                    rssi: Optional[int] = None, always_save: bool = False):
    """Handle one reading: calculate, create events, decide whether to save."""
    percent, litres = distance_to_level(distance_cm, s)
    prev = Live.reading
    prev_status = prev["status"] if prev else None
    status = next_status(percent, prev_status, s)
    event = False

    if prev:
        gap_min = (when - datetime.fromisoformat(prev["created_at"])).total_seconds() / 60
        if gap_min > OUTAGE_EVENT_MINUTES:
            add_event(db, "device", f"Device back online after {format_duration(gap_min)} offline", percent, when)
            event = True

    if status != prev_status:
        if status == "low":
            add_event(db, "low", f"Water dropped below {s['low_alert_percent']:.0f}% ({litres:.0f} L left)", percent, when)
        elif status == "high":
            add_event(db, "high", f"Tank reached {s['high_alert_percent']:.0f}% - turn off the motor to avoid overflow", percent, when)
        elif prev_status is not None:
            add_event(db, "normal", "Water level back to normal", percent, when)
        event = True

    reading = {"distance_cm": round(distance_cm, 1), "level_percent": percent, "litres": litres,
               "status": status, "rssi": rssi, "created_at": iso(when)}

    last = Live.saved
    should_save = (always_save or event or last is None
                   or abs(percent - last["level_percent"]) >= SAVE_CHANGE_PERCENT
                   or (when - datetime.fromisoformat(last["created_at"])) >= timedelta(minutes=SAVE_EVERY_MINUTES))
    if should_save:
        db.execute("INSERT INTO readings (distance_cm, level_percent, litres, status, rssi, created_at) "
                   "VALUES (?, ?, ?, ?, ?, ?)",
                   (reading["distance_cm"], percent, litres, status, rssi, reading["created_at"]))
        Live.saved = reading

    Live.reading = reading
    if rssi is not None:
        Live.rssi.append(rssi)
    Live.received.append(when)
    while Live.received and Live.received[0] < now_utc() - timedelta(hours=24):
        Live.received.popleft()
    return percent, litres, status, should_save


# ================================================================ demo mode
class FakeTank:
    """Water is used through the day (more in the morning/evening);
    when it gets low, the 'motor' refills it."""

    def __init__(self):
        self.level = 65.0
        self.filling = False

    def step(self, minutes: float, local_hour: int, day: int = 0) -> float:
        busy = local_hour in (6, 7, 8, 9, 18, 19, 20, 21)
        night = 0 <= local_hour < 5
        usage = 0.22 if busy else (0.02 if night else 0.09)
        usage *= random.Random(day).uniform(0.7, 1.3)      # some days use more water than others
        if self.filling:
            self.level += 1.8 * minutes
            if self.level >= 95:
                self.filling = False
        else:
            self.level -= usage * minutes * random.uniform(0.6, 1.4)
            if self.level <= 18:
                self.filling = True
        self.level = max(0.0, min(100.0, self.level))
        return self.level

    def distance(self, s: dict) -> float:
        d = s["sensor_gap_cm"] + (100 - self.level) / 100 * s["tank_height_cm"]
        return d + random.uniform(-0.4, 0.4)   # sensor noise


fake_tank = FakeTank()
IST = timedelta(hours=5, minutes=30)


def seed_demo(days: int = 7):
    """Demo account + a week of history so the charts aren't empty after a restart."""
    if auth.count_users() == 0 or not _user_exists(DEMO_USER):
        auth.create_user(DEMO_USER, DEMO_PASSWORD, "viewer")
    with get_db() as db:
        if db.one("SELECT COUNT(*) AS n FROM readings")["n"] > 0:
            return
        s = load_settings(db)
        t = now_utc() - timedelta(days=days)
        while t < now_utc():
            fake_tank.step(3, (t + IST).hour, (t + IST).toordinal())
            process_reading(db, fake_tank.distance(s), s, t, rssi=random.randint(-68, -52), always_save=True)
            t += timedelta(minutes=3)


def _user_exists(username: str) -> bool:
    with get_db() as db:
        return db.one("SELECT id FROM users WHERE username = ?", (username,)) is not None


async def demo_loop():
    while True:
        await asyncio.sleep(3)
        with get_db() as db:
            s = load_settings(db)
            fake_tank.step(3 / 60 * 20, (now_utc() + IST).hour, (now_utc() + IST).toordinal())
            process_reading(db, fake_tank.distance(s), s, now_utc(), rssi=random.randint(-66, -54))


@asynccontextmanager
async def lifespan(_app):
    create_tables(DEFAULT_SETTINGS)
    with get_db() as db:
        restore_live(db)
    task = None
    if DEMO_MODE:
        seed_demo()
        task = asyncio.create_task(demo_loop())
    print(f"AquaSense {APP_VERSION} using {describe()}{' in DEMO mode' if DEMO_MODE else ''}"
          f" - sign-up codes go to: {mailer.mode()}")
    if not DEMO_MODE and DEVICE_API_KEY == "tank-secret-123":
        print("WARNING: DEVICE_API_KEY is the default 'tank-secret-123' (it is public on GitHub). "
              "Set your own DEVICE_API_KEY environment variable before using a real sensor.")
    yield
    if task:
        task.cancel()


# ================================================================ API models
USERNAME = r"^[A-Za-z0-9_.-]{3,30}$"


class ReadingIn(BaseModel):
    distance_cm: float = Field(..., ge=0, le=600, description="Sensor to water surface, cm")
    rssi: Optional[int] = Field(None, ge=-120, le=0, description="WiFi signal strength, dBm")


class SettingsIn(BaseModel):
    tank_height_cm: float = Field(..., gt=10, le=500)
    sensor_gap_cm: float = Field(..., ge=0, le=200)
    capacity_litres: float = Field(..., gt=0, le=100000)
    low_alert_percent: float = Field(..., ge=0, le=100)
    high_alert_percent: float = Field(..., ge=0, le=100)


class LoginIn(BaseModel):
    username: str = Field(..., min_length=1, max_length=254, description="Username or email")
    password: str = Field(..., min_length=1, max_length=128)


class NewUserIn(BaseModel):
    username: str = Field(..., pattern=USERNAME, description="3-30 letters, digits, . _ -")
    password: str = Field(..., min_length=6, max_length=128)
    role: Literal["admin", "viewer"] = "viewer"


class SignupRequestIn(BaseModel):
    email: str = Field(..., max_length=254)


class SignupVerifyIn(BaseModel):
    email: str = Field(..., max_length=254)
    code: str = Field(..., pattern=r"^\s*\d{6}\s*$", description="6-digit code from the email")
    username: str = Field(..., pattern=USERNAME, description="3-30 letters, digits, . _ -")
    password: str = Field(..., min_length=6, max_length=128)


class PasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(..., min_length=6, max_length=128)


# ================================================================ app
app = FastAPI(title="AquaSense - Smart Water Tank API", version=APP_VERSION, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"],
                   allow_headers=["*"], expose_headers=["Content-Disposition"])


# ---------------------------------------------------------------- login
@app.get("/api/auth/status")
def auth_status():
    """Public: tells the app whether to show 'create admin' or 'log in'."""
    return {
        "setup_needed": not DEMO_MODE and auth.count_users() == 0,
        "demo": DEMO_MODE,
        "demo_login": {"username": DEMO_USER, "password": DEMO_PASSWORD} if DEMO_MODE else None,
        "signup_enabled": not DEMO_MODE and auth.count_users() > 0,
        "version": APP_VERSION,
    }


@app.post("/api/auth/setup", status_code=201)
def setup_admin(body: NewUserIn):
    """Create the FIRST account (always admin). Works only while there are no users."""
    if DEMO_MODE or auth.count_users() > 0:
        raise HTTPException(403, "Setup is already done - please log in")
    auth.create_user(body.username, body.password, "admin")
    return auth.login(body.username, body.password)


@app.post("/api/auth/signup/request")
def signup_request(body: SignupRequestIn):
    """Step 1 of sign-up: email a 6-digit code to the address."""
    if DEMO_MODE or auth.count_users() == 0:
        raise HTTPException(403, "Sign-up is not available here")
    return auth.request_signup_code(body.email)


@app.post("/api/auth/signup/verify", status_code=201)
def signup_verify(body: SignupVerifyIn):
    """Step 2: check the code and create the account (waits for admin approval)."""
    if DEMO_MODE or auth.count_users() == 0:
        raise HTTPException(403, "Sign-up is not available here")
    return auth.verify_signup(body.email, body.code, body.username, body.password)


@app.post("/api/auth/login")
def login(body: LoginIn):
    return auth.login(body.username, body.password)


@app.post("/api/auth/logout")
def logout(user: dict = Depends(current_user)):
    auth.logout(user["token"])
    return {"ok": True}


@app.get("/api/auth/me")
def me(user: dict = Depends(current_user)):
    return {k: user[k] for k in ("id", "username", "role", "email")}


@app.put("/api/auth/password")
def change_password(body: PasswordIn, user: dict = Depends(current_user)):
    if DEMO_MODE and user["username"] == DEMO_USER:
        raise HTTPException(403, "The demo account's password can't be changed")
    with get_db() as db:
        row = db.one("SELECT password_hash FROM users WHERE id = ?", (user["id"],))
        if not auth.verify_password(body.current_password, row["password_hash"]):
            raise HTTPException(400, "Current password is wrong")
        db.execute("UPDATE users SET password_hash = ? WHERE id = ?",
                   (auth.hash_password(body.new_password), user["id"]))
        db.execute("DELETE FROM sessions WHERE user_id = ? AND token <> ?", (user["id"], user["token"]))
    return {"ok": True}


@app.get("/api/users")
def list_users(_admin: dict = Depends(admin_user)):
    with get_db() as db:
        # people waiting for approval first
        return db.all(f"SELECT {auth.USER_COLUMNS} FROM users "
                      "ORDER BY CASE WHEN status = 'pending' THEN 0 ELSE 1 END, id")


@app.post("/api/users/{user_id}/approve")
def approve_user(user_id: int, _admin: dict = Depends(admin_user)):
    return auth.approve_user(user_id)


@app.post("/api/users", status_code=201)
def add_user(body: NewUserIn, _admin: dict = Depends(admin_user)):
    return auth.create_user(body.username, body.password, body.role)


@app.delete("/api/users/{user_id}")
def delete_user(user_id: int, admin: dict = Depends(admin_user)):
    if user_id == admin["id"]:
        raise HTTPException(400, "You can't delete your own account")
    with get_db() as db:
        db.execute("DELETE FROM sessions WHERE user_id = ?", (user_id,))
        db.execute("DELETE FROM users WHERE id = ?", (user_id,))
    return {"ok": True}


# ---------------------------------------------------------------- device input
@app.post("/api/readings", status_code=201)
def add_reading(reading: ReadingIn, x_api_key: str = Header(default="")):
    """Called by the ESP32 every few seconds (protected by the device API key, not a login)."""
    if not hmac.compare_digest(x_api_key, DEVICE_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid API key")
    with get_db() as db:
        s = load_settings(db)
        percent, litres, status, saved = process_reading(db, reading.distance_cm, s, now_utc(), reading.rssi)
    return {"level_percent": percent, "litres": litres, "status": status, "saved": saved}


# ---------------------------------------------------------------- data for the app (login required)
@app.get("/api/latest")
def latest(_user: dict = Depends(current_user)):
    with get_db() as db:
        s = load_settings(db)
        row = Live.reading
        if row is None:
            return {"has_data": False, "online": False, "settings": s, "demo": DEMO_MODE}

        created = datetime.fromisoformat(row["created_at"])
        age = (now_utc() - created).total_seconds()

        # Fill / usage rate: compare with the saved reading ~5 minutes earlier (litres per minute)
        past = db.one("SELECT litres, created_at FROM readings WHERE created_at <= ? ORDER BY created_at DESC LIMIT 1",
                      (iso(created - timedelta(minutes=5)),))
        rate = None
        if past:
            minutes = (created - datetime.fromisoformat(past["created_at"])).total_seconds() / 60
            if 0 < minutes < 30:
                rate = round((row["litres"] - past["litres"]) / minutes, 1)
        last_event = db.one("SELECT id FROM events ORDER BY id DESC LIMIT 1")

    return {
        "has_data": True,
        "online": age <= OFFLINE_AFTER_SECONDS,
        "seconds_ago": int(age),
        "distance_cm": row["distance_cm"],
        "level_percent": row["level_percent"],
        "litres": row["litres"],
        "status": row["status"],
        "rssi": row["rssi"],
        "rate_lpm": rate,
        "updated_at": row["created_at"],
        "last_event_id": last_event["id"] if last_event else 0,
        "settings": s,
        "demo": DEMO_MODE,
    }


@app.get("/api/history")
def history(hours: float = Query(24, gt=0, le=24 * 30), points: int = Query(120, ge=10, le=500),
            _user: dict = Depends(current_user)):
    """Readings averaged into `points` buckets, so the phone downloads little data."""
    since = now_utc() - timedelta(hours=hours)
    bucket_seconds = max(1, int(hours * 3600 / points))
    with get_db() as db:
        rows = db.all(
            f"""SELECT {db.epoch('created_at')} / ? AS bucket, MIN(created_at) AS t,
                       AVG(level_percent) AS level, AVG(litres) AS litres
                FROM readings WHERE created_at >= ?
                GROUP BY bucket ORDER BY bucket""",
            (bucket_seconds, iso(since)))
    return [{"t": r["t"], "level": round(float(r["level"]), 1), "litres": round(float(r["litres"]), 1)} for r in rows]


@app.get("/api/stats")
def stats(hours: float = Query(24, gt=0, le=24 * 30), _user: dict = Depends(current_user)):
    since = iso(now_utc() - timedelta(hours=hours))
    with get_db() as db:
        r = db.one("SELECT MIN(level_percent) AS mn, MAX(level_percent) AS mx, AVG(level_percent) AS av, "
                   "COUNT(*) AS n FROM readings WHERE created_at >= ?", (since,))
    if not r["n"]:
        return {"count": 0}
    return {"count": r["n"], "min": round(float(r["mn"]), 1), "max": round(float(r["mx"]), 1),
            "avg": round(float(r["av"]), 1)}


@app.get("/api/usage")
def usage(days: int = Query(7, ge=1, le=60), tz_offset_min: int = Query(330, ge=-720, le=840),
          _user: dict = Depends(current_user)):
    """
    Litres USED and REFILLED per day. Readings are averaged into 10-minute blocks
    (removes sensor noise); every drop between blocks counts as usage, every rise as refill.
    """
    offset = timedelta(minutes=tz_offset_min)
    today_local = (now_utc() + offset).date()
    start_local = today_local - timedelta(days=days - 1)
    start_utc = datetime.combine(start_local, datetime.min.time(), timezone.utc) - offset

    with get_db() as db:
        s = load_settings(db)
        rows = db.all(
            f"""SELECT {db.epoch('created_at')} / 600 AS bucket, AVG(litres) AS litres
                FROM readings WHERE created_at >= ?
                GROUP BY bucket ORDER BY bucket""",
            (iso(start_utc - timedelta(minutes=10)),))

    result = {(start_local + timedelta(days=i)).isoformat(): {"used": 0.0, "refilled": 0.0, "refills": 0}
              for i in range(days)}
    refill_threshold = s["capacity_litres"] * 0.01     # rising >1% per 10 min = motor running
    prev, rising = None, False
    for r in rows:
        bucket, litres = int(r["bucket"]), float(r["litres"])
        if prev is not None and bucket - prev[0] <= 3:          # skip data gaps over 30 min
            day = (datetime.fromtimestamp(bucket * 600, timezone.utc) + offset).date().isoformat()
            if day in result:
                delta = litres - prev[1]
                if delta < -0.5:
                    result[day]["used"] += -delta
                elif delta > 0.5:
                    result[day]["refilled"] += delta
                now_rising = delta > refill_threshold
                if now_rising and not rising:
                    result[day]["refills"] += 1
                rising = now_rising
        prev = (bucket, litres)

    return [{"date": d, "used": round(v["used"]), "refilled": round(v["refilled"]), "refills": v["refills"]}
            for d, v in result.items()]


@app.get("/api/events")
def events(limit: int = Query(50, ge=1, le=500), type: Optional[str] = None,
           _user: dict = Depends(current_user)):
    sql, args = "SELECT * FROM events", []
    if type:
        sql += " WHERE type = ?"
        args.append(type)
    sql += " ORDER BY id DESC LIMIT ?"
    args.append(limit)
    with get_db() as db:
        return db.all(sql, args)


@app.get("/api/device")
def device(_user: dict = Depends(current_user)):
    """Health information about the ESP32."""
    row = Live.reading
    if not row:
        return {"has_data": False}
    day_ago = iso(now_utc() - timedelta(hours=24))
    with get_db() as db:
        outages = db.one("SELECT COUNT(*) AS n FROM events WHERE type = 'device' AND created_at >= ?", (day_ago,))["n"]
        last_outage = db.one("SELECT created_at FROM events WHERE type = 'device' ORDER BY id DESC LIMIT 1")
        first = db.one("SELECT created_at FROM readings ORDER BY id LIMIT 1")
        saved_24h = db.one("SELECT COUNT(*) AS n FROM readings WHERE created_at >= ?", (day_ago,))["n"]
    age = (now_utc() - datetime.fromisoformat(row["created_at"])).total_seconds()
    rssi = round(sum(Live.rssi) / len(Live.rssi)) if Live.rssi else row.get("rssi")
    return {
        "has_data": True,
        "online": age <= OFFLINE_AFTER_SECONDS,
        "last_seen": row["created_at"],
        "seconds_ago": int(age),
        "rssi": rssi,
        "readings_24h": max(len(Live.received), saved_24h),
        "saved_24h": saved_24h,
        "outages_24h": outages,
        "online_since": last_outage["created_at"] if last_outage else (first or row)["created_at"],
        "database": describe(),
        "demo": DEMO_MODE,
        "version": APP_VERSION,
    }


@app.get("/api/export.csv")
def export_csv(hours: float = Query(24, gt=0, le=24 * 60), tz_offset_min: int = Query(330),
               _user: dict = Depends(current_user)):
    """Download saved readings as a CSV file (opens in Excel)."""
    offset = timedelta(minutes=tz_offset_min)
    with get_db() as db:
        rows = db.all("SELECT created_at, distance_cm, level_percent, litres, status FROM readings "
                      "WHERE created_at >= ? ORDER BY created_at", (iso(now_utc() - timedelta(hours=hours)),))
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Time", "Distance (cm)", "Level (%)", "Litres", "Status"])
    for r in rows:
        local = datetime.fromisoformat(r["created_at"]) + offset
        writer.writerow([local.strftime("%Y-%m-%d %H:%M:%S"), r["distance_cm"], r["level_percent"], r["litres"], r["status"]])
    filename = f"aquasense-{(now_utc() + offset):%Y%m%d-%H%M}.csv"
    return StreamingResponse(iter([buf.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@app.get("/api/settings")
def get_settings(_user: dict = Depends(current_user)):
    with get_db() as db:
        return load_settings(db)


@app.put("/api/settings")
def update_settings(new: SettingsIn, _admin: dict = Depends(admin_user)):
    if DEMO_MODE:
        raise HTTPException(403, "Settings are locked on the public demo")
    if new.low_alert_percent >= new.high_alert_percent:
        raise HTTPException(400, "Low alert must be below high alert")
    with get_db() as db:
        for key, value in new.model_dump().items():
            db.execute("UPDATE settings SET value = ? WHERE key = ?", (value, key))
        return load_settings(db)


@app.delete("/api/readings")
def clear_readings(_admin: dict = Depends(admin_user)):
    """Delete all readings and alerts (useful after testing)."""
    if DEMO_MODE:
        raise HTTPException(403, "Not allowed on the public demo")
    with get_db() as db:
        db.execute("DELETE FROM readings")
        db.execute("DELETE FROM events")
    Live.reading = Live.saved = None
    Live.rssi.clear()
    Live.received.clear()
    return {"ok": True}


# Serve the built React app, so a browser only needs one address
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        file = FRONTEND_DIST / path
        if path and file.is_file():
            return FileResponse(file)
        return FileResponse(FRONTEND_DIST / "index.html")
