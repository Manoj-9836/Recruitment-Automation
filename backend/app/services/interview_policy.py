"""Shared wall-clock policy for the admin planner, provider calls and mail."""
import json
from pathlib import Path

POLICY = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
ZONE = POLICY["zone"]
START_HOUR = POLICY["startHour"]
STEP = POLICY["stepMinutes"]
MINUTES = POLICY["sessionMinutes"]
SESSIONS = POLICY["sessions"]
START_COUNT = POLICY["startCount"]
CELLS = MINUTES // STEP
