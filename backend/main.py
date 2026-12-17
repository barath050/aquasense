"""
Smart Water Tank Monitoring - Backend (FastAPI + SQLite)

The ESP32 sends the raw distance (sensor -> water surface) in cm.
The backend converts it into water level %, litres and alerts,
stores it in SQLite, and serves it to the React dashboard.

Run:  uvicorn main:app --host 0.0.0.0 --port 8000 --reload
"""

import asyncio
import os
import random
import sqlite3
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "water_tank.db"
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

# Simple shared key so random devices on the network can't post fake data.
# The ESP32 code must send the same key in the "X-API-Key" header.
DEVICE_API_KEY = os.getenv("DEVICE_API_KEY", "tank-secret-123")

# DEMO_MODE=1 -> the server makes its own fake readings (used for the public website,
# where no real ESP32 is connected). Visitors also can't change settings or delete data.
DEMO_MODE = os.getenv("DEMO_MODE", "0") == "1"

# A device is shown as "offline" if no reading arrived within this many seconds.
OFFLINE_AFTER_SECONDS = 30

DEFAULT_SETTINGS = {
    "tank_height_cm": 110.0,      # inside height of the tank (bottom -> top rim)
    "sensor_gap_cm": 25.0,        # distance from sensor to water when tank is FULL
    "capacity_litres": 1000.0,
    "low_alert_percent": 20.0,
    "high_alert_percent": 90.0,
}


# ---------------------------------------------------------------- database
@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db():
    with get_db() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS readings (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                distance_cm   REAL NOT NULL,
                level_percent REAL NOT NULL,
                litres        REAL NOT NULL,
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_readings_time ON readings(created_at);

            CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value REAL NOT NULL
            );
            """
        )
        for key, value in DEFAULT_SETTINGS.items():
            db.execute(
                "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, value)
            )


def load_settings(db) -> dict:
    rows = db.execute("SELECT key, value FROM settings").fetchall()
    return {r["key"]: r["value"] for r in rows}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


# ---------------------------------------------------------------- logic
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


def status_for(percent: float, s: dict) -> str:
    if percent <= s["low_alert_percent"]:
        return "low"
    if percent >= s["high_alert_percent"]:
        return "high"
    return "normal"


# ---------------------------------------------------------------- API models
class ReadingIn(BaseModel):
    distance_cm: float = Field(..., ge=0, le=600, description="Sensor to water surface, cm")


class SettingsIn(BaseModel):
    tank_height_cm: float = Field(..., gt=10, le=500)
    sensor_gap_cm: float = Field(..., ge=0, le=200)
    capacity_litres: float = Field(..., gt=0, le=100000)
    low_alert_percent: float = Field(..., ge=0, le=100)
    high_alert_percent: float = Field(..., ge=0, le=100)


# ---------------------------------------------------------------- app
# ---------------------------------------------------------------- demo mode
def insert_reading(db, distance_cm: float, s: dict, when: datetime):
    percent, litres = distance_to_level(distance_cm, s)
    db.execute(
        "INSERT INTO readings (distance_cm, level_percent, litres, created_at) "
        "VALUES (?, ?, ?, ?)",
        (round(distance_cm, 1), percent, litres, when.isoformat(timespec="milliseconds")),
    )


class FakeTank:
    """Water is used slowly through the day; when low, the 'motor' refills it."""

    def __init__(self):
        self.level = 65.0
        self.filling = False

    def step(self, minutes: float) -> float:
        # people use more water in the morning and evening
        hour = datetime.now().hour
        usage = 0.25 if hour in (6, 7, 8, 18, 19, 20) else 0.1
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


def seed_demo_history():
    """Fill the last 24 hours so the charts aren't empty after a restart."""
    with get_db() as db:
        if db.execute("SELECT COUNT(*) FROM readings").fetchone()[0] > 0:
            return
        s = load_settings(db)
        t = now_utc() - timedelta(hours=24)
        while t < now_utc():
            fake_tank.step(2)
            insert_reading(db, fake_tank.distance(s), s, t)
            t += timedelta(minutes=2)


async def demo_loop():
    while True:
        await asyncio.sleep(3)
        with get_db() as db:
            s = load_settings(db)
            fake_tank.step(3 / 60 * 20)   # sped up a little so changes are visible
            insert_reading(db, fake_tank.distance(s), s, now_utc())


@asynccontextmanager
async def lifespan(_app):
    init_db()
    task = None
    if DEMO_MODE:
        seed_demo_history()
        task = asyncio.create_task(demo_loop())
    yield
    if task:
        task.cancel()


