from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class AccountSetup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    token: str = Field(min_length=40, max_length=128)
    password: str = Field(min_length=12, max_length=128)


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(min_length=1, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class LoginResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    authenticated: bool
    role: Literal["hr", "candidate", "recruiter"]
    message: str
    access_token: str | None = None
    token_type: Literal["bearer"] | None = None
    expires_in: int | None = None
