"""Exercise local HTTPS setup without touching Windows DNS or certificate trust."""
import ssl
import tempfile
import unittest
from pathlib import Path

from cryptography import x509
from cryptography.hazmat.primitives import hashes
from fastapi.testclient import TestClient

from scripts.zoom_callback import app, create_certificate


class LocalZoomCallbackTests(unittest.TestCase):
    def test_callback_access_log_hides_query(self):
        import logging
        from app.core.logging import OAuthAccessFilter
        for service in ("zoom", "google-calendar"):
            path = f"/api/v1/integrations/{service}/redirect"
            record = logging.makeLogRecord({"args": ("peer", "GET", path+"?code=test&state=test", "1.1", 200)})
            self.assertTrue(OAuthAccessFilter().filter(record))
            self.assertEqual(record.args[2], path)

    def test_health_and_missing_state(self):
        with TestClient(app) as client:
            self.assertEqual(client.get("/health").json(), {"service": "hireflow-zoom-callback"})
            self.assertEqual(client.get("/api/v1/integrations/zoom/redirect").status_code, 422)

    def test_certificate_matches_local_host_and_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            cert = Path(directory) / "zoom.pem"
            key = Path(directory) / "zoom-key.pem"
            fingerprint = create_certificate(cert, key)
            leaf = x509.load_pem_x509_certificate(cert.read_bytes())
            self.assertEqual(leaf.fingerprint(hashes.SHA256()).hex(), fingerprint)
            self.assertFalse(leaf.extensions.get_extension_for_class(x509.BasicConstraints).value.ca)
            with self.assertRaises(FileExistsError):
                create_certificate(cert, key)

            server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            server.load_cert_chain(cert, key)
            client = ssl.create_default_context(cafile=str(cert))
            incoming, outgoing = ssl.MemoryBIO(), ssl.MemoryBIO()
            server_in, server_out = ssl.MemoryBIO(), ssl.MemoryBIO()
            peer = server.wrap_bio(server_in, server_out, server_side=True)
            browser = client.wrap_bio(incoming, outgoing, server_hostname="zoom.hireflow.test")
            for _ in range(10):
                for side, source, dest in ((browser, outgoing, server_in), (peer, server_out, incoming)):
                    try:
                        side.do_handshake()
                    except ssl.SSLWantReadError:
                        pass
                    dest.write(source.read())
                if browser.version() and peer.version():
                    break
            self.assertTrue(browser.getpeercert())
            self.assertEqual(browser.version(), peer.version())
