"""Shared-network admissions and signed resume handoff."""
import hashlib
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch

import fakeredis.aioredis
import httpx
from fastapi import HTTPException

from app.core import coordination, queue
from app.core.config import get_settings
from app.core.http_guard import HTTPGuard
from app.services import resume_upload


class CampusAdmission(unittest.IsolatedAsyncioTestCase):
    async def test_shared_address_and_duplicate_budgets(self):
        path = "/api/v1/jobs/public/sde/apply"
        for distributed in (False, True):
            settings = SimpleNamespace(distributed=distributed, campus_networks="192.0.2.1/32",
                                       campus_apply_rpm=50)
            client = fakeredis.aioredis.FakeRedis(decode_responses=True)
            self.addAsyncCleanup(client.aclose)
            with patch.object(coordination, "client", client), patch("app.core.http_guard.time.time", return_value=120):
                guard = HTTPGuard(None, settings)
                for i in range(51):
                    headers = {"idempotency-key": f"campus-{i:03}"}
                    self.assertEqual(await guard.allow("192.0.2.1", path, headers), i < 50)
                    if i < 11:
                        self.assertEqual(await guard.allow("192.0.2.2", path, headers), i < 10)
                for i in range(6):
                    self.assertEqual(await guard.allow("192.0.2.1", "/resume-upload", headers), i < 5)

    async def test_private_ticket_requires_matching_job_and_key(self):
        settings = get_settings()
        spec = resume_upload.UploadSpec(size=1200, sha256="f" * 64)
        signed = httpx.Response(200, json={"url": "/object/upload/sign/bucket/file?token=temporary"},
                                request=httpx.Request("POST", "https://storage.example.com"))
        with patch.multiple(settings, direct_resume_uploads=True, supabase_url="https://storage.example.com",
                            supabase_service_role_key="database-only"), \
             patch("httpx.AsyncClient.post", new=AsyncMock(return_value=signed)):
            info = await resume_upload.sign("job", "request", spec)
            self.assertNotIn("database-only", str(info))
            self.assertIn("token=temporary", info["url"])
            cid, url, claims = resume_upload.resolve("job", "request", info["ticket"])
            self.assertIn("/applications/job/" + cid + "/resume-", url)
            self.assertEqual(claims["sha256"], spec.sha256)
            for job, key in [("job", "other"), ("other", "request")]:
                with self.assertRaises(HTTPException):
                    resume_upload.resolve(job, key, info["ticket"])
            with self.assertRaises(HTTPException):
                resume_upload.resolve("job", "request", info["ticket"] + ".bad")
            response = httpx.Response(206, headers={"content-range": "bytes 0-1023/1200"},
                                      content=b"%PDF-" + b"a" * 1019)
            make_client = httpx.AsyncClient
            transport = httpx.MockTransport(lambda request: response)
            with patch("httpx.AsyncClient", side_effect=lambda **kw: make_client(transport=transport, **kw)):
                await resume_upload.verify(url, 1200)
                with self.assertRaises(HTTPException):
                    await resume_upload.verify(url, 1201)

    def test_worker_rejects_swapped_document(self):
        source = {"job": "j", "url": "private", "sha256": hashlib.sha256(b"expected").hexdigest()}
        with patch.object(queue, "read_application_resume", return_value=("resume.pdf", b"%PDF-changed")), \
             patch.object(queue, "extract_text_from_uploaded_document") as extract:
            with self.assertRaises(ValueError):
                queue.extract_resume("candidate", source)
            extract.assert_not_called()