app = FastAPI(title="Smart Water Tank API", version="1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.post("/api/readings", status_code=201)
def add_reading(reading: ReadingIn, x_api_key: str = Header(default="")):
    """Called by the ESP32 every few seconds."""
    if x_api_key != DEVICE_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid API key")

    with get_db() as db:
        s = load_settings(db)
        percent, litres = distance_to_level(reading.distance_cm, s)
        db.execute(
            "INSERT INTO readings (distance_cm, level_percent, litres, created_at) "
            "VALUES (?, ?, ?, ?)",
            (reading.distance_cm, percent, litres, now_utc().isoformat(timespec="milliseconds")),
        )
    return {"level_percent": percent, "litres": litres, "status": status_for(percent, s)}


@app.get("/api/latest")
def latest():
    """Current tank state for the dashboard."""
    with get_db() as db:
        s = load_settings(db)
        row = db.execute(
            "SELECT * FROM readings ORDER BY id DESC LIMIT 1"
        ).fetchone()

        if row is None:
            return {"has_data": False, "online": False, "settings": s, "demo": DEMO_MODE}

        created = datetime.fromisoformat(row["created_at"])
        age = (now_utc() - created).total_seconds()

        # Fill rate: compare with the reading ~5 minutes ago (litres per minute)
        past = db.execute(
            "SELECT litres, created_at FROM readings WHERE created_at <= ? "
            "ORDER BY id DESC LIMIT 1",
            ((created - timedelta(minutes=5)).isoformat(timespec="milliseconds"),),
        ).fetchone()
        rate = None
        if past:
            minutes = (created - datetime.fromisoformat(past["created_at"])).total_seconds() / 60
            if minutes > 0:
                rate = round((row["litres"] - past["litres"]) / minutes, 1)

        return {
            "has_data": True,
            "online": age <= OFFLINE_AFTER_SECONDS,
            "seconds_ago": int(age),
            "distance_cm": row["distance_cm"],
            "level_percent": row["level_percent"],
            "litres": row["litres"],
            "status": status_for(row["level_percent"], s),
            "rate_lpm": rate,
            "updated_at": row["created_at"],
            "settings": s,
            "demo": DEMO_MODE,
        }


@app.get("/api/history")
def history(hours: float = Query(24, gt=0, le=24 * 30), points: int = Query(120, ge=10, le=500)):
    """
    Readings for the chart. The ESP32 sends a reading every few seconds, so a day
    can be 20,000+ rows. We average them into `points` buckets so the phone only
    downloads a small amount of data.
    """
    since = now_utc() - timedelta(hours=hours)
    bucket_seconds = max(1, int(hours * 3600 / points))
    with get_db() as db:
        rows = db.execute(
            """
            SELECT CAST(strftime('%s', created_at) AS INTEGER) / ? AS bucket,
                   MIN(created_at)    AS t,
                   AVG(level_percent) AS level,
                   AVG(litres)        AS litres
            FROM readings
            WHERE created_at >= ?
            GROUP BY bucket
            ORDER BY bucket
            """,
            (bucket_seconds, since.isoformat(timespec="milliseconds")),
        ).fetchall()
    return [
        {"t": r["t"], "level": round(r["level"], 1), "litres": round(r["litres"], 1)}
        for r in rows
    ]


@app.get("/api/stats")
def stats(hours: float = Query(24, gt=0, le=24 * 30)):
    since = (now_utc() - timedelta(hours=hours)).isoformat(timespec="milliseconds")
    with get_db() as db:
        r = db.execute(
            "SELECT MIN(level_percent) mn, MAX(level_percent) mx, AVG(level_percent) av, "
            "COUNT(*) n FROM readings WHERE created_at >= ?",
            (since,),
        ).fetchone()
    if not r["n"]:
        return {"count": 0}
    return {
        "count": r["n"],
        "min": round(r["mn"], 1),
        "max": round(r["mx"], 1),
        "avg": round(r["av"], 1),
    }


@app.get("/api/settings")
def get_settings():
    with get_db() as db:
        return load_settings(db)


@app.put("/api/settings")
def update_settings(new: SettingsIn):
    if DEMO_MODE:
        raise HTTPException(403, "Settings are locked on the public demo")
    if new.low_alert_percent >= new.high_alert_percent:
        raise HTTPException(400, "Low alert must be below high alert")
    with get_db() as db:
        for key, value in new.model_dump().items():
            db.execute("UPDATE settings SET value = ? WHERE key = ?", (value, key))
        return load_settings(db)


@app.delete("/api/readings")
def clear_readings():
    """Remove all readings (useful after testing with the simulator)."""
    if DEMO_MODE:
        raise HTTPException(403, "Not allowed on the public demo")
    with get_db() as db:
        db.execute("DELETE FROM readings")
    return {"ok": True}


# Serve the built React app, so the phone only needs one address: http://<PC-IP>:8000
if FRONTEND_DIST.exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        file = FRONTEND_DIST / path
        if path and file.is_file():
            return FileResponse(file)
        return FileResponse(FRONTEND_DIST / "index.html")
