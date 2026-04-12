import asyncio
import structlog
from app.db.session import AsyncSessionLocal
from app.db.models.recruitment import CandidateModel
from sqlalchemy import select
from app.services.ai_orchestration import run_candidate_application_ai, CandidateApplicationPayload

logger = structlog.get_logger()

# Limit concurrent Gemini API calls to 5
MAX_CONCURRENT_JOBS = 5
_semaphore = asyncio.Semaphore(MAX_CONCURRENT_JOBS)
_queue: asyncio.Queue = asyncio.Queue()
_worker_tasks: list[asyncio.Task] = []

async def enqueue_job(task_name: str, candidate_id: str, ai_payload_dict: dict):
    """
    Enqueues a job. We expect task_name='process_candidate_application'
    """
    if task_name == "process_candidate_application":
        await _queue.put((candidate_id, ai_payload_dict))
        logger.info(f"Enqueued application for candidate {candidate_id}. Queue size: {_queue.qsize()}")

async def _process_candidate_application(candidate_id: str, ai_payload_dict: dict):
    logger.info(f"Starting background processing for candidate {candidate_id}")
    
    payload = CandidateApplicationPayload(**ai_payload_dict)
    
    try:
        # Use semaphore to limit concurrency
        async with _semaphore:
            logger.info(f"Calling Gemini API for candidate {candidate_id}")
            ai_result = await run_candidate_application_ai(payload)
            logger.info(f"AI evaluation completed successfully for candidate {candidate_id}")
        
        # Update the database
        async with AsyncSessionLocal() as session:
            candidate = await session.scalar(
                select(CandidateModel).where(CandidateModel.id == candidate_id)
            )
            if candidate:
                candidate.ats_score = ai_result.ats_score
                candidate.extracted_skills = ai_result.extracted_skills
                candidate.certifications = ai_result.certifications
                candidate.achievements = ai_result.achievements
                candidate.suitability = ai_result.suitability
                candidate.status = "pending" # Mark as finished processing
                
                # Update professional summary and experience if originally missing
                if ai_result.professional_summary and not candidate.professional_summary:
                    candidate.professional_summary = ai_result.professional_summary
                if ai_result.experience_summary and (candidate.experience == "Not specified" or not candidate.experience):
                    candidate.experience = ai_result.experience_summary
                
                if ai_result.linkedin_url and not candidate.linkedin_url:
                    candidate.linkedin_url = ai_result.linkedin_url
                if ai_result.github_url and not candidate.github_url:
                    candidate.github_url = ai_result.github_url
                if ai_result.portfolio_url and not candidate.portfolio_url:
                    candidate.portfolio_url = ai_result.portfolio_url
                
                resolved_projects = [p.model_dump() for p in ai_result.projects] if ai_result.projects else []
                if resolved_projects and not candidate.projects:
                    candidate.projects = resolved_projects

                await session.commit()
                logger.info(f"Updated candidate {candidate_id} in database.")
            else:
                logger.warning(f"Candidate {candidate_id} not found in DB.")
                
    except Exception as e:
        logger.error(f"Failed to process candidate {candidate_id}: {str(e)}")

async def _worker():
    """Background worker that continuously pulls from the queue."""
    logger.info("Background queue worker started.")
    while True:
        try:
            candidate_id, ai_payload_dict = await _queue.get()
            
            # Fire and forget processing so we can pull more items and let semaphore handle concurrency limits
            asyncio.create_task(_process_with_error_handling(candidate_id, ai_payload_dict))
            
        except asyncio.CancelledError:
            break
        except Exception as e:
            logger.error(f"Queue worker encountered error: {e}")

async def _process_with_error_handling(candidate_id, ai_payload_dict):
    try:
        await _process_candidate_application(candidate_id, ai_payload_dict)
    finally:
        _queue.task_done()

def start_workers():
    """Start the background worker tasks."""
    task = asyncio.create_task(_worker())
    _worker_tasks.append(task)

async def stop_workers():
    """Wait for queue to finish and stop worker tasks."""
    logger.info("Stopping queue workers...")
    try:
        await asyncio.wait_for(_queue.join(), timeout=5.0)
    except asyncio.TimeoutError:
        logger.warning("Timeout waiting for background tasks to finish.")
        
    for task in _worker_tasks:
        task.cancel()
    if _worker_tasks:
        await asyncio.gather(*_worker_tasks, return_exceptions=True)
    _worker_tasks.clear()
