"""
Login system.

* Passwords are never stored - only a salted PBKDF2-SHA256 hash.
* After login the server creates a random session token (valid 7 days) and stores it
  in the sessions table. The app sends it with every request in the header
  "Authorization: Bearer <token>" (the browser keeps it).
* Two roles: admin (can change settings and manage users) and viewer (read only).
* 5 wrong passwords lock that username for 5 minutes.
* Sign-up with email: a 6-digit code (OTP) is emailed, the user types it back to
  prove the email is theirs. New accounts wait as "pending" until the admin approves.
"""

import hashlib
import hmac
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Depends, Header, HTTPException

import mailer
from db import get_db

SESSION_DAYS = 7
HASH_ROUNDS = 200_000
MAX_FAILED = 5
LOCK_SECONDS = 5 * 60

_failed = {}   # username -> (count, first_failure_time); kept in memory

OTP_MINUTES = 10          # a code works for 10 minutes
OTP_RESEND_SECONDS = 60   # one new code per email per minute
OTP_MAX_TRIES = 5         # 5 wrong codes -> must ask for a new one
OTP_PER_HOUR = 30         # all emails together (protects the free 300/day email quota)
_sent_times = []          # when codes were sent, for the hourly limit
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


# ---------------------------------------------------------------- passwords
def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)                       # random, different for every user
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, HASH_ROUNDS)
    return f"pbkdf2_sha256${HASH_ROUNDS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    try:
        _algo, rounds, salt_hex, digest_hex = stored.split("$")
        digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt_hex), int(rounds))
        return hmac.compare_digest(digest.hex(), digest_hex)    # constant-time comparison
    except (ValueError, TypeError):
        return False


# ---------------------------------------------------------------- lockout
def check_locked(username: str):
    count, since = _failed.get(username, (0, 0))
    if count >= MAX_FAILED:
        wait = LOCK_SECONDS - (time.time() - since)
        if wait > 0:
            raise HTTPException(429, f"Too many wrong attempts. Try again in {int(wait // 60) + 1} min.")
        _failed.pop(username, None)


def record_failure(username: str):
    count, since = _failed.get(username, (0, time.time()))
    _failed[username] = (count + 1, since)


# ---------------------------------------------------------------- users & sessions
def count_users() -> int:
    with get_db() as db:
        return db.one("SELECT COUNT(*) AS n FROM users")["n"]


USER_COLUMNS = "id, username, role, email, status, created_at"


