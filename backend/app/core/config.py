import os
from functools import lru_cache
import secrets
from pydantic import Field, model_validator
from pathlib import Path
from urllib.parse import urlparse, urlunparse

from pydantic import ValidationInfo, computed_field, field_validator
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
        hide_input_in_errors=True,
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
    zoom_public_client_id: str = ""
    # Optional override. By default Zoom returns directly to the API.
    zoom_redirect_uri: str = ""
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

    @field_validator("zoom_redirect_uri")
    @classmethod
    def _zoom_callback(cls, value: str, info: ValidationInfo) -> str:
        value = value.strip()
        if not value:
            return ""
        parsed = urlparse(value)
        local_http = (info.data["app_env"].lower() in {"dev", "development"}
                      and parsed.scheme == "http" and parsed.hostname in {"localhost", "127.0.0.1", "::1"})
        if ((parsed.scheme != "https" and not local_http) or not parsed.hostname or parsed.username is not None
                or parsed.password is not None or parsed.query or parsed.fragment
                or parsed.params or "\\" in value or any(c.isspace() for c in value)):
            raise ValueError("Use HTTPS or a development loopback URL for ZOOM_REDIRECT_URI. "
                             "Omit credentials, query and fragment.")
        return value

    def _integration_callback(self, service: str) -> str:
        base = self.backend_base_url.rstrip("/")
        prefix = self.api_v1_prefix.strip("/")
        path = f"/{prefix}" if prefix else ""
        return f"{base}{path}/integrations/{service}/redirect"

    @computed_field(return_type=str)
    @property
    def zoom_redirect_url(self) -> str:
        url = self.zoom_redirect_uri or self._integration_callback("zoom")
        parsed = urlparse(url)
        if parsed.scheme == "http" and parsed.hostname == "localhost":
            port = f":{parsed.port}" if parsed.port is not None else ""
            return urlunparse(parsed._replace(netloc="127.0.0.1" + port))
        return url

    @property
    def zoom_uses_pkce(self) -> bool:
        return self.zoom_redirect_url.startswith("http://")

    @property
    def zoom_setup_error(self) -> str | None:
        if self.zoom_uses_pkce:
            if (self.app_env.lower() not in {"dev", "development"}
                    or urlparse(self.zoom_redirect_url).hostname not in {"127.0.0.1", "::1"}):
                return "Use an HTTPS Zoom redirect outside local development."
            if not self.zoom_public_client_id.strip() or self.zoom_public_client_id.strip() == self.zoom_client_id:
                return ("Enable Use Public Client OAuth in Zoom and set ZOOM_PUBLIC_CLIENT_ID "
                        "to the separate Public Client ID in backend/.env.")
        elif not self.zoom_client_id:
            return "Set ZOOM_CLIENT_ID for Zoom HTTPS authorization."
        # The existing encryption key for saved grants depends on this value.
        if not self.zoom_client_secret:
            return "Set ZOOM_CLIENT_SECRET for server-side token encryption."
        return None

    @computed_field(return_type=str)
    @property
    def google_calendar_redirect_url(self) -> str:
        return self._integration_callback("google-calendar")

    # JWT Configuration
    jwt_secret_key: str = Field(default_factory=lambda: secrets.token_urlsafe(48))
    grant_key: str = ""
    previous_grant_key: str = ""
    max_request_bytes: int = 32 * 1024 * 1024
    max_pending_jobs: int = 1000
    db_pool_size: int = Field(8, ge=2)
    db_overflow: int = Field(4, ge=0)
    db_wait_seconds: float = Field(10, gt=0)
    campus_networks: str = ""
    campus_apply_rpm: int = Field(120, ge=10, le=5000)
    direct_resume_uploads: bool = False
    resume_parallelism: int = Field(4, ge=1, le=32)

    @field_validator("campus_networks")
    @classmethod
    def validate_campuses(cls, value):
        from ipaddress import ip_network
        networks = [ip_network(n.strip()) for n in value.split(",") if n.strip()]
        if any(n.prefixlen == 0 for n in networks):
            raise ValueError("Specify campus egress networks, not the entire Internet")
        return ",".join(map(str, networks))
    reporting_database_url: str = ""
    embedded_workers: bool = True
    worker_concurrency: int = Field(5, ge=1, le=64)
    worker_kinds: str = "application,screen,mail,decision,publish,booking"
    distributed: bool = False
    provider_rpm: int = Field(120, ge=1)
    provider_token_budget: int = Field(2000000, ge=1)
    coordination_prefix: str = Field("hireflow", pattern=r"^[a-zA-Z0-9_-]{1,48}$")
    sandbox_url: str = ""
    sandbox_secret: str = ""
    turn_urls: str = ""
    turn_secret: str = ""
    retention_days: int = Field(30, ge=1)
    trusted_hosts: str = ""
    jwt_audience: str = "hireflow-api"
    jwt_issuer: str = "hireflow"

    @property
    def production(self) -> bool:
        return self.app_env.lower() not in {"development", "dev", "test", "testing"}

    @model_validator(mode="after")
    def production_contract(self):
        if self.direct_resume_uploads and not (
            self.supabase_url.startswith("https://") and self.supabase_service_role_key
        ):
            raise ValueError("Direct uploads require private Supabase storage over HTTPS")
        if self.jwt_algorithm != "HS256":
            raise ValueError("Use HS256 for HireFlow session tokens")
        if self.max_request_bytes <= 0 or self.max_pending_jobs <= 0:
            raise ValueError("Positive request and queue limits required")
        if not self.jwt_secret_key.strip() or self.jwt_secret_key.startswith("your-super-secret"):
            if self.production:
                raise ValueError("Set a random JWT_SECRET_KEY")
            self.jwt_secret_key = secrets.token_urlsafe(48)
        if self.supabase_application_bucket == self.supabase_jd_bucket:
            raise ValueError("Public job files and private applications require distinct buckets")
        if self.distributed and (
            not self.supabase_url.startswith("https://") or not self.supabase_service_role_key
            or not self.database_url.startswith("postgresql+asyncpg://")
            or not {"redis_url", "jwt_secret_key", "grant_key"} <= self.model_fields_set
            or not self.redis_url or min(len(self.jwt_secret_key), len(self.grant_key)) < 32
            or self.jwt_secret_key == self.grant_key
        ):
            raise ValueError("Distributed mode requires PostgreSQL, shared storage, Redis and stable independent keys")
        if self.sandbox_url and (len(self.sandbox_secret) < 32 or not self.sandbox_url.startswith("https://")):
            raise ValueError("Configure an HTTPS sandbox and strong shared secret")
        if self.turn_urls and len(self.turn_secret) < 32:
            raise ValueError("Set a strong TURN signing secret")
        if not self.production:
            return self
        if self.debug or not self.trusted_hosts or "*" in self.trusted_hosts:
            raise ValueError("Disable debug and set explicit TRUSTED_HOSTS")
        if not {"jwt_secret_key", "database_url", "cors_origins"} <= self.model_fields_set:
            raise ValueError("Set JWT_SECRET_KEY, DATABASE_URL and CORS_ORIGINS")
        for key in (self.jwt_secret_key, self.grant_key):
            if len(key) < 32 or len(set(key)) < 12 or key.lower().startswith(("your-", "change", "example")):
                raise ValueError("Independent random JWT_SECRET_KEY and GRANT_KEY required")
        if self.jwt_secret_key == self.grant_key or not self.database_url.startswith("postgresql+asyncpg://"):
            raise ValueError("Use independent keys and a PostgreSQL database in production")
        if not self.cors_origins_list:
            raise ValueError("Explicit CORS origins required")
        for url in (*self.cors_origins_list, self.frontend_base_url, self.backend_base_url, self.candidate_portal_url):
            parsed = urlparse(url)
            if parsed.scheme != "https" or not parsed.hostname or parsed.hostname in {"localhost","127.0.0.1"} or "*" in url or parsed.username:
                raise ValueError("Use explicit HTTPS production URLs")
        if bool(self.supabase_url) != bool(self.supabase_service_role_key) or (self.supabase_url and not self.supabase_url.startswith("https://")):
            raise ValueError("Configure HTTPS Supabase and its key together")
        if not (self.smtp_sender_email and self.smtp_sender_password):
            raise ValueError("Configure the server mail profile")
        if self.zoom_setup_error or not (self.google_client_id and self.google_client_secret):
            raise ValueError("Set the production Google and Zoom OAuth credentials")
        return self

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
    if os.getenv('APP_ENV', '').lower() in {'test', 'testing'}:
        return Settings(_env_file=None)
    return Settings()
