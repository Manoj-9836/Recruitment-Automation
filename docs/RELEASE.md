# HireFlow release and recovery

## Before publishing a branch

The original database snapshots, logs and uploaded files have been removed from the index. Copies in earlier commits, existing clones and any previously published artifacts still need incident handling. Revoke exposed grants and rotate affected keys. Restrict access to the repository and any old artifacts, assess candidate data exposure and coordinate any history rewrite with all clone owners. Never publish an old database snapshot as a fixture.

Review source, tests, migrations, model assets, fonts, root and app lockfiles, CI, Docker files and the staged removal of private files together. Run the release file check against the final staged index. It checks filenames and selected credential formats, not all history or binary contents. Rehearse a clean checkout before deployment.

## Local upgrade on Windows

Stop the API. Keep a private database backup outside the repository. From the repository root, use Python 3.13 and Node 24. Create the root virtual environment if needed. Keep existing configuration files. For a new installation configure backend/.env, ai/.env and app/.env from the corresponding examples. Configure a stable random JWT_SECRET_KEY and a separate stable GRANT_KEY before creating invitations or connections. The generated development fallback changes on restart.

~~~powershell
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements.txt
npm ci
npm ci --prefix app
Set-Location backend
python -m alembic upgrade head
python scripts/bootstrap_admin.py
Set-Location ..
npm run hire
~~~

The bootstrap is interactive and only applies if there is no admin. Enter the existing legacy HR email to retain ownership of its connected accounts. Choose a new private password with at least 14 characters. Ordinary HR and TR assignments confer recruiter permissions only. The launch script repeats Alembic safely. If migration 023 detects duplicate scores, stop and reconcile them with an authorized reviewer. No record is selected for deletion automatically.

Keep both the previous JWT and provider secrets available privately until older grants have been migrated or reconnected. For grant key rotation, set PREVIOUS_GRANT_KEY during migration, refresh or reconnect grants, drain encrypted work and check decryption before retiring the old key. If a credential has been exposed, revoke it immediately and reconnect instead.

## Release gates

- Run python backend/scripts/check_release_files.py from the project root after staging. Run the backend suite only on isolated test infrastructure. CI runs SQLite tests, migrates temporary SQLite and PostgreSQL databases twice and checks the full application startup. Run the smoke script only against an empty disposable database. Startup activates mail and assessment workers.
- Build with docker build -f infrastructure/docker/Dockerfile.api -t hireflow-api . from the root. Run python -m alembic upgrade head once as a release step in the image with the target environment. Run the interactive bootstrap only when needed. Use a direct PostgreSQL connection supporting session advisory locks. Back up before upgrading and rehearse restoring a database and matching prior image.
- Set APP_ENV=production, DEBUG=false, DATABASE_URL with the postgresql+asyncpg scheme, JWT_SECRET_KEY, GRANT_KEY, explicit CORS_ORIGINS, FRONTEND_BASE_URL, CANDIDATE_PORTAL_URL, BACKEND_BASE_URL and TRUSTED_HOSTS. Include 127.0.0.1 for the container health probe. Generate independent keys using a cryptographic generator and inject secrets through the deployment secret store. Configure the server SMTP profile, OPENROUTER_API_KEY and Google and Zoom OAuth credentials. Register HTTPS callback URLs at both providers. Connect the admin account and test real calendar permissions and Zoom policies in a staging tenant.
- Keep the Supabase application bucket private, restrict service credentials to the API and verify anonymous reads are denied for existing documents. Otherwise mount private persistent storage at /srv/backend/uploads writable by UID 10001. Never expose the storage directory directly. Serve public job descriptions only through the intended route. Reconcile orphaned objects against database references before removal.
- Build app with VITE_API_BASE_URL=/api/v1 and serve app/dist behind TLS. Proxy /api/v1 and /uploads to the API, enable WebSocket upgrades and disable buffering for booking progress. Limit incoming bodies to 32 MiB, set trusted proxy addresses explicitly and enforce client and account limits at ingress. Exclude query strings, Authorization, OAuth payloads and personal data from proxy logs. Check /health and /ready separately.
- By default, run one API process with embedded workers. Production guards local room ownership with a PostgreSQL advisory lock. Drain calls before replacing an instance. For shared admission, signaling, quotas and separate workers, follow the [scaling runbook](SCALING.md).
- The API image does not include a Docker daemon or host socket. Provision and verify an isolated compiled-code runner before offering C, C++ or Java. See [sandbox setup](../backend/app/api/v1/coding/sandbox/README.md). Test camera, microphone, coding, Zoom and calendar flows on the target devices.
- Before releasing, send a synthetic invitation in staging, book and reopen a timeline, and confirm delivery and cancellation in both provider consoles. Do not use real candidate addresses in test runs.

## Recovery and monitoring

Monitor request IDs, error rates, database connections, storage failures, queue age and grouped work_items counts by kind. Alert on stale application/screen leases, mail_failed, mail_sending, failed recruiter notices, and interrupted bookings. Only look up personal details in authorized tools.

An unclaimed mail item is recoverable after two minutes. A mail_sending item may already have been delivered. Check SMTP evidence before any retry. Resolve failed recruiter notices from the role delivery panel. For failed candidate setup, retry authorization. Do not automatically replay ambiguous handoffs or rebook a timeline to resend an email. Reconcile missing timeline notices with the recipients through the authorized mail channel. Expire stale receipts and failed-delivery records under the organization's retention policy.

After a booking interruption, wait five minutes and check Zoom and Google Calendar for uncertain creates or deletes. Resolve any untracked remote resources before confirming recovery in the planner. A retained Zoom ID can be reused. Retry pending cancellations only. Never treat a timeout as proof a resource was deleted.

A failed AI analysis requires review. A verified low ATS result still follows the configured archive workflow. Enforce spending limits on the provider account. Distributed admission counts requests and estimates token use across instances. It cannot measure billed tokens.
