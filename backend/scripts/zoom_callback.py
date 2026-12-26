"""Local HTTPS callback for Zoom development, bound only to 127.0.0.1.

See backend/INTERVIEW_SETUP.md for local name and certificate setup.
This process has no database access, credentials, or general-purpose proxy routes.
"""
import os
from pathlib import Path
from urllib.parse import urlencode

from fastapi import FastAPI, Query
from fastapi.responses import RedirectResponse

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)
CALLBACK_PATH = "/api/v1/integrations/zoom/redirect"
LOCAL_CALLBACK = "http://localhost:8000" + CALLBACK_PATH


@app.get("/health")
def health():
    return {"service": "hireflow-zoom-callback"}


@app.get(CALLBACK_PATH)
def callback(
    state: str = Query(pattern=r"^[A-Za-z0-9_-]{43}$"),
    code: str = Query(default="", max_length=4096),
):
    # Keep the OAuth code in the original browser. Only HireFlow on localhost
    # can check the HttpOnly cookie and consume the single-use state.
    params = {"state": state}
    if code:
        params["code"] = code
    return RedirectResponse(
        LOCAL_CALLBACK + "?" + urlencode(params),
        status_code=303,
        headers={"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"},
    )


def create_certificate(cert: Path, key: Path):
    """Create a server-only leaf for the local helper, without creating a CA."""
    from datetime import datetime, timedelta, timezone
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    if cert.exists() or key.exists():
        raise FileExistsError("Existing certificate files will not be replaced.")
    cert.parent.mkdir(parents=True, exist_ok=True)
    host = "zoom.hireflow.test"
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, host)])
    now = datetime.now(timezone.utc)
    leaf = (
        x509.CertificateBuilder()
        .subject_name(subject).issuer_name(subject)
        .public_key(private_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=5))
        .not_valid_after(now + timedelta(days=90))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.SubjectAlternativeName([x509.DNSName(host)]), critical=False)
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
        .add_extension(x509.KeyUsage(True, False, True, False, False, False, False, False, False), critical=True)
        .add_extension(x509.SubjectKeyIdentifier.from_public_key(private_key.public_key()), critical=False)
        .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(private_key.public_key()), critical=False)
        .sign(private_key, hashes.SHA256())
    )
    with key.open("xb") as output:
        output.write(private_key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                               serialization.NoEncryption()))
    with cert.open("xb") as output:
        output.write(leaf.public_bytes(serialization.Encoding.PEM))
    # Pin the exact bytes for the calling installer before it requests trust.
    return leaf.fingerprint(hashes.SHA256()).hex()


if __name__ == "__main__":
    import argparse
    import uvicorn

    parser = argparse.ArgumentParser()
    parser.add_argument("--create-certificate", action="store_true")
    args = parser.parse_args()
    cert_dir = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "HireFlow" / "certs"
    cert, key = cert_dir / "zoom.pem", cert_dir / "zoom-key.pem"
    if args.create_certificate:
        print(create_certificate(cert, key))
        raise SystemExit(0)
    if not cert.is_file() or not key.is_file():
        raise SystemExit(f"Missing local HTTPS certificate in {cert_dir}. See backend/INTERVIEW_SETUP.md.")
    print("Local Zoom callback: https://zoom.hireflow.test:8443" + CALLBACK_PATH)
    uvicorn.run(app, host="127.0.0.1", port=8443, access_log=False, proxy_headers=False,
                ssl_certfile=str(cert), ssl_keyfile=str(key))
