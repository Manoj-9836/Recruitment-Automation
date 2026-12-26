from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator


CandidateStatus = Literal[
    "processing",
    "pending",
    "analysis_failed",
    "selected",
    "interview_completed",
    "rejected",
]
CandidateGender = Literal["male", "female", "other", "undisclosed"]
PipelineStage = Literal["Applied", "Screen", "Interview", "Onsite", "Offer", "Hired", "Archived"]
AssessmentType = Literal["aptitude", "verbal", "coding"]


class CandidateStageUpdate(BaseModel):
    stage: PipelineStage


    expectedRevision: int | None = Field(default=None, ge=1)


class CandidateStageResult(BaseModel):
    stage: PipelineStage
    revision: int | None = None
    hireEmail: Literal["sent", "failed", "invalid_address"] | None = None


AuthorizationStatus = Literal[
    "pending",
    "authorized",
    "credentials_sent",
    "portal_accessed",
]


class ResumeProject(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    techStack: list[str]
    impact: str
    link: str | None = None


class Candidate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    candidateName: str
    jobRole: str
    atsScore: int
    badges: list[str] = Field(default_factory=list)
    extractedSkills: list[str]
    certifications: list[str]
    achievements: list[str]
    experience: str
    suitability: int
    status: CandidateStatus
    jobId: str | None = None
    pipelineStage: PipelineStage | None = None
    appliedAt: str | None = None
    stageEnteredAt: str | None = None
    gender: CandidateGender | None = None
    authorizationStatus: AuthorizationStatus = "pending"
    email: EmailStr
    phone: str | None = None
    location: str | None = None
    education: list[str] | None = None
    languages: list[str] | None = None
    professionalSummary: str | None = None
    projects: list[ResumeProject] | None = None
    zoomLink: str | None = None
    linkedinUrl: str | None = None
    githubUrl: str | None = None
    portfolioUrl: str | None = None
    currentCompany: str | None = None
    profilePhotoUrl: str | None = None
    resumeFileUrl: str | None = None
    results: dict | None = None  # Stores interview results/report card


class CandidateResponse(Candidate):
    revision: int = 1
    email: str


class CandidateListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[CandidateResponse]
    nextCursor: str | None = None


class CandidateBulkUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[Candidate]


class CandidateAuthorizationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidateId: str


class CandidateAuthorizationResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    success: bool
    message: str
    candidateId: str
    email: str | None = None
    password: str | None = None


class RecruiterAssignment(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, from_attributes=True)
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    type: Literal["HR", "TR"]

    @field_validator("name")
    @classmethod
    def validate_name(cls, value):
        if not any(c.isalpha() for c in value) or any(ord(c) < 32 for c in value):
            raise ValueError("Enter the recruiter's name.")
        return value

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value):
        return str(value).lower()


class JobPosting(BaseModel):
    assignments: list[RecruiterAssignment] = Field(default_factory=list)

    @field_validator("assignments")
    @classmethod
    def distinct_assignments(cls, rows):
        if len({(r.email, r.type) for r in rows}) != len(rows):
            raise ValueError("Duplicate email and interview type.")
        return rows

    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    department: str | None = None
    location: str | None = None
    workType: str | None = None
    experienceMin: int | None = None
    experienceMax: int | None = None
    salaryCurrency: str | None = None
    salaryMin: int | None = None
    salaryMax: int | None = None
    applicationDeadline: str | None = None
    requiredAts: int
    jdFileName: str
    jdFileUrl: str | None = None
    applySlug: str = ""
    applyLink: str = ""
    isActive: bool = True
    interviewRounds: list[dict] = []
    assessmentPlan: list[AssessmentType] = Field(
        default_factory=lambda: ["aptitude", "verbal", "coding"],
        min_length=1,
        max_length=3,
    )

    @field_validator("assessmentPlan")
    @classmethod
    def distinct_assessments(cls, rows):
        if len(set(rows)) != len(rows):
            raise ValueError("Assessment types must not be repeated.")
        return rows


class JobPostingListResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[JobPosting]
    nextCursor: str | None = None


class JobPostingBulkUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[JobPosting]


class JobPostingPublicResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    title: str
    location: str | None = None
    workType: str | None = None
    jdFileName: str
    jdFileUrl: str | None = None
    applySlug: str