def create_user(username: str, password: str, role: str,
                email: Optional[str] = None, status: str = "active") -> dict:
    with get_db() as db:
        if db.one("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (username,)):
            raise HTTPException(409, "That username is already taken")
        if email and db.one("SELECT id FROM users WHERE email = ?", (email,)):
            raise HTTPException(409, "An account with this email already exists")
        db.execute("INSERT INTO users (username, password_hash, role, created_at, email, status) "
                   "VALUES (?, ?, ?, ?, ?, ?)",
                   (username, hash_password(password), role, now_iso(), email, status))
        return db.one(f"SELECT {USER_COLUMNS} FROM users WHERE username = ?", (username,))


# ---------------------------------------------------------------- sign-up with email code
def clean_email(email: str) -> str:
    email = email.strip().lower()
    if len(email) > 254 or not EMAIL_RE.match(email):
        raise HTTPException(400, "Enter a valid email address")
    return email


def request_signup_code(email: str) -> dict:
    email = clean_email(email)
    now = datetime.now(timezone.utc)
    with get_db() as db:
        if db.one("SELECT id FROM users WHERE email = ?", (email,)):
            raise HTTPException(409, "An account with this email already exists - please log in")
        old = db.one("SELECT sent_at FROM email_otps WHERE email = ?", (email,))
        if old:
            waited = (now - datetime.fromisoformat(old["sent_at"])).total_seconds()
            if waited < OTP_RESEND_SECONDS:
                raise HTTPException(429, f"Please wait {int(OTP_RESEND_SECONDS - waited) + 1} s before asking for a new code")

    hour_ago = time.time() - 3600
    _sent_times[:] = [t for t in _sent_times if t > hour_ago]
    if len(_sent_times) >= OTP_PER_HOUR:
        raise HTTPException(429, "Too many sign-ups right now. Please try again later.")

    code = f"{secrets.randbelow(1_000_000):06d}"            # random 000000-999999
    with get_db() as db:
        db.execute("DELETE FROM email_otps WHERE email = ?", (email,))
        db.execute("INSERT INTO email_otps (email, code_hash, expires_at, attempts, sent_at) VALUES (?, ?, ?, 0, ?)",
                   (email, hash_password(code),             # only the hash is stored, like passwords
                    (now + timedelta(minutes=OTP_MINUTES)).isoformat(timespec="milliseconds"),
                    now.isoformat(timespec="milliseconds")))
    try:
        mailer.send_otp(email, code, OTP_MINUTES)
    except RuntimeError:
        with get_db() as db:
            db.execute("DELETE FROM email_otps WHERE email = ?", (email,))
        raise HTTPException(502, "Couldn't send the email right now. Please try again in a few minutes.")
    _sent_times.append(time.time())
    return {"sent": True, "email": email, "expires_minutes": OTP_MINUTES, "resend_seconds": OTP_RESEND_SECONDS}


def verify_signup(email: str, code: str, username: str, password: str) -> dict:
    email = clean_email(email)
    problem = None   # decided inside the database block, raised after it (so the change is saved)
    with get_db() as db:
        otp = db.one("SELECT * FROM email_otps WHERE email = ?", (email,))
        if not otp:
            problem = (400, "No code found for this email - ask for a new one")
        elif otp["expires_at"] < now_iso():
            db.execute("DELETE FROM email_otps WHERE email = ?", (email,))
            problem = (400, "This code has expired - ask for a new one")
        elif not verify_password(code.strip(), otp["code_hash"]):
            tries = otp["attempts"] + 1
            if tries >= OTP_MAX_TRIES:
                db.execute("DELETE FROM email_otps WHERE email = ?", (email,))
                problem = (429, "Too many wrong codes - ask for a new one")
            else:
                db.execute("UPDATE email_otps SET attempts = ? WHERE email = ?", (tries, email))
                problem = (400, f"Wrong code ({OTP_MAX_TRIES - tries} tries left)")
    if problem:
        raise HTTPException(*problem)
    # email proven -> create the account; it waits for the admin's approval
    user = create_user(username, password, "viewer", email=email, status="pending")
    with get_db() as db:
        db.execute("DELETE FROM email_otps WHERE email = ?", (email,))
    return {"pending": True, "user": public_user(user)}


def approve_user(user_id: int) -> dict:
    with get_db() as db:
        db.execute("UPDATE users SET status = 'active' WHERE id = ?", (user_id,))
        user = db.one(f"SELECT {USER_COLUMNS} FROM users WHERE id = ?", (user_id,))
    if not user:
        raise HTTPException(404, "User not found")
    return user


def login(username: str, password: str) -> dict:
    key = username.strip().lower()
    check_locked(key)
    with get_db() as db:
        # log in with the username OR the email address
        user = db.one("SELECT * FROM users WHERE LOWER(username) = ? OR email = ?", (key, key))
        if not user or not verify_password(password, user["password_hash"]):
            record_failure(key)
            # same message for unknown user and wrong password (doesn't reveal which usernames exist)
            raise HTTPException(401, "Wrong username or password")
        _failed.pop(key, None)
        if user["status"] != "active":
            raise HTTPException(403, "Your account is waiting for the admin's approval")
        token = secrets.token_urlsafe(32)
        expires = datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)
        db.execute("DELETE FROM sessions WHERE expires_at < ?", (now_iso(),))   # tidy old sessions
        db.execute("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)",
                   (token, user["id"], expires.isoformat(timespec="milliseconds")))
    return {"token": token, "user": public_user(user)}


def logout(token: str):
    with get_db() as db:
        db.execute("DELETE FROM sessions WHERE token = ?", (token,))


def public_user(user: dict) -> dict:
    return {"id": user["id"], "username": user["username"], "role": user["role"],
            "email": user.get("email"), "status": user.get("status", "active")}


def _token_from_header(authorization: Optional[str]) -> Optional[str]:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:].strip()
    return None


# ---------------------------------------------------------------- FastAPI dependencies
def current_user(authorization: Optional[str] = Header(default=None)) -> dict:
    """Add `user = Depends(current_user)` to an endpoint to require login."""
    token = _token_from_header(authorization)
    if not token:
        raise HTTPException(401, "Please log in")
    with get_db() as db:
        row = db.one(
            "SELECT u.id, u.username, u.role, u.email, u.status, s.expires_at FROM sessions s "
            "JOIN users u ON u.id = s.user_id WHERE s.token = ?", (token,))
    if not row or row["expires_at"] < now_iso() or row["status"] != "active":
        raise HTTPException(401, "Session expired - please log in again")
    return {"id": row["id"], "username": row["username"], "role": row["role"],
            "email": row["email"], "token": token}


def admin_user(user: dict = Depends(current_user)) -> dict:
    """Add `user = Depends(admin_user)` to an endpoint that only admins may use."""
    if user["role"] != "admin":
        raise HTTPException(403, "Only an admin can do this")
    return user
