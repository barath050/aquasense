"""
Fake ESP32 - sends realistic readings to the backend so you can build and
test the dashboard before the real sensor is connected.

It uses exactly the same API call the real ESP32 will use.

Run (in a second terminal, while the backend is running):
    python simulator.py
Optional:  python simulator.py --interval 2 --url http://localhost:8000
"""

import argparse
import json
import random
import time
import urllib.request

TANK_HEIGHT = 110.0   # must roughly match the Settings page
SENSOR_GAP = 25.0


def send(url: str, key: str, distance: float):
    body = {"distance_cm": round(distance, 1), "rssi": random.randint(-68, -52)}
    req = urllib.request.Request(
        f"{url}/api/readings",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "X-API-Key": key},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=5) as res:
        return json.loads(res.read())


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--url", default="http://localhost:8000")
    p.add_argument("--key", default="tank-secret-123")
    p.add_argument("--interval", type=float, default=3.0, help="seconds between readings")
    args = p.parse_args()

    level = 60.0          # percent
    filling = False
    print("Simulating tank... press Ctrl+C to stop")
    while True:
        # Water is used slowly; when it gets low the "motor" fills it up quickly.
        if filling:
            level += random.uniform(1.5, 2.5)
            if level >= 95:
                filling = False
        else:
            level -= random.uniform(0.1, 0.6)
            if level <= 15:
                filling = True
        level = max(0, min(100, level))

        distance = SENSOR_GAP + (100 - level) / 100 * TANK_HEIGHT
        distance += random.uniform(-0.5, 0.5)       # sensor noise

        try:
            r = send(args.url, args.key, distance)
            print(f"distance {distance:6.1f} cm -> {r['level_percent']:5.1f}%  "
                  f"{r['litres']:6.1f} L  [{r['status']}]")
        except Exception as e:
            print("Could not reach backend:", e)
        time.sleep(args.interval)


if __name__ == "__main__":
    main()
