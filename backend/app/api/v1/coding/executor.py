import asyncio
from contextlib import asynccontextmanager
import json
import logging
import os
import subprocess
import sys
import uuid
from pathlib import Path

from fastapi import HTTPException

WORKER = Path(__file__).with_name("worker.py")
_slots = asyncio.Semaphore(4)
_compiled_slots = asyncio.Semaphore(2)
_compiled_image = os.getenv("CODE_SANDBOX_IMAGE", "recruitment-code-runner:latest")
logger = logging.getLogger(__name__)


def _run_case(language, code, stdin):
    payload = json.dumps({"language": language, "code": code, "input": stdin})
    try:
        proc = subprocess.run([sys.executable, "-I", str(WORKER)], input=payload.encode(),
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=8)
    except subprocess.TimeoutExpired:
        return {"error": "Time limit exceeded"}
    if proc.returncode:
        raise HTTPException(503, "The code runner is temporarily unavailable. Please retry.")
    data = json.loads(proc.stdout)
    if data.get("unavailable"):
        raise HTTPException(503, "The language runtime is unavailable. Please retry.")
    return data


def _run_compiled_cases(language, code, test_cases):
    container_name = f"recruitment-code-{uuid.uuid4().hex}"
    command = [
        "docker", "run", "--rm", "--interactive", "--pull=never",
        "--name", container_name,
        "--network=none", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--memory=384m", "--memory-swap=384m", "--cpus=0.5",
        "--pids-limit=32",
        "--ulimit", "nofile=128:128",
        "--ulimit", "fsize=1048576:1048576",
        "--ulimit", "core=0",
        "--tmpfs", "/tmp:rw,exec,nosuid,nodev,size=96m,mode=1777",
        "--user", "10001:10001",
        _compiled_image,
    ]
    tests = [{"input": case["input"]} for case in test_cases]
    runtime_timeout = 5 if language == "java" else 3
    compile_timeout = {"c": 10, "cpp": 15, "java": 18}[language]
    timeout = compile_timeout + len(tests) * runtime_timeout + 5
    payload = json.dumps({"language": language, "code": code, "tests": tests})
    try:
        proc = subprocess.run(
            command, input=payload.encode(), stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise HTTPException(
            503, "The compiled-code sandbox is unavailable because Docker is not installed."
        ) from exc
    except subprocess.TimeoutExpired:
        try:
            subprocess.run(
                ["docker", "rm", "--force", container_name],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                timeout=3, check=False,
            )
        except (OSError, subprocess.TimeoutExpired):
            logger.exception("Could not stop timed-out compiled-code container %s", container_name)
        return {"error": "Time limit exceeded"}

    if proc.returncode == 137:
        return [{"error": "Execution exceeded the sandbox resource limit."} for _ in tests]
    if proc.returncode:
        logger.error(
            "Compiled-code sandbox exited %d: %s",
            proc.returncode,
            proc.stderr.decode(errors="replace")[:500],
        )
        raise HTTPException(503, "The compiled-code sandbox is unavailable. Please retry.")
    try:
        result = json.loads(proc.stdout)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        logger.error("Compiled-code sandbox returned invalid output.")
        raise HTTPException(503, "The compiled-code sandbox returned an invalid response.") from exc
    if not isinstance(result, dict):
        raise HTTPException(503, "The compiled-code sandbox returned an invalid response.")
    if "error" in result:
        return [{"error": result["error"]} for _ in tests]
    results = result.get("results")
    if not isinstance(results, list) or len(results) != len(tests) or not all(
        isinstance(case_result, dict) for case_result in results
    ):
        raise HTTPException(503, "The compiled-code sandbox returned an invalid response.")
    return results


@asynccontextmanager
async def admission(slots):
    try:
        await asyncio.wait_for(slots.acquire(), timeout=3)
    except TimeoutError as exc:
        raise HTTPException(503, "All runners are busy. Retry shortly.", headers={"Retry-After": "3"}) from exc
    try:
        yield
    finally:
        slots.release()


async def evaluate_submission(type, code, test_cases, schema_sql=None, language=None):
    from app.core.config import get_settings
    settings = get_settings()
    if not settings.sandbox_url:
        return await evaluate_local(type, code, test_cases, schema_sql, language)
    import httpx
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(105, connect=3), trust_env=False) as client:
            response = await client.post(settings.sandbox_url.rstrip("/") + "/evaluate",
                headers={"Authorization": "Bearer " + settings.sandbox_secret},
                json=dict(type=type, language=language, code=code, test_cases=test_cases, schema_sql=schema_sql))
            response.raise_for_status()
            data = response.json()
            if not 0 <= data["passed"] <= len(test_cases) or data["total"] != len(test_cases):
                raise ValueError()
            return data
    except (httpx.HTTPError, KeyError, ValueError, TypeError) as error:
        raise HTTPException(503, "The isolated runner is unavailable.") from error


async def evaluate_local(type, code, test_cases, schema_sql=None, language=None):
    language = language or {"sql": "sql", "frontend": "javascript"}.get(type, "python")
    if language not in {"c", "cpp", "java", "python", "javascript", "sql"}:
        raise HTTPException(422, "Choose a supported execution language.")
    compiled_language = language in {"c", "cpp", "java"}
    if compiled_language:
        async with admission(_compiled_slots):
            runs = await asyncio.to_thread(_run_compiled_cases, language, code, test_cases)
    else:
        runs = []
        async with admission(_slots):
            for case in test_cases:
                stdin = case["input"]
                if language == "sql":
                    stdin = (schema_sql or "") + "\n" + stdin
                runs.append(await asyncio.to_thread(_run_case, language, code, stdin))

    results = []
    for index, (case, run) in enumerate(zip(test_cases, runs), 1):
        actual = run.get("output", "").replace("\r\n", "\n").rstrip("\n")
        expected = case.get("output")
        matches = expected is None or actual == expected.replace("\r\n", "\n").rstrip("\n")
        passed = "error" not in run and matches
        results.append({"test_case": index, "status": "passed" if passed else "failed",
                        "message": run.get("error") or ("Completed" if passed else "Wrong answer"),
                        "input": case["input"], "expected_output": expected, "actual_output": actual})
    passed_count = sum(row["status"] == "passed" for row in results)
    return {"results": results, "total": len(results), "passed": passed_count,
            "score": round(100 * passed_count / len(results)) if results else 0}
