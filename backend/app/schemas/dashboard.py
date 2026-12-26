from pydantic import BaseModel, ConfigDict


class DashboardMetric(BaseModel):
    value: int
    change: int = 0


class DashboardActivity(BaseModel):
    id: str
    kind: str
    title: str
    detail: str
    occurredAt: str


class DashboardPipelineStage(BaseModel):
    label: str
    value: int


class DashboardJob(BaseModel):
    id: str
    title: str
    applicants: int
    status: str
    createdOn: str | None = None


class DashboardCandidate(BaseModel):
    id: str
    name: str
    role: str
    score: int


class DashboardInterview(BaseModel):
    id: str
    candidateName: str
    role: str
    startAt: str
    interviewType: str


class DashboardResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    metrics: dict[str, DashboardMetric]
    pipeline: list[DashboardPipelineStage]
    recentActivity: list[DashboardActivity]
    recentJobs: list[DashboardJob]
    topCandidates: list[DashboardCandidate]
    upcomingInterviews: list[DashboardInterview]