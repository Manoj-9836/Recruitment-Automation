import asyncio
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.dependencies import AuthenticatedPrincipal, get_current_principal
from app.api.router import api_router
from app.db.base import Base
from app.db.session import get_db_session

TEAM = [
    {"name":"Riya Shah", "email":"riya@example.com", "type":"HR"},
    {"name":"Sam Lee", "email":"sam@example.com", "type":"TR"},
]


class AssignmentTests(unittest.TestCase):
    def setUp(self):
        import json
        self.encode = json.dumps
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        engine = create_async_engine("sqlite+aiosqlite:///" + (Path(folder.name)/"test.db").as_posix())
        self.addCleanup(lambda: asyncio.run(engine.dispose()))
        sessions = async_sessionmaker(engine, expire_on_commit=False)
        self.sessions = sessions
        async def setup():
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
        asyncio.run(setup())
        async def db():
            async with sessions() as session:
                yield session
                await session.commit()
        self.app = FastAPI()
        self.app.include_router(api_router)
        self.app.dependency_overrides[get_db_session] = db
        self.app.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal("hr","admin@example.com","1")
        self.client = TestClient(self.app, base_url="https://testserver")
        self.addCleanup(self.client.close)
        upload = patch("app.api.v1.jobs.router._try_upload_bytes", return_value=None)
        upload.start()
        self.addCleanup(upload.stop)
        self.extract_text = patch(
            "app.api.v1.jobs.router.extract_text_from_uploaded_document",
            return_value="Backend engineer role requiring Python, APIs, and database experience.",
        )
        self.extract_text_mock = self.extract_text.start()
        self.addCleanup(self.extract_text.stop)
        coding_generation = patch(
            "app.api.v1.jobs.router.generate_screening_questions",
            new=AsyncMock(
                return_value=[
                    {
                        "id": f"coding-{index:02}",
                        "title": f"Problem {index}",
                        "prompt": f"Solve problem {index} using code.",
                        "starter_code": "",
                        "test_cases": [
                            {"input": "1", "output": "1"},
                            {"input": "2", "output": "2"},
                        ],
                        "rubric": "Correctness and edge cases.",
                    }
                    for index in range(1, 4)
                ]
            ),
        )
        coding_generation.start()
        self.addCleanup(coding_generation.stop)
        mail = patch("app.services.recruiter_notifications.send_message")
        self.mail = mail.start()
        self.addCleanup(mail.stop)
        self.url = "/api/v1/jobs"

    def create(self, team=TEAM):
        return self.client.post(self.url, data={"title":"Engineer","requiredAts":80,"assignments":self.encode(team)},
                                files={"jdFile":("brief.pdf",b"%PDF-1.4","application/pdf")})

    def test_job_creation_rejects_unreadable_job_description(self):
        self.extract_text_mock.return_value = ""

        response = self.create()

        self.assertEqual(response.status_code, 422)
        self.assertIn("text-based PDF", response.json()["detail"])

    def test_application_persists_education_and_queues_the_job_description(self):
        from app.db.models.recruitment import CandidateModel

        job = self.create().json()
        education = ["BSc - North, South University (2022)", "Diploma (2020)"]
        with patch("app.core.queue.enqueue_job", new=AsyncMock()) as enqueue:
            response = self.client.post(
                f"{self.url}/public/{job['applySlug']}/apply",
                data={
                    "fullName": "Test Candidate",
                    "email": "candidate@example.com",
                    "education": self.encode(education),
                },
                files={"resume": ("resume.pdf", b"%PDF-1.4", "application/pdf")},
            )

        self.assertEqual(response.status_code, 200, response.text)
        candidate_id = response.json()["candidateId"]
        async def load_candidate():
            async with self.sessions() as session:
                return await session.get(CandidateModel, candidate_id)

        candidate = asyncio.run(load_candidate())
        payload = enqueue.call_args.args[2]
        self.assertEqual(candidate.education, education)
        self.assertEqual(payload["jd_text"], "Backend engineer role requiring Python, APIs, and database experience.")

    def edit(self, key, team, is_active=None):
        data={"title":"Engineer","requiredAts":80,"assignments":self.encode(team)}
        if is_active is not None:
            data["isActive"] = str(is_active).lower()
        return self.client.put(self.url+"/"+key, data=data)

    def seed(self, *records):
        async def run():
            async with self.sessions() as db:
                db.add_all(records)
                await db.commit()
        asyncio.run(run())

    def login(self, email, password):
        response = self.client.post("/api/v1/auth/login", json={"username":email, "password":password}).json()
        self.assertTrue(response["authenticated"])
        return {"Authorization":"Bearer "+response["access_token"]}

    def test_invite_scope_feedback_and_revocation(self):
        from app.db.models.recruitment import (
            CandidateModel,
            CandidateScreeningAssessmentModel,
            UserModel,
        )
        from app.utils.security import hash_password
        self.seed(UserModel(email=TEAM[0]["email"],password_hash=hash_password("existing-staff"),role="hr"),
                  UserModel(email="admin@example.com",password_hash=hash_password("admin-fixture"),role="admin"))
        del self.app.dependency_overrides[get_current_principal]
        self.client.headers.update(self.login("admin@example.com","admin-fixture"))
        job=self.create().json()["id"]
        other=self.create([TEAM[0]]).json()["id"]
        def candidate(cid, job_id):
            return CandidateModel(id=cid,job_id=job_id,job_role="Engineer",candidate_name=cid,ats_score=70,
                                  experience="3 years",suitability=80,status="selected",
                                  pipeline_stage="Interview",email=cid+"@example.com")
        screening_assessment = CandidateScreeningAssessmentModel(
            candidate_id="first",
            job_id=job,
            status="completed",
            questions=[],
            scorecard={"overallPercentage":82,"sections":[]},
            ai_analysis={"summary":"Clear reasoning.","strengths":[],"areas_to_improve":[]},
            proctor_signals=[{"type":"noise","occurredAt":"2025-01-01T10:00:00+00:00"}],
        )
        self.seed(candidate("first",job),candidate("second",other),screening_assessment)
        loop=self.client.post("/api/v1/interviews/loops/prepare",params={"candidateId":"first"}).json()["items"][0]
        self.assertEqual({p["name"] for p in loop["panel"]},{r["name"] for r in TEAM})
        self.assertEqual({s["row"] for s in loop["sessions"]},{0,1})
        by_recipient={call.args[0]:call.args[2].text for call in self.mail.call_args_list}
        self.assertNotIn("#setup-recruiter=",by_recipient[TEAM[0]["email"]])
        self.assertIn("Sign in",by_recipient[TEAM[0]["email"]])
        body=by_recipient[TEAM[1]["email"]]
        self.assertIn("Engineer",body)
        self.assertNotIn("password",body.lower())
        token=body.split("#setup-recruiter=")[1].split()[0]
        setup="/api/v1/recruiter-access/setup"
        payload={"token":token,"password":"chosen-by-account-holder"}
        self.assertEqual(self.client.post(setup,json=payload).status_code,200)
        self.assertEqual(self.client.post(setup,json=payload).status_code,410)
        recruiter=self.login(TEAM[1]["email"],payload["password"])
        workspace="/api/v1/recruiter-access/workspace"
        jobs=self.client.get(workspace,headers=recruiter).json()
        self.assertEqual([j["id"] for j in jobs],[job])
        by_job={j["id"]:j for j in jobs}
        self.assertEqual([c["id"] for c in by_job[job]["candidates"]],["first"])
        screening_scorecard=by_job[job]["candidates"][0]["screeningScorecard"]
        self.assertEqual(screening_scorecard["scorecard"]["overallPercentage"],82)
        self.assertEqual(screening_scorecard["analysis"]["summary"],"Clear reasoning.")
        self.assertNotIn("second", {c["id"] for role in jobs for c in role["candidates"]})
        self.assertEqual({s["type"] for s in by_job[job]["candidates"][0]["sessions"]},{"HR","TR"})
        for path in (self.url,"/api/v1/candidates","/api/v1/recruiter/decisions","/api/v1/interviews"):
            self.assertIn(self.client.get(path,headers=recruiter).status_code,(401,403))
        path="/api/v1/recruiter-access/candidates/{}/scorecard"
        card={"ratings":[4,5,3,4,4],"note":"Clear reasoning","type":"TR"}
        self.assertEqual(self.client.put(path.format("second"),headers=recruiter,json=card).status_code,403)
        self.assertEqual(self.client.put(path.format("first"),headers=recruiter,json={**card,"type":"HR"}).status_code,403)
        self.assertEqual(self.client.put(path.format("first"),headers=recruiter,json=card).status_code,200)
        decision=self.client.get("/api/v1/recruiter/decisions").json()[0]
        self.assertEqual((decision["name"],decision["kind"],decision["type"]),("Sam Lee","scorecard","TR"))
        updated_jobs={j["id"]:j for j in self.client.get(workspace,headers=recruiter).json()}
        self.assertEqual(updated_jobs[job]["candidates"][0]["feedback"]["TR"]["note"],card["note"])
        hr=self.login(TEAM[0]["email"],"existing-staff")
        self.assertEqual(len(self.client.get(workspace,headers=hr).json()),2)
        self.assertEqual(self.client.get(self.url,headers=hr).status_code,401)
        self.edit(job,[TEAM[0]])
        jobs_after_edit=self.client.get(workspace,headers=recruiter).json()
        self.assertEqual(jobs_after_edit,[])
        self.assertEqual(self.client.put(path.format("first"),headers=recruiter,json=card).status_code,403)

    def test_interview_questions_require_an_assignment_and_verbatim_evidence(self):
        from app.db.models.recruitment import CandidateModel, UserModel
        from app.utils.security import hash_password
        from ai.providers.candidate_evaluation import OpenRouterError

        job = self.create().json()["id"]
        key = f"candidate-applications/applications/{job}/first/resume-example.txt"
        self.seed(
            *(UserModel(email=r["email"], password_hash=hash_password("test-pass"), role=r["type"].lower())
              for r in TEAM),
            CandidateModel(id="first", job_id=job, job_role="Engineer", candidate_name="Test",
                           ats_score=70, experience="3 years", suitability=80, status="selected",
                           email="first@example.com", resume_file_url=f"/uploads/{key}"),
        )
        hr = self.login(TEAM[0]["email"], "test-pass")
        tr = self.login(TEAM[1]["email"], "test-pass")
        base = "/api/v1/recruiter-access/candidates/first/"
        resume = base + "resume?stage=TR"
        questions = base + "questions?stage=TR"
        self.assertEqual(self.client.get(resume).status_code, 401)
        self.assertEqual(self.client.get(resume, headers=hr).status_code, 403)
        self.assertEqual(self.client.post(questions, headers=hr).status_code, 403)
        self.assertEqual(self.client.post(base + "questions?stage=other", headers=tr).status_code, 422)
        self.assertEqual(self.client.get(resume.replace("first", "unknown"), headers=tr).status_code, 403)

        text = "test@example.com | +91 98765 43210\nExperience\n\x7f Built Python APIs and reduced\nresponse times by 35%."
        prompt = dict(topic="Performance", question="How did you measure the response time change?",
                      evidence="reduced response times by 35%")
        with tempfile.TemporaryDirectory() as root, patch(
            "app.services.storage.supabase_storage.get_settings"
        ) as settings, patch("ai.pipelines.recruiter_questions.request_openrouter_json") as generate:
            settings.return_value.local_upload_dir = root
            settings.return_value.supabase_application_bucket = "candidate-applications"
            self.assertEqual(self.client.get(resume, headers=tr).status_code, 404)
            path = Path(root) / key
            path.parent.mkdir(parents=True)
            path.write_bytes(text.encode())
            file = self.client.get(resume, headers=tr)
            self.assertEqual(file.text, text)
            self.assertEqual(file.headers["cache-control"], "no-store")
            generate.return_value = {"questions": [
                None, {}, {**prompt, "evidence":"a completely fabricated achievement"}, prompt, prompt,
            ]}
            result = self.client.post(questions, headers=tr)
            self.assertEqual(result.status_code, 200, result.text)
            self.assertEqual(result.json(), {"resumeText": text, "questions": [
                {**prompt, "evidence":"reduced\nresponse times by 35%"}
            ]})
            self.assertIn("Technical interview", generate.call_args.args[0])
            self.assertIn("Engineer", generate.call_args.args[0])
            self.assertNotIn("test@example.com", generate.call_args.args[0])
            self.assertNotIn("98765", generate.call_args.args[0])
            # Reopen in a new DB session, including from a fresh browser tab.
            self.assertEqual(self.client.post(questions, headers=tr).json(), result.json())
            self.assertEqual(generate.call_count, 1)
            hr_questions = base + "questions?stage=HR"
            hr_result = self.client.post(hr_questions, headers=hr)
            self.assertEqual(hr_result.status_code, 200)
            self.assertEqual(generate.call_count, 2)
            self.assertIn("HR interview", generate.call_args.args[0])
            indexed = dict(topic="Performance", question="Which API changes contributed most to the improvement?", evidenceId=1)
            generate.return_value = {"questions": [{**indexed, "evidenceId": 99}, indexed]}
            refresh = questions + "&regenerate=true"
            self.assertEqual(self.client.post(refresh, headers=hr).status_code, 403)
            identified = self.client.post(refresh, headers=tr).json()
            self.assertEqual(generate.call_count, 3)
            self.assertIn(prompt["question"], generate.call_args.args[0])
            self.assertEqual(len(identified["questions"]), 1)
            self.assertEqual(identified["questions"][0]["question"], indexed["question"])
            self.assertEqual(identified["questions"][0]["evidence"], "Built Python APIs and reduced\nresponse times by 35%.")
            self.assertNotIn("fallbackReason", identified)
            self.assertEqual(self.client.post(questions, headers=tr).json(), identified)
            self.assertEqual(self.client.post(hr_questions, headers=hr).json(), hr_result.json())
            self.assertEqual(generate.call_count, 3)
            # Neither a repeated model answer nor an outage should overwrite the saved set.
            self.assertEqual(self.client.post(refresh, headers=tr).json(), {**identified, "regenerationFailed": True})
            generate.side_effect = OpenRouterError("provider offline")
            self.assertEqual(self.client.post(refresh, headers=tr).json(), {**identified, "regenerationFailed": True})
            self.assertEqual(self.client.post(questions, headers=tr).json(), identified)
            self.assertEqual(generate.call_count, 5)
            generate.side_effect = None
            path.write_bytes((text + "\nUpdated the service to support account recovery.").encode())
            generate.return_value = {"questions": [{**prompt, "evidence": "invented experience"}]}
            fallback = self.client.post(questions, headers=tr)
            self.assertEqual(fallback.status_code, 200)
            self.assertEqual(fallback.json()["fallbackReason"], "unverified")
            self.assertNotIn("invented experience", fallback.text)
            self.assertEqual(self.client.post(questions, headers=tr).json(), fallback.json())
            self.assertEqual(generate.call_count, 6)
            generate.return_value = {"questions": [indexed]}
            self.assertNotIn("fallbackReason", self.client.post(refresh, headers=tr).json())
            for message, reason in [
                ("private error", "unavailable"), ("OpenRouter returned HTTP 429", "rate_limit"),
                ("OPENROUTER_API_KEY is not configured", "configuration"),
            ]:
                generate.side_effect = OpenRouterError(message)
                path.write_bytes((text + "\nUpdated the service to support account recovery. " + reason).encode())
                result = self.client.post(base + "questions?stage=HR", headers=hr)
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.json()["fallbackReason"], reason)
                self.assertNotIn(message, result.text)
                first = result.json()["questions"][0]
                self.assertEqual(first["topic"], "Ownership")
                self.assertIn(first["evidence"], text)
                self.assertNotIn("test@example.com", first["evidence"])
            path.write_bytes(b"test@example.com | +91 98765 43210")
            self.assertEqual(self.client.post(questions, headers=tr).status_code, 422)
            path.write_bytes(b"")
            self.assertEqual(self.client.post(questions, headers=tr).status_code, 422)
            self.edit(job, [TEAM[0]])
            self.assertEqual(self.client.get(resume, headers=tr).status_code, 403)
            self.assertEqual(self.client.post(questions, headers=tr).status_code, 403)

    def test_resume_storage_only_reads_the_assigned_application(self):
        from app.services.storage.supabase_storage import read_application_resume
        with patch("app.services.storage.supabase_storage.get_settings") as settings, patch(
            "app.services.storage.supabase_storage.urlopen"
        ) as download:
            settings.return_value.supabase_url = "https://storage.example"
            settings.return_value.supabase_application_bucket = "candidate-applications"
            settings.return_value.supabase_service_role_key = "test-key"
            key = "candidate-applications/applications/job/first/resume-profile.pdf"
            remote = "https://storage.example/storage/v1/object/public/" + key
            for url in (
                remote.replace("storage.example", "untrusted.example"),
                remote.replace("first", "second"), "/uploads/" + key.replace("job/", "other/"),
                "/uploads/" + key.replace("resume-profile", "resume-..%2Fprofile"),
                remote.replace("resume-profile", "profile-image"),
            ):
                with self.assertRaises(FileNotFoundError):
                    read_application_resume("job", "first", url)
            download.assert_not_called()
            download.return_value.__enter__.return_value.read.return_value = b"%PDF"
            self.assertEqual(read_application_resume("job", "first", remote), ("resume-profile.pdf", b"%PDF"))
            self.assertEqual(download.call_args.args[0].full_url, "https://storage.example/storage/v1/object/" + key)

    def test_failed_delivery_retry_expiry_and_deduplication(self):
        from app.db.models.recruitment import RecruiterInviteModel
        from sqlalchemy import update
        self.mail.side_effect=OSError("Test transport unavailable")
        team=[TEAM[0], {**TEAM[0],"type":"TR"}]
        response=self.create(team)
        self.assertEqual(response.status_code,200,response.text)
        job=response.json()["id"]
        base="/api/v1/recruiter-access/roles/"+job
        self.assertEqual(self.client.get(base+"/delivery").json()[0]["status"],"failed")
        self.mail.side_effect=None
        self.assertEqual(self.client.post(base+"/retry").json()[0]["status"],"sent")
        invite=self.mail.call_args.args[2].text
        self.assertIn("(HR)",invite)
        self.assertIn("(TR)",invite)
        self.mail.reset_mock()
        self.edit(job,team)
        self.client.post(base+"/retry")
        self.mail.assert_not_called()
        self.create([TEAM[0]])
        self.assertNotIn("#setup-recruiter=",self.mail.call_args.args[2].text)
        async def expire():
            async with self.sessions() as db:
                await db.execute(update(RecruiterInviteModel).values(expires=0))
                await db.commit()
        asyncio.run(expire())
        token=invite.split("#setup-recruiter=")[1].split()[0]
        self.assertEqual(self.client.post("/api/v1/recruiter-access/setup",json={
            "token":token,"password":"chosen-by-account-holder"}).status_code,410)
        self.assertEqual(self.client.get(base+"/delivery").json()[0]["status"],"expired")
        self.client.post(base+"/retry")
        self.assertIn("#setup-recruiter=",self.mail.call_args.args[2].text)
        self.assertNotIn(token,self.mail.call_args.args[2].text)

    def test_persist_edit_and_validate(self):
        response = self.create()
        self.assertEqual(response.status_code,200,response.text)
        job = response.json()
        self.assertEqual(job["assignments"],TEAM)
        changed = [{**TEAM[1],"name":"Sam Taylor"}, {**TEAM[0],"email":"another@example.com"}]
        response=self.edit(job["id"],changed)
        self.assertEqual(response.status_code,200,response.text)
        self.assertCountEqual(self.client.get(self.url).json()["items"][0]["assignments"],changed)
        for invalid in ([{**TEAM[0],"email":"bad"}],[{**TEAM[0],"name":"  "}], [TEAM[0],TEAM[0]]):
            self.assertEqual(self.edit(job["id"],invalid).status_code,422)
        self.assertCountEqual(self.client.get(self.url).json()["items"][0]["assignments"],changed)
        self.assertEqual(self.edit(job["id"],[]).json()["assignments"],[])

    def test_recruiter_busy_time_and_hr_notifications(self):
        from app.db.models.recruitment import UserModel
        from app.utils.security import hash_password
        self.seed(
            UserModel(email=TEAM[0]["email"],password_hash=hash_password("recruiter-password"),role="recruiter"),
            UserModel(email="other@example.com",password_hash=hash_password("other-password"),role="recruiter"),
            UserModel(email="admin@example.com",password_hash=hash_password("admin-fixture"),role="admin"),
        )
        self.create([TEAM[0]])
        unassigned=self.create([]).json()["id"]
        recruiter=self.login(TEAM[0]["email"],"recruiter-password")
        roles=self.client.get("/api/v1/recruiter-access/workspace",headers=recruiter).json()
        self.assertNotIn(unassigned,{role["id"] for role in roles})
        self.assertEqual(len(roles),1)
        base="/api/v1/recruiter-access/availability"
        self.assertTrue(self.client.get(base,headers=recruiter).json()["needsUpdate"])
        weekly={"kind":"weekly","day":None,"weekday":0,"startTime":"10:00","endTime":"11:00",
                "timezone":"Asia/Kolkata","label":"Team sync"}
        response=self.client.post(base,headers=recruiter,json=weekly)
        self.assertEqual(response.status_code,200,response.text)
        item=response.json()
        self.assertEqual(item["kind"],"weekly")
        self.assertFalse(self.client.get(base,headers=recruiter).json()["needsUpdate"])
        invalid={**weekly,"startTime":"10:07"}
        self.assertEqual(self.client.post(base,headers=recruiter,json=invalid).status_code,422)
        other=self.login("other@example.com","other-password")
        self.assertEqual(self.client.delete(base+"/"+item["id"],headers=other).status_code,404)
        self.assertEqual(self.client.put(base+"/"+item["id"],headers=recruiter,json={
            **weekly,"label":"Updated sync"
        }).status_code,200)
        admin=self.login("admin@example.com","admin-fixture")
        notices=self.client.get(base+"/notifications",headers=admin).json()
        self.assertEqual([row["action"] for row in notices],["updated","added"])
        self.assertEqual(notices[0]["name"],TEAM[0]["name"])
        self.assertEqual(self.client.post(base+"/notifications/read",headers=admin,json={
            "ids":[row["id"] for row in notices]
        }).status_code,200)
        self.assertEqual(self.client.get(base+"/notifications",headers=admin).json(),[])
        self.assertEqual(self.client.delete(base+"/"+item["id"],headers=recruiter).status_code,200)
        self.assertFalse(self.client.get(base,headers=recruiter).json()["needsUpdate"])

    def test_zoom_pkce_localhost_connection(self):
        import base64
        import hashlib
        from importlib import import_module
        from urllib.parse import parse_qs, urlsplit, urlencode
        from app.core.config import Settings
        from app.services.integration_tokens import _refresh_zoom_token

        router = import_module("app.api.v1.integrations.router")
        callback = "http://127.0.0.1:8000/api/v1/integrations/zoom/redirect"
        settings = Settings(_env_file=None, app_env="development", zoom_redirect_uri=callback,
                            zoom_client_id="secret-client", zoom_client_secret="test-secret", zoom_public_client_id="")
        default = Settings(_env_file=None, app_env="development", zoom_redirect_uri="",
                           backend_base_url="http://localhost:8000/", api_v1_prefix="/api/v1")
        self.assertEqual(default.zoom_redirect_url, callback)
        self.assertEqual(default.google_calendar_redirect_url, "http://localhost:8000/api/v1/integrations/google-calendar/redirect")
        for env, url in (("production", callback), ("development", callback.replace("127.0.0.1", "localhost.invalid")),
                         ("development", callback+"?extra=1")):
            with self.assertRaises(ValueError):
                Settings(_env_file=None, app_env=env, zoom_redirect_uri=url)

        path = "/api/v1/integrations/"
        self.app.dependency_overrides[router.viewer] = lambda: "hr:admin@example.com"
        grant = {"access_token":"test","refresh_token":"offline"}
        with patch.object(router, "settings", settings), patch.object(
                router, "form_urlencoded_request", return_value=grant) as http, patch.object(
                router, "_fetch_zoom_user_email", return_value="admin@example.com"), TestClient(
                self.app, base_url="http://localhost:5173", follow_redirects=False) as browser:
            for invalid_id in ("", settings.zoom_client_id):
                settings.zoom_public_client_id = invalid_id
                status = browser.get(path+"status").json()["zoom"]
                self.assertFalse(status["configured"])
                self.assertIn("ZOOM_PUBLIC_CLIENT_ID",status["setupError"])
                self.assertEqual(browser.get(path+"zoom/auth-url").status_code,503)
            settings.zoom_public_client_id = "public-id"
            def launch(client, origin):
                grant = client.get(path+"zoom/auth-url").json()
                self.assertEqual(grant["launch_url"], callback.replace("/redirect","/launch"))
                form = {"ticket":grant["ticket"]}
                url = grant["launch_url"]
                bad = client.post(url, data=form, headers={"Origin":"https://unrelated.example"})
                self.assertEqual(bad.status_code,403)
                auth = client.post(url,data=form,headers={"Origin":origin})
                self.assertEqual(auth.status_code,303,auth.text)
                self.assertEqual(client.post(url,data=form,headers={"Origin":origin}).status_code,400)
                self.assertNotIn(grant["ticket"],auth.headers["location"])
                return parse_qs(urlsplit(auth.headers["location"]).query)
            params = launch(browser, "http://localhost:5173")
            # A second click before returning must not overwrite the first proof.
            other = launch(browser, "http://localhost:5173")
            self.assertNotEqual(params["state"],other["state"])
            self.assertEqual(params["client_id"], ["public-id"])
            self.assertEqual(params["redirect_uri"], [callback])
            self.assertEqual(params["code_challenge_method"], ["S256"])
            self.assertNotIn("code_verifier",params)
            destination = callback+"?"+urlencode({"code":"mock+token","state":params["state"][0]})
            self.assertEqual(self.client.get(destination).status_code,400)
            http.assert_not_called()
            self.assertEqual(browser.get(destination).status_code,200)
            args = http.call_args.kwargs
            self.assertNotIn("basic_auth",args)
            data = args["data"]
            self.assertNotIn("client_secret",data)
            self.assertEqual(data["client_id"],"public-id")
            self.assertEqual(data["redirect_uri"],callback)
            self.assertEqual(data["code"],"mock+token")
            verifier = data["code_verifier"]
            self.assertGreaterEqual(len(verifier),43)
            expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
            self.assertEqual(params["code_challenge"],[expected])
            self.assertEqual(browser.get(destination).status_code,400)
            self.assertTrue(browser.get(path+"status").json()["zoom"]["connected"])
            with patch("app.services.integration_tokens.form_urlencoded_request", return_value=grant) as refresh:
                _refresh_zoom_token(settings, "offline", public_client_id=settings.zoom_public_client_id)
                refresh.assert_called_once_with(settings.zoom_token_url, data={
                    "grant_type":"refresh_token", "client_id":"public-id", "refresh_token":"offline"})
            with TestClient(self.app,base_url="http://127.0.0.1:5173", follow_redirects=False) as numeric:
                fresh = launch(numeric, "http://127.0.0.1:5173")
                self.assertNotEqual(fresh["code_challenge"],params["code_challenge"])
                self.assertEqual(numeric.get(callback,params={"code":"test","state":fresh["state"][0]}).status_code,200)

    def test_local_zoom_callback_keeps_browser_binding_and_exact_token_redirect(self):
        from importlib import import_module
        from urllib.parse import parse_qs, urlsplit
        from app.core.config import Settings
        from scripts.zoom_callback import app as relay, CALLBACK_PATH, LOCAL_CALLBACK
        from unittest.mock import MagicMock

        router = import_module("app.api.v1.integrations.router")
        url = "https://zoom.hireflow.test:8443" + CALLBACK_PATH
        settings = Settings(_env_file=None, backend_base_url="http://localhost:8000",
                            zoom_redirect_uri=url, zoom_client_id="id", zoom_client_secret="secret",
                            app_env="development", api_v1_prefix="/api/v1")
        self.assertEqual(settings.google_calendar_redirect_url,
                         "http://localhost:8000/api/v1/integrations/google-calendar/redirect")
        self.assertEqual(Settings(_env_file=None, zoom_redirect_uri="", backend_base_url="https://api.example.org",
                                  api_v1_prefix="/api/v1").zoom_redirect_url, "https://api.example.org"+CALLBACK_PATH)
        with self.assertRaises(ValueError):
            Settings(_env_file=None, zoom_redirect_uri="http://example.org/callback")
        response = MagicMock()
        response.__enter__.return_value.read.return_value = b'{"access_token":"dummy","refresh_token":"offline"}'
        self.app.dependency_overrides[router.viewer] = lambda: "hr:riya@example.com"
        with patch.object(router, "settings", settings), patch.object(
                router, "urlopen", return_value=response) as http, patch.object(
                router, "_fetch_zoom_user_email", return_value="riya@example.com"), TestClient(
                self.app, base_url="http://localhost:5173") as browser, TestClient(
                relay, base_url="https://zoom.hireflow.test:8443", follow_redirects=False) as helper:
            auth = browser.get("/api/v1/integrations/zoom/auth-url")
            params = parse_qs(urlsplit(auth.json()["authorization_url"]).query)
            self.assertEqual(params["redirect_uri"], [url])
            self.assertEqual(helper.get("/api/v1/integrations/status").status_code, 404)
            self.assertEqual(helper.get(CALLBACK_PATH, params={"state":"bad"}).status_code, 422)
            bounce = helper.get(CALLBACK_PATH, params={"state":params["state"][0], "code":"a+b&c",
                                                      "next":"https://example.org/"})
            self.assertEqual(bounce.status_code, 303)
            self.assertEqual(bounce.headers["cache-control"], "no-store")
            destination = bounce.headers["location"]
            self.assertEqual(destination.split("?")[0], LOCAL_CALLBACK)
            self.assertNotIn("next=",destination)
            self.assertEqual(self.client.get(destination).status_code, 400)
            http.assert_not_called()
            self.assertEqual(browser.get(destination).status_code, 200)
            token_params = parse_qs(urlsplit(http.call_args.args[0].full_url).query)
            self.assertEqual(token_params["redirect_uri"], [url])
            self.assertEqual(token_params["code"], ["a+b&c"])
            self.assertEqual(browser.get(destination).status_code, 400)
            self.assertTrue(browser.get("/api/v1/integrations/status").json()["zoom"]["connected"])

    def test_admin_connections_browser_binding_replay_and_isolation(self):
        from urllib.parse import parse_qs, urlsplit
        import importlib
        from app.db.models.recruitment import UserModel, ConnectedAccount
        from app.utils.security import hash_password
        router = importlib.import_module("app.api.v1.integrations.router")
        self.enterContext(patch.object(router.settings, "google_client_id", "test-google"))
        self.enterContext(patch.object(router.settings, "google_client_secret", "test-secret"))
        password = "interview-account-test"
        self.seed(UserModel(email=TEAM[0]["email"], password_hash=hash_password(password), role="recruiter"))
        headers = self.login(TEAM[0]["email"], password)
        path = "/api/v1/integrations/"
        self.assertEqual(self.client.get(path+"status").status_code,401)
        for endpoint in ("status", "zoom/auth-url", "google-calendar/auth-url"):
            self.assertEqual(self.client.get(path+endpoint, headers=headers).status_code,403)
        self.seed(*(UserModel(email=email, role="admin", password_hash=hash_password(password))
                    for email in ("admin@example.com", "other@example.com")))
        first, second = (self.login(email, password) for email in ("admin@example.com", "other@example.com"))
        with patch.object(router.settings, "zoom_client_id","id"), patch.object(router.settings, "zoom_client_secret","secret"), patch.object(
            router.settings, "backend_base_url","http://localhost:8000"), patch.object(
            router.settings, "zoom_public_client_id","public-id"), patch.object(
            router.settings, "zoom_redirect_uri","https://zoom.hireflow.test:8443/api/v1/integrations/zoom/redirect"), patch.object(
            router, "_exchange_zoom_code_for_token",return_value={"access_token":"private", "refresh_token":"offline"}) as exchange, patch.object(
            router, "_fetch_zoom_user_email",return_value=TEAM[0]["email"]):
            def begin(headers):
                response = self.client.get(path+"zoom/auth-url",headers=headers)
                self.assertEqual(response.status_code,200,response.text)
                params = parse_qs(urlsplit(response.json()["authorization_url"]).query)
                self.assertIn("meeting:write:meeting", params["scope"][0])
                self.assertIn("meeting:delete:meeting", params["scope"][0])
                return {"code":"test", "state":params["state"][0]}
            args = begin(first)
            callback = path+"zoom/redirect"
            with TestClient(self.app) as other:
                self.assertEqual(other.get(callback, params=args).status_code,400)
            exchange.assert_not_called()
            self.assertEqual(self.client.get(callback, params=args).status_code,200)
            self.assertEqual(self.client.get(callback, params=args).status_code,400)
            google = self.client.get(path+"google-calendar/auth-url",headers=first).json()
            self.assertIn("calendar.freebusy",parse_qs(urlsplit(google["authorization_url"]).query)["scope"][0])
            self.assertFalse(self.client.get(path+"status", headers=second).json()["zoom"]["connected"])
            self.client.delete(path+"zoom", headers=second)
            status = self.client.get(path+"status", headers=first)
            self.assertTrue(status.json()["zoom"]["connected"])
            self.assertNotIn("private",status.text)
            async def encrypted():
                async with self.sessions() as db:
                    row = await db.get(ConnectedAccount, ("hr:admin@example.com", "zoom"))
                    self.assertNotEqual(row.access_token,"private")
                    self.assertNotEqual(row.refresh_token,"offline")
            asyncio.run(encrypted())
            self.client.delete(path+"zoom", headers=first)
            self.assertFalse(self.client.get(path+"status",headers=first).json()["zoom"]["connected"])

    def connect_admin(self, providers=("zoom", "google-calendar")):
        from app.services.connected_accounts import save_grant
        async def connect():
            async with self.sessions() as db:
                for provider in providers:
                    await save_grant(db, "hr:admin@example.com", provider, "organizer@example.com",
                                     {"access_token": provider+"-admin", "refresh_token":"offline"})
        asyncio.run(connect())

    def mock_providers(self):
        from app.services import google_calendar_client as google, zoom_client as zoom
        def mock(module, name, **options):
            handle = patch.object(module, name, **options)
            self.addCleanup(handle.stop)
            return handle.start()
        self.busy = mock(google, "fetch_freebusy", return_value={"calendars":{"primary":{"busy":[]}}})
        self.events = mock(google, "insert_event", return_value={"id":"event"})
        self.cancel_event = mock(google, "delete_event")
        self.cancel_zoom = mock(zoom, "delete_meeting")
        self.lookup_zoom = mock(zoom, "get_meeting")
        self.meetings = mock(zoom, "create_scheduled_meeting", side_effect=[
            {"id":i, "join_url":f"https://zoom.us/j/{i}", "start_url":"private-host-token"} for i in range(4)])

    def test_candidate_cannot_manage_integrations(self):
        principal = AuthenticatedPrincipal("candidate", "candidate@example.com", "123")
        with patch("app.api.v1.integrations.router.decode_access_token", return_value=principal):
            for endpoint in ("status", "zoom/auth-url", "google-calendar/auth-url"):
                response = self.client.get("/api/v1/integrations/" + endpoint,
                                           headers={"Authorization": "Bearer test"})
                self.assertEqual(response.status_code, 403, response.text)

    def test_shared_organizer_reservations_and_recruiter_session_privacy(self):
        from app.db.models.recruitment import CandidateModel, UserModel
        from app.utils.security import hash_password
        alternate = {"name":"Alex Quinn", "email":"alex@example.com", "type":"HR"}
        team = [*TEAM, alternate]
        self.mock_providers()
        job = self.create(team).json()["id"]
        for key in ("first","second"):
            self.seed(CandidateModel(id=key, job_id=job, job_role="Engineer", candidate_name="Jo",
                ats_score=80, experience="5 years", suitability=90, status="selected", pipeline_stage="Interview",
                email=key+"@example.com"))
        root = "/api/v1/interviews/loops/"
        self.assertEqual(self.client.post(root+"prepare").json()["adminMissing"],["Zoom","Google Calendar"])
        self.connect_admin()
        data = self.client.post(root+"prepare").json()
        self.assertEqual(data["adminMissing"],[])
        loop = next(l for l in data["items"] if l["candidateId"]=="first")
        session = [{"start":i*3,"row":0} for i in range(4)]
        response = self.client.put(root+"first", json=dict(version=1,sessions=session,booked=True))
        self.assertEqual(response.status_code,200,response.text)
        for member in team:
            self.seed(UserModel(email=member["email"],password_hash=hash_password("recruiter-password"),role="recruiter"))
            headers = self.login(member["email"],"recruiter-password")
            desk = self.client.get("/api/v1/recruiter-access/workspace",headers=headers).json()[0]
            slots = next(c for c in desk["candidates"] if c["id"]=="first")["sessions"]
            mine = member == alternate
            self.assertTrue(all(s["mine"] == mine and ("sessionKey" in s) == mine for s in slots))
            self.assertNotIn("zoom.us/j/",str(desk))
            self.assertNotIn("private-host-token",str(desk))
            rooms = self.client.get("/api/v1/recruiter-access/candidates/first/rooms",headers=headers).json()
            self.assertEqual(len(rooms),4 if mine else 0)
        for slot in session:
            slot["row"] = 1
        self.assertEqual(self.client.put(root+"second",json=dict(version=1,sessions=session,booked=True)).status_code,409)
        self.assertEqual(self.meetings.call_count,4)
        proposal = self.client.post(root+"second/suggest?version=1").json()
        if proposal["day"] == loop["day"]:
            self.assertGreaterEqual(proposal["sessions"][0]["start"],12)

    def test_interviewer_releases_only_their_current_session(self):
        from datetime import datetime, timedelta
        from app.services import interview_loops
        from app.db.models.recruitment import CandidateModel, UserModel
        from app.utils.security import hash_password
        self.mock_providers()
        self.connect_admin()
        other = {"name":"Zara", "email":"zara@example.com", "type":"HR"}
        job = self.create([*TEAM,other]).json()["id"]
        self.seed(CandidateModel(id="wait",job_id=job,job_role="Engineer",candidate_name="Casey",
            ats_score=80,experience="5 years",suitability=90,status="selected",pipeline_stage="Interview",
            email="casey@example.com"))
        for member in [*TEAM,other]:
            self.seed(UserModel(email=member["email"],password_hash=hash_password("recruiter-access"),role="recruiter"))
        hr,tr,other_hr=[self.login(m["email"],"recruiter-access") for m in [*TEAM,other]]
        root = "/api/v1/interviews/loops/"
        draft = self.client.post(root+"prepare").json()["items"][0]
        payload = dict(version=draft["version"], sessions=draft["sessions"], booked=True)
        booked = self.client.put(root+"wait",json=payload).json()
        path = "/api/v1/interviews/candidate/wait"
        items = self.client.get(path).json()["items"]
        key = items[0]["sessionKey"]
        start = f"/api/v1/recruiter-access/candidates/wait/sessions/{key}/start"
        self.assertEqual(self.client.post(start).status_code,401)
        self.assertEqual(self.client.post(start,headers=hr).status_code,409)
        moment = datetime.fromisoformat(booked["day"]).replace(hour=9,tzinfo=interview_loops.LOCAL_TIME)
        with patch.object(interview_loops,"datetime",wraps=datetime) as clock:
            clock.now.return_value = moment - timedelta(minutes=5)
            self.assertEqual(self.client.post(start,headers=tr).status_code,403)
            self.assertEqual(self.client.post(start,headers=other_hr).status_code,403)
            self.assertNotIn("zoom.us",self.client.get(path).text)
            self.assertEqual(self.client.get(path).json()["items"][0]["zoomAccess"],"waiting")
            for _ in range(2):
                response=self.client.post(start,headers=hr)
                self.assertEqual(response.json(),{"zoomJoinUrl":"https://zoom.us/j/0"})
            self.app.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal("candidate","someone@example.com","x")
            self.assertEqual(self.client.get(path).status_code,403)
            self.app.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal("candidate","casey@example.com","wait")
            response=self.client.get(path)
            self.assertIn("no-store",response.headers["cache-control"])
            self.assertEqual([m["zoomJoinUrl"] for m in response.json()["items"]],["https://zoom.us/j/0",None,None,None])
            clock.now.return_value = moment + timedelta(minutes=45)
            self.assertEqual(self.client.post(start,headers=hr).status_code,409)
            self.assertNotIn("zoom.us",self.client.get(path).text)
        self.app.dependency_overrides[get_current_principal] = lambda: AuthenticatedPrincipal("hr","admin@example.com","1")
        latest=self.client.post(root+"prepare").json()["items"][0]
        payload.update(version=latest["version"],booked=False,confirmCancellation=True)
        reopened=self.client.put(root+"wait",json=payload).json()
        self.assertEqual(self.client.post(start,headers=hr).status_code,404)
        self.assertEqual(self.client.get(path).json()["items"],[])
        self.meetings.side_effect = [{"id":i,"join_url":f"https://zoom.us/j/{i}"} for i in range(4)]
        payload.update(version=reopened["version"],booked=True)
        self.assertEqual(self.client.put(root+"wait",json=payload).status_code,200)
        self.assertEqual(self.client.post(start,headers=hr).status_code,404)
        self.assertNotIn("zoom.us",self.client.get(path).text)

    def test_zoom_participant_window(self):
        from app.services import zoom_client
        with patch.object(zoom_client,"json_request",return_value={}) as api:
            zoom_client.create_scheduled_meeting("test",topic="test",start_time="2027-01-01T09:00:00",
                                                 duration_minutes=45,timezone="Asia/Kolkata")
            body = api.call_args.kwargs["body"]
            self.assertTrue(body["password"])
            self.assertTrue(body["settings"]["join_before_host"])
            self.assertFalse(body["settings"]["waiting_room"])
            self.assertFalse(body["settings"]["use_pmi"])
            self.assertEqual(body["settings"]["jbh_time"],5)

    def test_zoom_reports_only_the_settings_preventing_participant_entry(self):
        from app.services.interview_booking import validate_zoom_settings
        from fastapi import HTTPException

        for settings, cause in [
            ({"waiting_room": True}, "Waiting Room"),
            ({"join_before_host": False, "jbh_time": 0}, "Allow participants to join before host"),
            ({"use_pmi": True}, "Personal Meeting ID"),
            ({"join_before_host": True, "jbh_time": 1}, "Participants can join"),
        ]:
            with self.subTest(settings=settings), self.assertRaises(HTTPException) as error:
                validate_zoom_settings(settings)
            self.assertIn(cause, error.exception.detail)

    def test_zoom_account_windows_and_hireflow_start_gate(self):
        from app.db.models.recruitment import CandidateModel
        self.mock_providers()
        self.connect_admin()
        job = self.create().json()["id"]
        self.seed(CandidateModel(id="windows", job_id=job, job_role="Engineer", candidate_name="Jo",
            ats_score=80, experience="5 years", suitability=90, status="selected", pipeline_stage="Interview",
            email="jo@example.com"))
        self.mail.reset_mock()
        root = "/api/v1/interviews/loops/"
        draft = self.client.post(root+"prepare").json()["items"][0]
        payload = dict(version=draft["version"], sessions=draft["sessions"], booked=True)

        def meeting(number, **settings):
            return {"id": number, "join_url": f"https://zoom.us/j/{number}?pwd=test",
                    "password": "test", "settings": settings}

        self.meetings.side_effect = [meeting(1, join_before_host=True, jbh_time=10),
                                     meeting(2, waiting_room=True, join_before_host=False)]
        failed = self.client.put(root+"windows", json=payload)
        self.assertEqual(failed.status_code, 502)
        self.assertIn("Waiting Room", failed.json()["detail"])
        self.assertIn("join before host", failed.json()["detail"])
        self.assertNotIn("Personal Meeting ID", failed.json()["detail"])
        self.cancel_zoom.assert_not_called()
        self.events.assert_not_called()
        self.mail.assert_not_called()
        paused = self.client.post(root+"prepare").json()["items"][0]
        self.assertEqual(paused["savedZoomIds"], ["1", "2"])
        self.assertIn("Waiting Room", paused["zoomIssue"])
        self.assertFalse(paused["booked"])
        self.assertNotIn("pwd=", str(paused))
        self.assertEqual(self.client.get("/api/v1/interviews/candidate/windows").json()["items"], [])
        payload["version"] = paused["version"]
        self.lookup_zoom.return_value = dict(meeting(2, join_before_host=True, jbh_time="5"),
            start_time=draft["day"]+"T10:00:00+05:30",duration=45)
        self.meetings.side_effect = [meeting(i, join_before_host=True, waiting_room=False,
                                             use_pmi=False, jbh_time=window)
                                     for i, window in enumerate([0, 15], 3)]
        booked = self.client.put(root+"windows", json=payload)
        self.assertEqual(booked.status_code, 200, booked.text)
        self.assertEqual(self.meetings.call_count, 4)
        self.lookup_zoom.assert_called_once()
        self.assertEqual(booked.json()["savedZoomIds"], [])
        self.cancel_zoom.assert_not_called()
        self.assertEqual(self.events.call_count, 4)
        rooms = self.client.get("/api/v1/interviews/candidate/windows").json()["items"]
        self.assertEqual(len(rooms), 4)
        self.assertTrue(all(m["zoomAccess"] == "upcoming" and not m["zoomJoinUrl"] for m in rooms))

    def test_zoom_interruption_and_explicit_detach_never_delete_meetings(self):
        from app.db.models.recruitment import CandidateModel
        self.mock_providers()
        self.connect_admin()
        job = self.create().json()["id"]
        self.seed(CandidateModel(id="retain", job_id=job, job_role="Engineer", candidate_name="Jo",
            ats_score=80, experience="5 years", suitability=90, status="selected", pipeline_stage="Interview",
            email="jo@example.com"))
        self.mail.reset_mock()
        root = "/api/v1/interviews/loops/"
        draft = self.client.post(root+"prepare").json()["items"][0]
        payload = dict(version=draft["version"], sessions=draft["sessions"], booked=True)
        self.meetings.side_effect = [{"id":1234,"join_url":"https://zoom.us/j/1234"},RuntimeError("timeout")]
        self.assertEqual(self.client.put(root+"retain",json=payload).status_code,502)
        paused = self.client.post(root+"prepare").json()["items"][0]
        self.assertEqual(paused["savedZoomIds"],["1234"])
        payload.update(version=paused["version"])
        payload["sessions"][0]["start"] += 1
        self.assertEqual(self.client.put(root+"retain",json=payload).status_code,409)
        payload.update(booked=False)
        self.assertEqual(self.client.put(root+"retain",json=payload).status_code,409)
        payload.update(detachZoom=True,sessions=paused["sessions"])
        detached = self.client.put(root+"retain",json=payload)
        self.assertEqual(detached.status_code,200,detached.text)
        self.assertEqual(detached.json()["savedZoomIds"],[])
        self.cancel_zoom.assert_not_called()
        self.events.assert_not_called()
        self.mail.assert_not_called()

    def booked_loop_for_cancellation(self):
        from app.db.models.recruitment import CandidateModel
        self.mock_providers()
        self.connect_admin()
        job = self.create().json()["id"]
        self.seed(CandidateModel(id="reopen", job_id=job, job_role="Engineer", candidate_name="Jo",
            ats_score=80, experience="5 years", suitability=90, status="selected", pipeline_stage="Interview",
            email="jo@example.com"))
        root = "/api/v1/interviews/loops/"
        draft = self.client.post(root+"prepare").json()["items"][0]
        payload = dict(version=draft["version"], sessions=draft["sessions"], booked=True)
        response = self.client.put(root+"reopen", json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.mail.reset_mock()
        payload.update(version=response.json()["version"], booked=False, confirmCancellation=True)
        return root+"reopen", payload

    def test_provider_timeout_holds_private_draft_until_confirmed_recovery(self):
        from app.db.models.recruitment import CandidateModel, InterviewLoopModel
        self.mock_providers()
        self.connect_admin()
        job = self.create().json()["id"]
        self.seed(CandidateModel(id="recover", job_id=job, job_role="Engineer", candidate_name="Jo",
            ats_score=80, experience="5 years", suitability=90, status="selected", pipeline_stage="Interview",
            email="jo@example.com"))
        self.mail.reset_mock()
        root = "/api/v1/interviews/loops/"
        draft = self.client.post(root+"prepare").json()["items"][0]
        payload = dict(version=draft["version"], sessions=draft["sessions"], booked=True)
        self.meetings.side_effect = TimeoutError()
        self.assertEqual(self.client.put(root+"recover", json=payload).status_code, 502)
        blocked = self.client.post(root+"prepare").json()["items"][0]
        self.assertFalse(blocked["booked"])
        self.assertEqual(blocked["operation"]["provider"], "zoom")
        payload.update(version=blocked["version"], confirmRecovery=True, booked=False)
        self.assertEqual(self.client.put(root+"recover", json=payload).status_code, 409)
        async def age():
            async with self.sessions() as db:
                loop = await db.get(InterviewLoopModel, "recover")
                loop.sessions = [{**loop.sessions[0], "operation": dict(loop.sessions[0]["operation"], timestamp=1)},
                                 *loop.sessions[1:]]
                await db.commit()
        asyncio.run(age())
        recovered = self.client.put(root+"recover", json=payload)
        self.assertEqual(recovered.status_code, 200, recovered.text)
        self.assertIsNone(recovered.json()["operation"])
        self.mail.assert_not_called()
        self.meetings.assert_called_once()

    def test_reopen_saves_progress_and_retries_only_failed_meetings(self):
        from app.utils.json_http import ProviderHTTPError
        from app.db.models.recruitment import InterviewReservationModel
        from sqlalchemy import select

        async def reserved():
            async with self.sessions() as db:
                return bool(await db.scalar(select(InterviewReservationModel)))

        path, payload = self.booked_loop_for_cancellation()
        denied = ProviderHTTPError(400, b'{"code":4711,"message":"private error"}')
        self.cancel_zoom.side_effect = [None, denied, None, None, None]
        response = self.client.put(path, json=payload)
        self.assertEqual(response.status_code, 200, response.text)
        partial = response.json()
        self.assertFalse(partial["booked"])
        self.assertTrue(asyncio.run(reserved()))
        self.assertNotIn("private error", response.text)
        self.assertNotIn("zoom.us", response.text)
        self.assertNotIn("admin@example.com", response.text)
        pending, = partial["pendingCancellations"]
        self.assertEqual((pending["provider"], pending["meetingId"], pending["session"]), ("zoom", "1", 2))
        self.assertIn("meeting:delete:meeting", pending["reason"])
        self.assertIsNone(self.client.post("/api/v1/interviews/candidate/reopen/onsite-plan").json())
        self.assertEqual(self.client.get("/api/v1/interviews/candidate/reopen").json()["items"], [])
        self.assertEqual(self.client.post("/api/v1/interviews/loops/prepare").json()["items"][0], partial)
        self.assertEqual(self.client.put(path, json=payload).status_code, 409)
        payload["version"] = partial["version"]
        for booked in (True, False):
            blocked = dict(payload, booked=booked, confirmCancellation=False)
            self.assertEqual(self.client.put(path, json=blocked).status_code, 409)
        self.assertEqual(self.client.post(path+"/suggest", params={"version":partial["version"]}).status_code, 409)
        response = self.client.put(path, json=payload)
        self.assertEqual(response.json()["pendingCancellations"], [])
        self.assertFalse(asyncio.run(reserved()))
        self.assertEqual(self.cancel_event.call_count, 4)
        self.assertEqual(self.cancel_zoom.call_count, 5)
        self.cancel_zoom.assert_called_with("zoom-admin", meeting_id="1")
        self.mail.assert_not_called()

    def test_disconnected_zoom_does_not_undo_calendar_cancellation(self):
        from fastapi import HTTPException

        path, payload = self.booked_loop_for_cancellation()
        moved = [dict(slot) for slot in payload["sessions"]]
        moved[0]["start"] += 1
        self.assertEqual(self.client.put(path, json=dict(payload, sessions=moved)).status_code, 409)
        self.cancel_event.assert_not_called()

        async def disconnected(db, owner, provider):
            if provider == "zoom":
                raise HTTPException(409, "private account details")
            return "google-calendar-admin"

        with patch("app.services.interview_booking.account_token", side_effect=disconnected):
            partial = self.client.put(path, json=payload)
        self.assertNotIn("private account", partial.text)
        self.assertEqual(len(partial.json()["pendingCancellations"]), 4)
        self.cancel_zoom.assert_not_called()
        self.assertEqual(self.cancel_event.call_count, 4)
        payload["version"] = partial.json()["version"]
        self.assertEqual(self.client.put(path, json=payload).json()["pendingCancellations"], [])
        self.assertEqual(self.cancel_zoom.call_count, 4)
        self.assertEqual(self.cancel_event.call_count, 4)

    def test_reopen_manual_confirmation_requires_pending_cancellations(self):
        path, payload = self.booked_loop_for_cancellation()
        manual = dict(payload, confirmCancellation=False, confirmManualCancellation=True)
        self.assertEqual(self.client.put(path, json=manual).status_code, 409)
        self.cancel_event.side_effect = [TimeoutError(), None, None, None]
        partial = self.client.put(path, json=payload).json()
        pending, = partial["pendingCancellations"]
        self.assertEqual(pending["provider"], "google-calendar")
        self.assertIsNone(pending["meetingId"])
        manual["version"] = partial["version"]
        response = self.client.put(path, json=manual)
        self.assertEqual(response.json()["pendingCancellations"], [])
        self.assertFalse(response.json()["booked"])
        self.assertEqual(self.cancel_event.call_count, 4)
        self.assertEqual(self.cancel_zoom.call_count, 4)
        self.mail.assert_not_called()

    def test_missing_meetings_are_idempotent_but_permission_failures_are_not(self):
        from io import BytesIO
        from urllib.error import HTTPError
        from app.services.zoom_client import delete_meeting
        from app.services.google_calendar_client import delete_event
        from app.utils.json_http import ProviderHTTPError

        for status, body in [(404, b""), (410, b""), (400, b'{"code":3001}')]:
            with patch("app.utils.json_http.urlopen", side_effect=HTTPError("test", status, "", {}, BytesIO(body))):
                delete_meeting("token", meeting_id="1")
        with patch("app.utils.json_http.urlopen", side_effect=HTTPError("test", 410, "", {}, BytesIO())):
            delete_event("token", event_id="event")
        with patch("app.utils.json_http.urlopen", side_effect=HTTPError(
                "test", 400, "", {}, BytesIO(b'{"code":4711,"message":"secret"}'))):
            with self.assertRaises(ProviderHTTPError) as error:
                delete_meeting("token", meeting_id="1")
            self.assertEqual(error.exception.code, 4711)
            self.assertNotIn("secret", str(error.exception))

    def test_availability_and_admin_host_booking(self):
        from app.db.models.recruitment import CandidateModel
        self.mock_providers()
        job = self.create().json()["id"]
        self.mail.reset_mock()
        self.seed(CandidateModel(id="check",job_id=job,job_role="Engineer",candidate_name="Taylor",
            ats_score=80,experience="5 years",suitability=90,status="selected",pipeline_stage="Interview",
            email="candidate@example.com"))
        root = "/api/v1/interviews/loops/"
        self.client.post(root+"prepare")
        path = root+"check"
        suggest = path+"/suggest?version=1"
        response = self.client.post(suggest)
        self.assertEqual(response.status_code,409,response.text)
        self.assertIn("Zoom", response.text)
        self.connect_admin(("zoom",))
        self.assertIn("Google Calendar", self.client.post(suggest).text)
        self.connect_admin(("google-calendar",))
        self.busy.return_value = {"calendars":{"primary":{"errors":[{"reason":"denied"}]}}}
        self.assertEqual(self.client.post(suggest).status_code, 502)
        def busy(token, *, time_min, time_max):
            from datetime import timedelta
            return {"calendars":{"primary":{"busy":[{"start":time_min.isoformat(),
                "end":(time_min+timedelta(hours=1)).isoformat()}]}}}
        self.busy.side_effect = busy
        response = self.client.post(suggest)
        self.assertEqual(response.status_code,200,response.text)
        proposal = response.json()
        self.assertEqual([s["start"] for s in proposal["sessions"]], [4,7,10,13])
        self.meetings.assert_not_called()
        self.mail.assert_not_called()
        payload = dict(version=proposal["version"], sessions=proposal["sessions"], booked=True)
        self.busy.side_effect = None
        self.busy.return_value = {"calendars":{"primary":{"busy":[{"start":proposal["day"]+"T10:00:00+05:30",
                                                                "end":proposal["day"]+"T10:30:00+05:30"}]}}}
        self.assertEqual(self.client.put(path,json=payload).status_code,409)
        self.meetings.assert_not_called()
        self.busy.return_value = {"calendars":{"primary":{"busy":[]}}}
        def send(email, *args):
            if email == "admin@example.com":
                raise RuntimeError("Mail unavailable")
        self.mail.side_effect = send
        response = self.client.put(path,json=payload)
        self.assertEqual(response.status_code,200,response.text)
        self.assertEqual(response.json()["notificationFailures"],["admin@example.com"])
        self.assertEqual(self.mail.call_count,4)
        messages = {call.args[0]:call.args[2].text for call in self.mail.call_args_list}
        for index, slot in enumerate(proposal["sessions"]):
            email = proposal["panel"][slot["row"]]["email"]
            self.assertEqual(self.meetings.call_args_list[index].args[0],"zoom-admin")
            self.assertEqual(self.events.call_args_list[index].args[0],"google-calendar-admin")
            for recipient, text in messages.items():
                self.assertNotIn("private-host-token", text)
                self.assertEqual(f"https://zoom.us/j/{index}" in text,recipient == "admin@example.com")
            self.assertIn("Open assignment", messages[email])
        items = self.client.get("/api/v1/interviews/candidate/check").json()["items"]
        self.assertEqual({i["zoomJoinUrl"] for i in items}, {None})
        self.assertTrue(all(i["zoomAccess"]=="upcoming" for i in items))
        detail = self.client.post("/api/v1/interviews/candidate/check/onsite-plan")
        self.assertEqual(detail.status_code, 200)
        self.assertNotIn("@",detail.text)
        self.assertNotIn("calendarIds",detail.text)
        self.assertEqual(self.edit(job, TEAM[:1]).status_code,409)
        payload.update(version=response.json()["version"],booked=False)
        self.assertEqual(self.client.put(path,json=payload).status_code,409)
        self.cancel_zoom.assert_not_called()
        self.cancel_event.assert_not_called()
        payload["confirmCancellation"] = True
        self.assertEqual(self.client.put(path,json=payload).status_code,200)
        self.assertEqual(self.cancel_zoom.call_count,4)
        self.assertEqual(self.cancel_event.call_count,4)

    def test_booking_emails_timeline_once_to_assigned_recruiter(self):
        self.mock_providers()
        self.connect_admin()
        from app.db.models.recruitment import CandidateModel
        job=self.create([TEAM[0]]).json()["id"]
        self.mail.reset_mock()
        candidate=CandidateModel(id="timeline-candidate",job_id=job,job_role="Engineer",
            candidate_name="Taylor Candidate",ats_score=80,experience="5 years",suitability=90,
            status="selected",pipeline_stage="Interview",email="candidate@example.com")
        self.seed(candidate)
        path="/api/v1/interviews/loops/prepare"
        loop=self.client.post(path,params={"candidateId":candidate.id}).json()["items"][0]
        save_path="/api/v1/interviews/loops/"+candidate.id
        payload={"version":loop["version"],"sessions":loop["sessions"],"booked":True}
        from app.services.connected_accounts import save_grant
        async def optional_calendar():
            async with self.sessions() as db:
                await save_grant(db, "candidate:"+candidate.email, "google-calendar", candidate.email,
                                 {"access_token":"candidate-copy","refresh_token":"offline"})
        asyncio.run(optional_calendar())
        self.events.side_effect = [{"id":"first-event"}, RuntimeError("offline")]
        failed=self.client.put(save_path,json=payload,headers={"Accept":"application/x-ndjson"})
        failure_events = [json.loads(line) for line in failed.iter_lines()]
        self.assertEqual(failure_events[-2]["stage"], "cleanup")
        self.assertIn("Booking failed", failure_events[-1]["detail"])
        self.cancel_zoom.assert_not_called()
        self.cancel_event.assert_called_once_with("google-calendar-admin",event_id="first-event")
        self.mail.assert_not_called()
        self.events.side_effect = None
        self.events.reset_mock()
        paused = self.client.post(path).json()["items"][0]
        self.assertFalse(paused["booked"])
        self.assertEqual(paused["savedZoomIds"], ["0","1","2","3"])
        self.assertNotIn("zoom.us",str(paused))
        self.assertEqual(self.client.put(save_path,json=payload).status_code,409)
        payload.update(version=paused["version"])
        self.meetings.side_effect = AssertionError("Retry must use existing Zoom meetings")
        response=self.client.put(save_path,json=payload,headers={"Accept":"application/x-ndjson"})
        self.assertEqual(response.status_code,200,response.text)
        stream = [json.loads(line) for line in response.iter_lines()]
        self.assertEqual([event["stage"] for event in stream[:-1]],
                         ["availability"] + ["zoom"]*4 + ["calendar"]*4 + ["email"]*3)
        updated = stream[-1]["result"]
        self.assertEqual(updated["notificationFailures"],[])
        self.assertEqual(self.meetings.call_count,4)
        self.cancel_zoom.assert_not_called()
        self.assertEqual(self.events.call_count,4)
        self.assertNotIn("candidate-copy",[c.args[0] for c in self.events.call_args_list])
        self.assertEqual(self.mail.call_count,3)
        recipients = {call.args[0] for call in self.mail.call_args_list}
        self.assertEqual(recipients, {TEAM[0]["email"], candidate.email,"admin@example.com"})
        _,subject,body=self.mail.call_args.args
        body = body.text
        self.assertIn("timeline updated",subject.lower())
        self.assertIn("Taylor Candidate",body)
        self.assertIn("Session 4",body)
        for call in self.mail.call_args_list:
            recipient, subject, invitation = call.args
            for content in (invitation.text, invitation.html):
                self.assertEqual("Reply to this email" in content, recipient == candidate.email)
                self.assertEqual(content.count("Add to Google Calendar"), 4 if recipient == candidate.email else 0)
            if recipient == candidate.email:
                self.assertIn("T033000Z%2F", invitation.text)
                from urllib.parse import parse_qs, urlsplit
                for content in (invitation.html, invitation.text):
                    self.assertNotIn("zoom.us", content)
                    self.assertIn("Open interview room", content)
                links = [line.split(": ",1)[1] for line in invitation.text.splitlines()
                         if line.startswith("Open interview room: ")]
                calendar = [line.split(": ",1)[1] for line in invitation.text.splitlines()
                            if line.startswith("Add to Google Calendar: ")]
                self.assertEqual(len(set(links)), 4)
                self.assertEqual([parse_qs(urlsplit(link).query)["details"][0] for link in calendar], links)
                for link in links:
                    query = parse_qs(urlsplit(link).query)
                    self.assertEqual(query["application"], [candidate.id])
                    self.assertEqual(query["view"], ["interviews"])
                    self.assertTrue(query["session"])
                msg = invitation.message("sender@example.com", recipient, subject)
                self.assertEqual(msg["Reply-To"], msg["From"])
        self.client.put(save_path,json={
            "version":updated["version"],"sessions":updated["sessions"],"booked":True
        })
        self.assertEqual(self.mail.call_count,3)

    def test_busy_time_is_returned_to_planner_and_blocks_booking(self):
        self.mock_providers()
        self.connect_admin()
        from app.db.models.recruitment import CandidateModel, UserModel
        from app.utils.security import hash_password
        self.seed(UserModel(email=TEAM[0]["email"],password_hash=hash_password("recruiter-password"),role="recruiter"))
        job=self.create([TEAM[0]]).json()["id"]
        candidate=CandidateModel(id="busy-candidate",job_id=job,job_role="Engineer",
            candidate_name="Busy Candidate",ats_score=80,experience="5 years",suitability=90,
            status="selected",pipeline_stage="Interview",email="busy@example.com")
        self.seed(candidate)
        path="/api/v1/interviews/loops/prepare"
        loop=self.client.post(path,params={"candidateId":candidate.id}).json()["items"][0]
        slot=loop["sessions"][0]
        start=9*60+slot["start"]*15
        end=start+45
        def clock(value):
            return f"{value//60:02d}:{value%60:02d}"
        recruiter=self.login(TEAM[0]["email"],"recruiter-password")
        block=self.client.post("/api/v1/recruiter-access/availability",headers=recruiter,json={
            "kind":"once","day":loop["day"],"weekday":None,
            "startTime":clock(start),"endTime":clock(end),
            "timezone":"Asia/Kolkata","label":"Personal appointment",
        })
        self.assertEqual(block.status_code,200,block.text)
        refreshed=self.client.post(path,params={"candidateId":candidate.id}).json()
        self.assertTrue(any(row["label"]=="Personal appointment" for row in refreshed["availability"]))
        response=self.client.put("/api/v1/interviews/loops/"+candidate.id,json={
            "version":loop["version"],"sessions":loop["sessions"],"booked":True
        })
        self.assertEqual(response.status_code,409,response.text)

    def test_closing_job_archives_only_candidates_for_that_job(self):
        from app.db.models.recruitment import CandidateModel

        job = self.create().json()
        job_id = job["id"]
        other_job_id = self.create().json()["id"]
        self.seed(
            CandidateModel(
                id="close-candidate",
                job_id=job_id,
                job_role="Engineer",
                candidate_name="Close Candidate",
                ats_score=80,
                experience="5 years",
                suitability=90,
                status="pending",
                pipeline_stage="Interview",
                email="close@example.com",
            ),
            CandidateModel(
                id="keep-candidate",
                job_id=other_job_id,
                job_role="Engineer",
                candidate_name="Keep Candidate",
                ats_score=80,
                experience="5 years",
                suitability=90,
                status="pending",
                pipeline_stage="Screen",
                email="keep@example.com",
            ),
        )

        response = self.edit(job_id, TEAM, is_active=False)

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["archivedCandidateIds"], ["close-candidate"])
        self.assertFalse(response.json()["isActive"])
        self.assertEqual(
            self.client.get(f"{self.url}/public/{job['applySlug']}").status_code,
            404,
        )
        async def read_candidates():
            from app.db.models.recruitment import CandidateModel
            from sqlalchemy import select

            async with self.sessions() as db:
                return {
                    item.id: item.pipeline_stage
                    for item in (await db.scalars(select(CandidateModel))).all()
                }

        stages = asyncio.run(read_candidates())
        self.assertEqual(stages["close-candidate"], "Archived")
        self.assertEqual(stages["keep-candidate"], "Screen")
        reopened = self.edit(job_id, TEAM, is_active=True)
        self.assertEqual(reopened.status_code, 200, reopened.text)
        self.assertTrue(reopened.json()["isActive"])
        self.assertEqual(
            self.client.get(f"{self.url}/public/{job['applySlug']}").status_code,
            200,
        )
        self.assertEqual(asyncio.run(read_candidates())["close-candidate"], "Archived")

    def test_delete_all_archived_candidates_removes_dependents_only(self):
        from app.db.models.recruitment import (
            CandidateModel,
            InterviewLoopModel,
            InterviewReservationModel,
            RecruiterDecisionModel,
            RecruiterQuestionSetModel,
            RoundScoreModel,
        )

        self.seed(
            CandidateModel(
                id="archived-candidate",
                job_role="Engineer",
                candidate_name="Archived Candidate",
                ats_score=80,
                experience="5 years",
                suitability=90,
                status="pending",
                pipeline_stage="Archived",
                email="archived@example.com",
            ),
            CandidateModel(
                id="active-candidate",
                job_role="Engineer",
                candidate_name="Active Candidate",
                ats_score=80,
                experience="5 years",
                suitability=90,
                status="pending",
                pipeline_stage="Screen",
                email="active@example.com",
            ),
            InterviewLoopModel(
                candidate_id="archived-candidate",
                day="2030-01-03",
                sessions=[],
                booked=False,
                version=1,
            ),
            InterviewReservationModel(
                day="2030-01-03",
                interviewer=1,
                quarter=1,
                candidate_id="archived-candidate",
            ),
            RecruiterDecisionModel(
                candidate_id="archived-candidate",
                kind="hr",
                author="admin@example.com",
                content={},
            ),
            RecruiterQuestionSetModel(
                candidate_id="archived-candidate", stage="HR", source_hash="old", questions=[],
            ),
            RoundScoreModel(
                id="archived-score",
                candidate_id="archived-candidate",
                job_id="job-archived",
                round_name="Screen",
                round_index=0,
                correct_answers=1,
                total_questions=1,
                percentage=100,
            ),
        )

        response = self.client.delete("/api/v1/candidates/archive")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["candidateIds"], ["archived-candidate"])
        async def check_remaining():
            from app.db.models.recruitment import (
                CandidateModel,
                InterviewLoopModel,
                RecruiterDecisionModel,
                RoundScoreModel,
            )
            from sqlalchemy import select

            async with self.sessions() as db:
                return (
                    await db.get(CandidateModel, "active-candidate"),
                    await db.get(CandidateModel, "archived-candidate"),
                    await db.get(InterviewLoopModel, "archived-candidate"),
                    await db.get(RecruiterQuestionSetModel, ("archived-candidate", "HR")),
                    await db.scalar(
                        select(RecruiterDecisionModel).where(
                            RecruiterDecisionModel.candidate_id == "archived-candidate"
                        )
                    ),
                    await db.scalar(
                        select(RoundScoreModel).where(
                            RoundScoreModel.candidate_id == "archived-candidate"
                        )
                    ),
                )

        active, archived, loop, questions, decision, score = asyncio.run(check_remaining())
        self.assertIsNotNone(active)
        self.assertIsNone(archived)
        self.assertIsNone(loop)
        self.assertIsNone(questions)
        self.assertIsNone(decision)
        self.assertIsNone(score)

    def test_deleting_job_archives_its_candidates(self):
        from app.db.models.recruitment import CandidateModel

        job = self.create().json()
        other_job = self.create().json()
        self.seed(
            CandidateModel(
                id="deleted-job-candidate",
                job_id=job["id"],
                job_role="Engineer",
                candidate_name="Deleted Job Candidate",
                ats_score=80,
                experience="5 years",
                suitability=90,
                status="pending",
                pipeline_stage="Interview",
                email="deleted-job@example.com",
            ),
            CandidateModel(
                id="other-job-candidate",
                job_id=other_job["id"],
                job_role="Engineer",
                candidate_name="Other Job Candidate",
                ats_score=80,
                experience="5 years",
                suitability=90,
                status="pending",
                pipeline_stage="Screen",
                email="other-job@example.com",
            ),
        )

        response = self.client.delete(f"{self.url}/{job['id']}")

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            response.json()["archivedCandidateIds"],
            ["deleted-job-candidate"],
        )
        self.assertEqual(
            self.client.get(f"{self.url}/public/{job['applySlug']}").status_code,
            404,
        )

        async def read_candidates():
            from app.db.models.recruitment import CandidateModel
            from sqlalchemy import select

            async with self.sessions() as db:
                return {
                    item.id: item.pipeline_stage
                    for item in (await db.scalars(select(CandidateModel))).all()
                }

        stages = asyncio.run(read_candidates())
        self.assertEqual(stages["deleted-job-candidate"], "Archived")
        self.assertEqual(stages["other-job-candidate"], "Screen")
