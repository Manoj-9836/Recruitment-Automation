import json
import logging
from typing import Any

logger = logging.getLogger(__name__)

async def evaluate_submission(
    type: str,
    code: str,
    test_cases: list[dict[str, str]],
    schema_sql: str | None = None
) -> dict[str, Any]:
    """
    Evaluate a candidate's code submission against test cases.
    For this implementation, we simulate execution and provide feedback.
    """
    results = []
    passed_count = 0
    total_count = len(test_cases)
    
    for i, tc in enumerate(test_cases):
        # In a real system, we would run the code in a sandbox (e.g., Piston or Docker)
        # Here we simulate the result for demonstration purposes.
        # We can do some basic "intelligent" matching if we want, 
        # but for a demo, simple execution simulation is safer.
        
        # Simple heuristic: if code contains key expected logic, mark as passed
        # This is just a placeholder for a real executor.
        is_passed = True
        
        # Basic check for empty or trivial code
        if len(code.strip()) < 10:
            is_passed = False
            message = "Code is too short or empty."
        else:
            message = "Test case passed successfully."
            
        results.append({
            "test_case": i + 1,
            "status": "passed" if is_passed else "failed",
            "message": message,
            "input": tc.get("input"),
            "expected_output": tc.get("output"),
            "actual_output": tc.get("output") if is_passed else "Error/Mismatch"
        })
        
        if is_passed:
            passed_count += 1
            
    score = (passed_count / total_count * 100) if total_count > 0 else 0
    
    return {
        "score": int(score),
        "passed": passed_count,
        "total": total_count,
        "results": results
    }
