"""
Smart Water Tank Monitoring - Backend (FastAPI + SQLite)

The ESP32 sends the raw distance (sensor -> water surface) in cm.
The backend converts it into water level %, litres and alerts,
stores it in SQLite, and serves it to the React dashboard.

Run:  uvicorn main:app --host 0.0.0.0 --port 8000 --reload
API docs: http://localhost:8000/docs
"""

import asyncio
import csv
import io
import os
import random
import sqlite3
from contextlib import asynccontextmanager, contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

APP_VERSION = "2.0"
BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "water_tank.db"
FRONTEND_DIST = BASE_DIR.parent / "frontend" / "dist"

# Simple shared key so random devices on the network can't post fake data.
# The ESP32 code must send the same key in the "X-API-Key" header.
DEVICE_API_KEY = os.getenv("DEVICE_API_KEY", "tank-secret-123")

# DEMO_MODE=1 -> the server makes its own fake readings (used for the public website,
# where no real ESP32 is connected). Visitors also can't change settings or delete data.
DEMO_MODE = os.getenv("DEMO_MODE", "0") == "1"

# Device is shown as "offline" if no reading arrived within this many seconds.
OFFLINE_AFTER_SECONDS = 30
# A gap longer than this between two readings is logged as an outage event.
OUTAGE_EVENT_MINUTES = 10
# Alerts only clear after the level moves this far back (stops alert spam from sensor noise).
HYSTERESIS_PERCENT = 3

DEFAULT_SETTINGS = {
    "tank_height_cm": 110.0,      # inside height of the tank (floor -> full-water line)
    "sensor_gap_cm": 25.0,        # distance from sensor to water when tank is FULL
    "capacity_litres": 1000.0,
    "low_alert_percent": 20.0,
    "high_alert_percent": 90.0,
}


