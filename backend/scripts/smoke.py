"""Run only on a disposable migrated database. Startup activates workers."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi.testclient import TestClient
from app.core.config import get_settings
from app.main import create_app

if get_settings().app_env != "test":
    raise SystemExit("Use APP_ENV=test and an empty disposable database")
with TestClient(create_app()) as client:
    assert client.get("/health").status_code == 200
    assert client.get("/ready").status_code == 200
    assert client.get("/api/v1/candidates").status_code == 401
