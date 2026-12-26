from __future__ import annotations

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class TestCase(BaseModel):
    input: str
    output: str

class InterviewQuestion(BaseModel):
    id: str
    type: str = "mcq"
    question: str
    options: list[str] | None = None
    correctOptionIndex: int | None = None
    problem_title: str | None = None
    problem_description: str | None = None
    boilerplate: str | None = None
    test_cases: list[TestCase] | None = None
    solution_language: str | None = None
    schema_sql: str | None = None

class InterviewMeetingItem(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str
    candidateId: str
    candidateName: str
    jobRole: str
    candidateEmail: EmailStr
    title: str
    startAt: str
    endAt: str
    timezone: str = "UTC"
    interviewType: str = "hr"
    meetingStatus: str = "scheduled"
    sessionKey: str | None = None
    zoomAccess: str | None = None
    zoomJoinUrl: str | None = None
    zoomMeetingId: str | None = None
    googleEventId: str | None = None
    fullscreenWarnings: int = 0
    confidenceScore: float | None = None
    eyeContactScore: float | None = None
    finalScore: float | None = None


class InterviewListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[InterviewMeetingItem]


class ScheduleInterviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidateId: str = Field(..., min_length=1)
    durationMinutes: int = Field(30, ge=15, le=180)
    timezone: str = "UTC"
    workStartHour: int = Field(9, ge=0, le=23)
    workEndHour: int = Field(17, ge=1, le=23)
    interviewType: str = "hr"


class UpdateInterviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    startAt: str
    endAt: str
    timezone: str = "UTC"


class MeetingDeleteResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool = True
    message: str = "Meeting cancelled in the workspace."


class ShortlistedCandidateItem(BaseModel):
    candidateId: str
    candidateName: str
    candidateEmail: EmailStr
    jobRole: str
    averageScore: float


class ShortlistSummaryResponse(BaseModel):
    count: int
    threshold: int
    items: list[ShortlistedCandidateItem]


class ScheduleShortlistedRequest(BaseModel):
    threshold: int = Field(85, ge=0, le=100)
    durationMinutes: int = Field(30, ge=15, le=180)
    timezone: str = "UTC"
    workStartHour: int = Field(9, ge=0, le=23)
    workEndHour: int = Field(17, ge=1, le=23)
    breakMinutes: int = Field(30, ge=0, le=120)
    interviewType: str = "tr"


class ScheduleShortlistedResponse(BaseModel):
    scheduledCount: int
    failedCount: int
    meetings: list[InterviewMeetingItem]
    failed: list[str]


class MeetingWarningRequest(BaseModel):
    actor: str = "candidate"
    reason: str = "fullscreen-exit"


class MeetingWarningResponse(BaseModel):
    meetingId: str
    fullscreenWarnings: int


class MeetingAnalyticsRequest(BaseModel):
    confidenceScore: float | None = Field(default=None, ge=0, le=100)
    eyeContactScore: float | None = Field(default=None, ge=0, le=100)
    finalScore: float | None = Field(default=None, ge=0, le=100)
    source: str = "candidate"
