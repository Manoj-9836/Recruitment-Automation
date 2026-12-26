"""Retained, mail-free integration run. Requires an offline local SQLite database."""
import argparse
import asyncio
from collections import Counter
from datetime import date
from hashlib import sha256
import json
import os
from pathlib import Path
import random
import socket
import sqlite3
import sys
from time import perf_counter
from unittest.mock import patch
from uuid import uuid4

import httpx
import uvicorn

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT)]


def resume(lines):
    """Build a one-page text PDF with a standard font and a real cross-reference table."""
    stream = b"BT /F1 12 Tf 54 750 Td 19 TL\n"
    for line in lines:
        stream += b"<" + line.encode("ascii").hex().encode() + b"> Tj T*\n"
    stream += b"ET\n"
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"endstream",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, content in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf.extend(b"%d 0 obj\n" % i + content + b"\nendobj\n")
    xref = len(pdf)
    pdf.extend(b"xref\n0 6\n0000000000 65535 f \n")
    for offset in offsets:
        pdf.extend(b"%010d 00000 n \n" % offset)
    pdf.extend(b"trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % xref)
    return bytes(pdf)


def candidates(email, run):
    rng = random.SystemRandom()
    first = "Arun Priya Neha Anil Kiran Aditi Nisha Rohan Meera Ravi Kavya Jay Dev Gita".split()
    last = "Rao Shah Jain Kumar Das Roy Sharma Singh Joshi Kapur Mehta".split()
    people = rng.sample([(a, b) for a in first for b in last], 50)
    for i, (a, b) in enumerate(people, 1):
        name = f"{a} {b} [Campus Test {i:02}]"
        location = rng.choice(["Hyderabad", "Pune", "Chennai", "Bengaluru", "Kochi", "Delhi"])
        skills = rng.sample(["Python", "SQL", "TypeScript", "C++", "Go", "Java", "React", "REST"], 4)
        education = rng.choice(["BTech Computer Science", "BSc Information Technology", "MCA"])
        company = rng.choice(["Example Labs", "Sample Software", "Demo Systems"])
        years = f"{rng.randrange(5)} years"
        phone = f"+120255501{i:02}"
        summary = f"Synthetic load test {run}. Simulated score. Skills include " + ", ".join(skills)
        fields = dict(fullName=name, email=email, phone=phone, location=location,
                      gender="undisclosed", dateOfBirth=date(rng.randrange(1995, 2004), rng.randrange(1, 13),
                                                          rng.randrange(1, 28)).isoformat(),
                      totalExperience=years, currentCompany=company,
                      education=json.dumps([education]), professionalSummary=summary)
        data = resume([name, email, phone, location, "Software Development Engineer", education,
                       company + " - " + years, "Skills: " + ", ".join(skills),
                       "Project: Built and tested a REST API for a campus library.",
                       f"Improved response time by {rng.randrange(10, 50)} percent.",
                       "Synthetic test application " + run])
        yield fields, data, uuid4().hex


def configure(args, folder):
    database = args.database.resolve(strict=True)
    with sqlite3.connect(database.as_uri() + "?mode=ro", uri=True) as conn:
        job = conn.execute("SELECT apply_slug, required_ats FROM jobs WHERE id=? AND is_active=1",
                           (args.job,)).fetchone()
        if not job or conn.execute("SELECT version_num FROM alembic_version").fetchone()[0] != "024_scaling":
            raise SystemExit("Use an active job and a migrated offline development database")
    os.environ.update(APP_ENV="test", DATABASE_URL="sqlite+aiosqlite:///" + database.as_posix(),
                      CAMPUS_NETWORKS="127.0.0.1/32", EMBEDDED_WORKERS="false", DISTRIBUTED="false",
                      REPORTING_DATABASE_URL="", DIRECT_RESUME_UPLOADS="false",
                      SUPABASE_URL="", SUPABASE_SERVICE_ROLE_KEY="", LOCAL_UPLOAD_DIR=str(args.uploads.resolve()),
                      BACKEND_BASE_URL="http://localhost:8000", SMTP_SENDER_EMAIL="", SMTP_SENDER_PASSWORD="",
                      OPENROUTER_API_KEY="", SSLKEYLOGFILE="")
    folder.mkdir(parents=True, exist_ok=False)
    return job

async def run_test(args, run_id, folder, job):
    from app.main import create_app
    from app.core import queue
    from app.db.session import AsyncSessionLocal, engine
    from app.services.maintenance import percentiles, submission_metrics
    from app.services.storage.supabase_storage import read_application_resume
    from ai.models.recruitment import CandidateEvaluationResult

    slug, cutoff = job
    route = f"/api/v1/jobs/public/{slug}/apply"
    forms = list(candidates(args.email, run_id))
    server_app = create_app()
    arrivals = 0
    gate = asyncio.Event()
    peers = set()

    async def simultaneous(scope, receive, send):
        nonlocal arrivals
        if scope["type"] == "http" and scope["path"] == route:
            peers.add(scope["client"][0])
            arrivals += 1
            if arrivals == len(forms):
                gate.set()
            await asyncio.wait_for(gate.wait(), 30)
        await server_app(scope, receive, send)

    server = uvicorn.Server(uvicorn.Config(simultaneous, host="127.0.0.1", port=0, log_level="error",
                                            access_log=False, proxy_headers=False, lifespan="on"))
    results = []
    verified = set()

    async def score(payload):
        # The queue still runs actual storage reads, hash checks and PDF extraction.
        assert payload.email == args.email and args.email in payload.resume_text
        assert payload.candidate_name in payload.resume_text and run_id in payload.resume_text
        verified.add(payload.candidate_name)
        return CandidateEvaluationResult(ats_score=cutoff, suitability=cutoff)

    async def submit(client, fields, data, key):
        started = perf_counter()
        response = await client.post(route, data=fields, files={"resume": ("resume.pdf", data, "application/pdf")},
                                     headers={"Idempotency-Key": key, "Prefer": "respond-async"})
        result = dict(status=response.status_code, ms=round((perf_counter() - started) * 1000, 2),
                      candidate=response.json().get("candidateId"), digest=sha256(data).hexdigest())
        results.append(result)
        return result

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            while not server.started:
                if task.done():
                    await task
                    raise RuntimeError("Could not start the application")
                await asyncio.sleep(0.05)
            async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", timeout=60, trust_env=False,
                                         limits=httpx.Limits(max_connections=50)) as client:
                start = perf_counter()
                await asyncio.gather(*(submit(client, *form) for form in forms))
                elapsed = round(perf_counter() - start, 3)
            ids = {r["candidate"] for r in results}
            assert arrivals == 50 and peers == {"127.0.0.1"}
            assert len(ids) == 50 and None not in ids and all(r["status"] == 200 for r in results)
            with sqlite3.connect(args.database) as db:
                queued = db.execute("SELECT count(*) FROM work_items WHERE kind='application' AND key IN (" +
                                    ",".join(["?"] * len(ids)) + ")", ["application:" + k for k in ids]).fetchone()[0]
                assert queued == 50
            slots = asyncio.Semaphore(5)

            async def process(cid):
                async with slots:
                    item = await queue.claim(AsyncSessionLocal, key="application:" + cid)
                    assert item and item.kind == "application"
                    await queue.dispatch(item)

            with patch.object(queue, "run_candidate_application_ai", new=score):
                await asyncio.gather(*(process(key) for key in ids))
            assert len(verified) == 50
        finally:
            server.should_exit = True
            await task
            (folder / "requests.json").write_text(json.dumps(results, indent=2))
    await engine.dispose()
    with sqlite3.connect(args.database) as db:
        for result in results:
            cid = result["candidate"]
            job_id, email, status, url = db.execute(
                "SELECT job_id,email,status,resume_file_url FROM candidates WHERE id=?", (cid,)).fetchone()
            assert job_id == args.job and email == args.email and status == "pending"
            assert sha256(read_application_resume(job_id, cid, url)[1]).hexdigest() == result["digest"]
            assert not db.execute("SELECT 1 FROM work_items WHERE key=?", ("application:" + cid,)).fetchone()
            assert not db.execute("SELECT 1 FROM application_decision_notices WHERE candidate_id=?", (cid,)).fetchone()
    report = dict(run=run_id, job=args.job, submitted=len(ids), accepted=dict(Counter(r["status"] for r in results)),
                  sharedIP=len(peers), seconds=elapsed, clientMs=percentiles([r["ms"] for r in results]),
                  queued=queued, parsed=len(verified), stored=len(ids), scoring="local synthetic fixture",
                  smtp="disabled", metrics=submission_metrics())
    (folder / "report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps(report))

def offline(event, args):
    if event.startswith("smtplib."):
        raise RuntimeError("Mail disabled during campus test")
    if event == "socket.connect" and isinstance(args[1], tuple) and args[1][0] != "127.0.0.1":
        raise RuntimeError("External connections disabled during campus test")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, type=Path)
    parser.add_argument("--uploads", required=True, type=Path)
    parser.add_argument("--job", required=True)
    parser.add_argument("--email", required=True)
    args = parser.parse_args()
    run_id = uuid4().hex[:12]
    folder = ROOT / ".tmp" / ("campus-" + run_id)
    sys.addaudithook(offline)
    job = configure(args, folder)
    print("Retained test report directory", folder, flush=True)
    asyncio.run(run_test(args, run_id, folder, job))
