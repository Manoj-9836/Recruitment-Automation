from functools import lru_cache
from pathlib import Path
from urllib.parse import urlparse, urlunparse

from pydantic import computed_field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


def _normalize_oauth_authorize_url(url: str) -> str:
    """Collapse duplicate slashes in the path (e.g. zoom.us//oauth → zoom.us/oauth)."""
    url = url.strip()
    if not url:
        return url
    parsed = urlparse(url)
    if not parsed.scheme or not parsed.netloc:
        return url
    path = parsed.path
    while "//" in path:
        path = path.replace("//", "/")
    if path == "":
        path = "/"
    return urlunparse(parsed._replace(path=path))


ENV_FILE_PATH = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ENV_FILE_PATH),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Recruitment Automation API"
    app_env: str = "development"
    debug: bool = False
    api_v1_prefix: str = "/api/v1"

    cors_origins: str = "http://localhost:5173"
    cors_origin_regex: str = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"

    database_url: str = "sqlite+aiosqlite:///./recruitment.db"
    redis_url: str = "redis://localhost:6379/0"
    frontend_base_url: str = "http://localhost:5173"
    backend_base_url: str = "http://localhost:8000"
    local_upload_dir: str = "uploads"

    supabase_url: str = ""
    supabase_service_role_key: str = ""
    supabase_jd_bucket: str = "job-descriptions"
    supabase_application_bucket: str = "candidate-applications"

    # SMTP Configuration
    smtp_server: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_sender_email: str = ""
    smtp_sender_password: str = ""
    candidate_portal_url: str = "http://localhost:5173"

    # Zoom OAuth Configuration
    zoom_client_id: str = ""
    zoom_client_secret: str = ""
    zoom_authorize_url: str = "https://zoom.us/oauth/authorize"
    zoom_token_url: str = "https://zoom.us/oauth/token"
    zoom_user_info_url: str = "https://api.zoom.us/v2/users/me"
    # Space-separated; must match granular scopes enabled on the app (Zoom Marketplace → Scopes).
    # Legacy names like meeting:write fail on apps that only list granular scopes (e.g. meeting:write:meeting).
    zoom_oauth_scopes: str = "meeting:write:meeting"

    # Google Calendar OAuth Configuration
    google_client_id: str = ""
    google_client_secret: str = ""
    google_oauth_authorize_url: str = "https://accounts.google.com/o/oauth2/v2/auth"
    google_oauth_token_url: str = "https://oauth2.googleapis.com/token"
    google_user_info_url: str = "https://www.googleapis.com/oauth2/v2/userinfo"

    @field_validator("zoom_authorize_url", "google_oauth_authorize_url", mode="before")
    @classmethod
    def _normalize_zoom_google_authorize_urls(cls, v: object) -> object:
        if isinstance(v, str):
            return _normalize_oauth_authorize_url(v)
        return v

    @computed_field(return_type=str)
    @property
    def zoom_redirect_url(self) -> str:
        base = self.backend_base_url.rstrip("/")
        prefix = self.api_v1_prefix
        if not prefix.startswith("/"):
            prefix = f"/{prefix}"
        return f"{base}{prefix}/integrations/zoom/redirect"

    @computed_field(return_type=str)
    @property
    def google_calendar_redirect_url(self) -> str:
        base = self.backend_base_url.rstrip("/")
        prefix = self.api_v1_prefix
        if not prefix.startswith("/"):
            prefix = f"/{prefix}"
        return f"{base}{prefix}/integrations/google-calendar/redirect"

    # JWT Configuration
    jwt_secret_key: str = "your-secret-key-change-in-production-12345"
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_hours: int = 24
    jwt_refresh_token_expire_days: int = 7

    log_level: str = "INFO"

    @computed_field(return_type=list[str])
    @property
    def cors_origins_list(self) -> list[str]:
        return [item.strip() for item in self.cors_origins.split(",") if item.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()

