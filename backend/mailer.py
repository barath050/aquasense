"""
Sends the sign-up code (OTP) by email using Brevo's HTTPS API.

Why not Gmail SMTP? Render's free plan blocks the SMTP ports (25, 465, 587),
so we call Brevo over normal HTTPS (port 443) instead. Free: 300 emails/day.

Environment variables (set on Render, never in GitHub):
  BREVO_API_KEY    API key from Brevo > SMTP & API > API keys
  MAIL_FROM        the sender address you verified in Brevo (e.g. your Gmail)
  MAIL_FROM_NAME   name shown to the receiver (default "AquaSense")

If BREVO_API_KEY is not set (testing on your PC), the code is printed in the
server log instead of being emailed.
"""

import json
import os
import urllib.error
import urllib.request

BREVO_URL = os.getenv("BREVO_URL", "https://api.brevo.com/v3/smtp/email")
BREVO_API_KEY = os.getenv("BREVO_API_KEY", "")
MAIL_FROM = os.getenv("MAIL_FROM", "")
MAIL_FROM_NAME = os.getenv("MAIL_FROM_NAME", "AquaSense")


def email_ready() -> bool:
    return bool(BREVO_API_KEY and MAIL_FROM)


def mode() -> str:
    return "email" if email_ready() else "server-log"


def send_otp(to_email: str, code: str, minutes: int) -> None:
    """Raises RuntimeError if the email could not be sent."""
    if not email_ready():
        print(f"[AquaSense] Email not set up (BREVO_API_KEY / MAIL_FROM) - sign-up code for {to_email}: {code}")
        return

    html = f"""
    <div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#0f172a">
      <h2 style="margin:0 0 8px">AquaSense</h2>
      <p>Use this code to verify your email and create your account:</p>
      <p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:16px 0">{code}</p>
      <p style="color:#64748b">It expires in {minutes} minutes. If you didn't ask for this, ignore this email.</p>
    </div>"""
    body = {
        "sender": {"name": MAIL_FROM_NAME, "email": MAIL_FROM},
        "to": [{"email": to_email}],
        "subject": f"{code} is your AquaSense code",
        "htmlContent": html,
        "textContent": f"Your AquaSense code is {code}. It expires in {minutes} minutes.",
    }
    req = urllib.request.Request(
        BREVO_URL, data=json.dumps(body).encode(), method="POST",
        headers={"api-key": BREVO_API_KEY, "content-type": "application/json", "accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            if res.status not in (200, 201, 202):
                raise RuntimeError(f"Brevo answered {res.status}")
    except urllib.error.HTTPError as e:
        # e.g. 401 wrong API key, 400 sender not verified - visible in Render logs
        print(f"[AquaSense] Brevo error {e.code}: {e.read()[:300]!r}")
        raise RuntimeError("email service refused the message") from e
    except (urllib.error.URLError, TimeoutError) as e:
        print(f"[AquaSense] Could not reach Brevo: {e}")
        raise RuntimeError("email service not reachable") from e
