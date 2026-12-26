from fastapi import APIRouter

from app.api.v1.auth.router import router as auth_router
from app.api.v1.candidates.auth import router as candidate_auth_router
from app.api.v1.candidates.router import router as candidates_router
from app.api.v1.candidates.decisions import router as recruiter_decisions_router
from app.api.v1.coding.router import router as coding_router
from app.api.v1.dashboard.router import router as dashboard_router
from app.api.v1.integrations.router import router as integrations_router
from app.api.v1.interviews.router import router as interviews_router
from app.api.v1.jobs.router import router as jobs_router
from app.api.v1.projects.router import router as projects_router
from app.api.v1.reports.router import router as reports_router
from app.api.v1.screening import router as screening_router
from app.api.v1.users.router import router as users_router

api_v1_router = APIRouter()

from app.api.v1.recruiter_access import router as recruiter_access_router

api_v1_router.include_router(recruiter_access_router)
api_v1_router.include_router(auth_router)
api_v1_router.include_router(candidate_auth_router)
api_v1_router.include_router(users_router)
api_v1_router.include_router(projects_router)
api_v1_router.include_router(jobs_router)
api_v1_router.include_router(candidates_router)
api_v1_router.include_router(recruiter_decisions_router)
api_v1_router.include_router(interviews_router)
api_v1_router.include_router(coding_router)
api_v1_router.include_router(dashboard_router)
api_v1_router.include_router(integrations_router)
api_v1_router.include_router(reports_router)
api_v1_router.include_router(screening_router)
