"""
Database layer - works with two databases:

  * Cloud PostgreSQL (Neon) when the environment variable DATABASE_URL is set
    (this is what runs on Render, so no data is stored on your computer).
  * A local SQLite file (water_tank.db) when DATABASE_URL is not set
    (handy for testing on a laptop without internet).

The rest of the program calls get_db() and never needs to know which one is used.
"""

import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()
USE_POSTGRES = DATABASE_URL.startswith(("postgres://", "postgresql://"))
SQLITE_PATH = Path(__file__).resolve().parent / "water_tank.db"

_pool = None


def _get_pool():
    """One shared pool of open connections to the cloud database.
    Opening a new encrypted connection to Neon for every request would be slow,
    so a few connections are kept open and reused."""
    global _pool
    if _pool is None:
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool
        _pool = ConnectionPool(
            DATABASE_URL, min_size=1, max_size=5, open=True,
            kwargs={"row_factory": dict_row, "autocommit": False, "client_encoding": "UTF8"},
            check=ConnectionPool.check_connection,   # replaces connections closed by Neon's auto-sleep
        )
    return _pool


class DB:
    """Small wrapper so the same SQL works on SQLite and PostgreSQL.
    Queries are written with ? placeholders (SQLite style); for PostgreSQL
    they are converted to %s automatically."""

    def __init__(self, conn, postgres):
        self.conn, self.postgres = conn, postgres

    def execute(self, sql, params=()):
        if self.postgres:
            sql = sql.replace("?", "%s")
        cur = self.conn.cursor()
        cur.execute(sql, params)
        return cur

    def one(self, sql, params=()):
        row = self.execute(sql, params).fetchone()
        return dict(row) if row is not None else None

    def all(self, sql, params=()):
        return [dict(r) for r in self.execute(sql, params).fetchall()]

    def epoch(self, column):
        """SQL expression: seconds since 1970 for an ISO time column (used to group charts)."""
        if self.postgres:
            return f"CAST(EXTRACT(EPOCH FROM CAST({column} AS timestamptz)) AS BIGINT)"
        return f"CAST(strftime('%s', {column}) AS INTEGER)"


@contextmanager
def get_db():
    """Open a database connection, commit when the block finishes, roll back on error."""
    if USE_POSTGRES:
        with _get_pool().connection() as conn:     # commits on success, rolls back on error
            yield DB(conn, True)
    else:
        conn = sqlite3.connect(SQLITE_PATH)
        conn.row_factory = sqlite3.Row
        try:
            yield DB(conn, False)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()


def schema(postgres):
    """CREATE TABLE statements for each database type."""
    pk = "BIGSERIAL PRIMARY KEY" if postgres else "INTEGER PRIMARY KEY AUTOINCREMENT"
    real = "DOUBLE PRECISION" if postgres else "REAL"
    return [
        f"""CREATE TABLE IF NOT EXISTS readings (
                id            {pk},
                distance_cm   {real} NOT NULL,
                level_percent {real} NOT NULL,
                litres        {real} NOT NULL,
                status        TEXT NOT NULL DEFAULT 'normal',
                rssi          INTEGER,
                created_at    TEXT NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS idx_readings_time ON readings(created_at)",
        f"""CREATE TABLE IF NOT EXISTS settings (
                key   TEXT PRIMARY KEY,
                value {real} NOT NULL)""",
        f"""CREATE TABLE IF NOT EXISTS events (
                id            {pk},
                type          TEXT NOT NULL,
                message       TEXT NOT NULL,
                level_percent {real},
                created_at    TEXT NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS idx_events_time ON events(created_at)",
        f"""CREATE TABLE IF NOT EXISTS users (
                id            {pk},
                username      TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                role          TEXT NOT NULL DEFAULT 'viewer',
                created_at    TEXT NOT NULL,
                email         TEXT,
                status        TEXT NOT NULL DEFAULT 'active')""",
        """CREATE TABLE IF NOT EXISTS sessions (
                token      TEXT PRIMARY KEY,
                user_id    INTEGER NOT NULL,
                expires_at TEXT NOT NULL)""",
        "CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)",
        # one-time codes sent by email during sign-up (only a hash of the code is kept)
        """CREATE TABLE IF NOT EXISTS email_otps (
                email      TEXT PRIMARY KEY,
                code_hash  TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                attempts   INTEGER NOT NULL DEFAULT 0,
                sent_at    TEXT NOT NULL)""",
    ]


def create_tables(default_settings):
    with get_db() as db:
        for stmt in schema(db.postgres):
            db.execute(stmt)
        # Upgrade SQLite databases made by version 1.0 (they lack these two columns)
        if not db.postgres:
            cols = {r["name"] for r in db.all("PRAGMA table_info(readings)")}
            if "status" not in cols:
                db.execute("ALTER TABLE readings ADD COLUMN status TEXT NOT NULL DEFAULT 'normal'")
            if "rssi" not in cols:
                db.execute("ALTER TABLE readings ADD COLUMN rssi INTEGER")
        # Upgrade users tables made by the first 2.1 build (no email/status yet)
        if db.postgres:
            db.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT")
            db.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'")
        else:
            cols = {r["name"] for r in db.all("PRAGMA table_info(users)")}
            if "email" not in cols:
                db.execute("ALTER TABLE users ADD COLUMN email TEXT")
            if "status" not in cols:
                db.execute("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email)")
        for key, value in default_settings.items():
            db.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
                       (key, value))


def describe():
    return "PostgreSQL (cloud)" if USE_POSTGRES else "SQLite (local file)"