# ================================================================ database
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

            CREATE TABLE IF NOT EXISTS events (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                type          TEXT NOT NULL,     -- low | high | normal | device
                message       TEXT NOT NULL,
                level_percent REAL,
                created_at    TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_events_time ON events(created_at);
            """
        )
        # Upgrade databases created by version 1.0 (adds the new columns)
        cols = {r["name"] for r in db.execute("PRAGMA table_info(readings)")}
        if "status" not in cols:
            db.execute("ALTER TABLE readings ADD COLUMN status TEXT NOT NULL DEFAULT 'normal'")
        if "rssi" not in cols:
            db.execute("ALTER TABLE readings ADD COLUMN rssi INTEGER")

        for key, value in DEFAULT_SETTINGS.items():
            db.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", (key, value))


def load_settings(db) -> dict:
    rows = db.execute("SELECT key, value FROM settings").fetchall()
    return {r["key"]: r["value"] for r in rows}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.isoformat(timespec="milliseconds")


# ================================================================ logic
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
    """Water status with hysteresis: an alert clears only after the level
    moves a few percent back, so sensor noise can't flip it on and off."""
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


def add_event(db, type_: str, message: str, percent: Optional[float], when: datetime):
    db.execute(
        "INSERT INTO events (type, message, level_percent, created_at) VALUES (?, ?, ?, ?)",
        (type_, message, percent, iso(when)),
    )


def insert_reading(db, distance_cm: float, s: dict, when: datetime, rssi: Optional[int] = None):
    """Store one reading and log any alert / outage events it causes."""
    percent, litres = distance_to_level(distance_cm, s)
    prev = db.execute(
        "SELECT status, created_at FROM readings ORDER BY id DESC LIMIT 1"
    ).fetchone()
    prev_status = prev["status"] if prev else None
    status = next_status(percent, prev_status, s)

    if prev:
        gap_min = (when - datetime.fromisoformat(prev["created_at"])).total_seconds() / 60
        if gap_min > OUTAGE_EVENT_MINUTES:
            add_event(db, "device", f"Device back online after {format_duration(gap_min)} offline",
                      percent, when)

    if status != prev_status:
        if status == "low":
            add_event(db, "low", f"Water dropped below {s['low_alert_percent']:.0f}% "
                                 f"({litres:.0f} L left)", percent, when)
        elif status == "high":
            add_event(db, "high", f"Tank reached {s['high_alert_percent']:.0f}% - "
                                  f"turn off the motor to avoid overflow", percent, when)
        elif prev_status is not None:
            add_event(db, "normal", "Water level back to normal", percent, when)

    db.execute(
        "INSERT INTO readings (distance_cm, level_percent, litres, status, rssi, created_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (round(distance_cm, 1), percent, litres, status, rssi, iso(when)),
    )
    return percent, litres, status


def format_duration(minutes: float) -> str:
    if minutes < 60:
        return f"{minutes:.0f} min"
    hours = minutes / 60
    return f"{hours:.1f} h" if hours < 24 else f"{hours / 24:.1f} days"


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


def seed_demo_history(days: int = 7):
    """Fill the last week so charts and usage aren't empty after a restart."""
    with get_db() as db:
        if db.execute("SELECT COUNT(*) FROM readings").fetchone()[0] > 0:
            return
        s = load_settings(db)
        t = now_utc() - timedelta(days=days)
        while t < now_utc():
            fake_tank.step(3, (t + IST).hour, (t + IST).toordinal())
            insert_reading(db, fake_tank.distance(s), s, t, rssi=random.randint(-68, -52))
            t += timedelta(minutes=3)


async def demo_loop():
    while True:
        await asyncio.sleep(3)
        with get_db() as db:
            s = load_settings(db)
            fake_tank.step(3 / 60 * 20, (now_utc() + IST).hour, (now_utc() + IST).toordinal())   # sped up so changes are visible
            insert_reading(db, fake_tank.distance(s), s, now_utc(), rssi=random.randint(-66, -54))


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


# ================================================================ API models
class ReadingIn(BaseModel):
    distance_cm: float = Field(..., ge=0, le=600, description="Sensor to water surface, cm")
    rssi: Optional[int] = Field(None, ge=-120, le=0, description="WiFi signal strength, dBm")


class SettingsIn(BaseModel):
    tank_height_cm: float = Field(..., gt=10, le=500)
    sensor_gap_cm: float = Field(..., ge=0, le=200)
    capacity_litres: float = Field(..., gt=0, le=100000)
    low_alert_percent: float = Field(..., ge=0, le=100)
    high_alert_percent: float = Field(..., ge=0, le=100)


# ================================================================ app
app = FastAPI(title="AquaSense - Smart Water Tank API", version=APP_VERSION, lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.post("/api/readings", status_code=201)
def add_reading(reading: ReadingIn, x_api_key: str = Header(default="")):
    """Called by the ESP32 every few seconds."""
    if x_api_key != DEVICE_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid API key")
    with get_db() as db:
        s = load_settings(db)
        percent, litres, status = insert_reading(db, reading.distance_cm, s, now_utc(), reading.rssi)
    return {"level_percent": percent, "litres": litres, "status": status}


@app.get("/api/latest")
def latest():
    """Current tank state for the dashboard."""
    with get_db() as db:
        s = load_settings(db)
        row = db.execute("SELECT * FROM readings ORDER BY id DESC LIMIT 1").fetchone()
        if row is None:
            return {"has_data": False, "online": False, "settings": s, "demo": DEMO_MODE}

        created = datetime.fromisoformat(row["created_at"])
        age = (now_utc() - created).total_seconds()

        # Fill / usage rate: compare with the reading ~5 minutes earlier (litres per minute)
        past = db.execute(
            "SELECT litres, created_at FROM readings WHERE created_at <= ? ORDER BY id DESC LIMIT 1",
            (iso(created - timedelta(minutes=5)),),
        ).fetchone()
        rate = None
        if past:
            minutes = (created - datetime.fromisoformat(past["created_at"])).total_seconds() / 60
            if 0 < minutes < 30:
                rate = round((row["litres"] - past["litres"]) / minutes, 1)

        last_event = db.execute("SELECT id FROM events ORDER BY id DESC LIMIT 1").fetchone()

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
                   MIN(created_at) AS t, AVG(level_percent) AS level, AVG(litres) AS litres
            FROM readings WHERE created_at >= ?
            GROUP BY bucket ORDER BY bucket
            """,
            (bucket_seconds, iso(since)),
        ).fetchall()
    return [{"t": r["t"], "level": round(r["level"], 1), "litres": round(r["litres"], 1)} for r in rows]


@app.get("/api/stats")
def stats(hours: float = Query(24, gt=0, le=24 * 30)):
    since = iso(now_utc() - timedelta(hours=hours))
    with get_db() as db:
        r = db.execute(
            "SELECT MIN(level_percent) mn, MAX(level_percent) mx, AVG(level_percent) av, "
            "COUNT(*) n FROM readings WHERE created_at >= ?",
            (since,),
        ).fetchone()
    if not r["n"]:
        return {"count": 0}
    return {"count": r["n"], "min": round(r["mn"], 1), "max": round(r["mx"], 1), "avg": round(r["av"], 1)}


@app.get("/api/usage")
def usage(days: int = Query(7, ge=1, le=60), tz_offset_min: int = Query(330, ge=-720, le=840)):
    """
    Litres USED and REFILLED per day.
    Readings are first averaged into 10-minute blocks (removes sensor noise),
    then every drop between blocks counts as usage and every rise as refill.
    """
    offset = timedelta(minutes=tz_offset_min)
    today_local = (now_utc() + offset).date()
    start_local = today_local - timedelta(days=days - 1)
    start_utc = datetime.combine(start_local, datetime.min.time(), timezone.utc) - offset

    with get_db() as db:
        s = load_settings(db)
        rows = db.execute(
            """
            SELECT CAST(strftime('%s', created_at) AS INTEGER) / 600 AS bucket,
                   AVG(litres) AS litres
            FROM readings WHERE created_at >= ?
            GROUP BY bucket ORDER BY bucket
            """,
            (iso(start_utc - timedelta(minutes=10)),),
        ).fetchall()

    result = {
        (start_local + timedelta(days=i)).isoformat(): {"used": 0.0, "refilled": 0.0, "refills": 0}
        for i in range(days)
    }
    refill_threshold = s["capacity_litres"] * 0.01    # rising >1% per 10 min = motor running
    prev, rising = None, False
    for r in rows:
        if prev is not None and r["bucket"] - prev["bucket"] <= 3:      # skip data gaps
            day = (datetime.fromtimestamp(r["bucket"] * 600, timezone.utc) + offset).date().isoformat()
            if day in result:
                delta = r["litres"] - prev["litres"]
                if delta < -0.5:
                    result[day]["used"] += -delta
                elif delta > 0.5:
                    result[day]["refilled"] += delta
                now_rising = delta > refill_threshold
                if now_rising and not rising:
                    result[day]["refills"] += 1
                rising = now_rising
        prev = r

    return [
        {"date": d, "used": round(v["used"]), "refilled": round(v["refilled"]), "refills": v["refills"]}
        for d, v in result.items()
    ]


@app.get("/api/events")
def events(limit: int = Query(50, ge=1, le=500), type: Optional[str] = None):
    """Alert history (newest first)."""
    sql, args = "SELECT * FROM events", []
    if type:
        sql += " WHERE type = ?"
        args.append(type)
    sql += " ORDER BY id DESC LIMIT ?"
    args.append(limit)
    with get_db() as db:
        rows = db.execute(sql, args).fetchall()
    return [dict(r) for r in rows]


@app.get("/api/device")
def device():
    """Health information about the ESP32."""
    with get_db() as db:
        last = db.execute("SELECT created_at, rssi FROM readings ORDER BY id DESC LIMIT 1").fetchone()
        if not last:
            return {"has_data": False}
        first = db.execute("SELECT created_at FROM readings ORDER BY id LIMIT 1").fetchone()
        day_ago = iso(now_utc() - timedelta(hours=24))
        count_24h = db.execute(
            "SELECT COUNT(*) FROM readings WHERE created_at >= ?", (day_ago,)
        ).fetchone()[0]
        outages_24h = db.execute(
            "SELECT COUNT(*) FROM events WHERE type = 'device' AND created_at >= ?", (day_ago,)
        ).fetchone()[0]
        last_outage = db.execute(
            "SELECT created_at FROM events WHERE type = 'device' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        rssi_avg = db.execute(
            "SELECT AVG(rssi) FROM (SELECT rssi FROM readings WHERE rssi IS NOT NULL "
            "ORDER BY id DESC LIMIT 20)"
        ).fetchone()[0]

    age = (now_utc() - datetime.fromisoformat(last["created_at"])).total_seconds()
    online_since = last_outage["created_at"] if last_outage else first["created_at"]
    return {
        "has_data": True,
        "online": age <= OFFLINE_AFTER_SECONDS,
        "last_seen": last["created_at"],
        "seconds_ago": int(age),
        "rssi": round(rssi_avg) if rssi_avg is not None else None,
        "readings_24h": count_24h,
        "outages_24h": outages_24h,
        "online_since": online_since,
        "first_seen": first["created_at"],
        "demo": DEMO_MODE,
        "version": APP_VERSION,
    }


@app.get("/api/export.csv")
def export_csv(hours: float = Query(24, gt=0, le=24 * 60), tz_offset_min: int = Query(330)):
    """Download readings as a CSV file (opens in Excel)."""
    offset = timedelta(minutes=tz_offset_min)
    with get_db() as db:
        rows = db.execute(
            "SELECT created_at, distance_cm, level_percent, litres, status FROM readings "
            "WHERE created_at >= ? ORDER BY id",
            (iso(now_utc() - timedelta(hours=hours)),),
        ).fetchall()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Time", "Distance (cm)", "Level (%)", "Litres", "Status"])
    for r in rows:
        local = datetime.fromisoformat(r["created_at"]) + offset
        writer.writerow([local.strftime("%Y-%m-%d %H:%M:%S"), r["distance_cm"],
                         r["level_percent"], r["litres"], r["status"]])
    filename = f"aquasense-{(now_utc() + offset):%Y%m%d-%H%M}.csv"
    return StreamingResponse(
        iter([buf.getvalue()]), media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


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
    """Remove all readings and alerts (useful after testing with the simulator)."""
    if DEMO_MODE:
        raise HTTPException(403, "Not allowed on the public demo")
    with get_db() as db:
        db.execute("DELETE FROM readings")
        db.execute("DELETE FROM events")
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
