# HireFlow scaling and recovery

Keep a single database writer. A stage transition, assessment submission, job publication or reservation must have one authoritative result. Use replicas for reporting only. The API and workers use the same image. The coding runner belongs on isolated compute.

```text
Browser -- TLS --> edge ----> cached versioned frontend assets
                    |
             API and WebSockets
                    |
               API replicas ---- Redis for shared limits, short dashboard cache and signaling
                 |    |   |----- private HTTPS code runners
                 |    |--------- reporting replica (optional)
                 |-------------- PostgreSQL writer, work_items and change feed
                 |                         |
                 |              +----------+----------+
                 |              |          |          |
                 |          analysis    delivery    booking
                 |              |          |          |
                 |           models       SMTP    Zoom / Calendar
                 +--------------+---- shared document storage
Browser <------ direct WebRTC or TURN media ------> Browser
```

## 1. Upgrade a single installation

1. Stop producers, drain in-flight bookings and stop consumers. Back up the database, grant keys and stored documents. Rehearse the restore using the prior image. Check [release requirements](RELEASE.md), including duplicate scores on pre-023 installations.
2. Install `backend/requirements.txt`. From `backend`, run `python -m alembic upgrade head` **once per database**. Revision `024_scaling` adds candidate revisions, job and queue timestamps, change triggers and indexes. Index creation can block writes, so budget a maintenance window. Historical job creation dates remain unknown. Startup rejects an incompatible schema.
3. Use stable, independent `JWT_SECRET_KEY` and `GRANT_KEY` even on a persistent development install. Leave `DISTRIBUTED=false` and `EMBEDDED_WORKERS=true` for one API process with embedded consumers. In production the API retains a dedicated PostgreSQL connection for its session advisory lock. Avoid transaction pooling on this path.
4. Deploy the backend before the new frontend. Verify `/health`, `/ready`, `/worker-health` and the authenticated `/api/v1/dashboard/operations`. Exercise an application, stage change, role publication and cancellation on synthetic data. Never run test scripts against a real installation.

### Client compatibility

- List requests use `limit` and `after`. Continue with `nextCursor` until null. The cap is 500. Candidates also accept `job_id`, `stage`, `search` and `compact`. Full details are available at `/api/v1/candidates/{id}/detail`. For a consistent HR view, obtain the initial `/api/v1/candidates/changes` cursor **before** loading the pages. Replay changes, honor deletes and drain while `more` is true. Refresh from scratch after extended offline periods or a restore. Long PostgreSQL transactions delay the change watermark.
- The HR dashboard reads the compact index once, then opens an authenticated `GET /api/v1/candidates/stream?cursor=...`. Each newline-delimited JSON record contains a batch of changes and a safe reconnect cursor. The server drains the backlog and pushes new commits. On reconnect use the last complete record's cursor. Candidate accounts omit the cursor and only receive their own authorized applications.
- Forward the Authorization header and disable response buffering and caching for the stream. Allow idle timeouts longer than the 20-second blank-line heartbeat. The heartbeat does not query the database.
- SQLite delivers notifications within one process. Use the embedded worker there. PostgreSQL uses transactional `NOTIFY` from the API and workers and one dedicated `LISTEN` connection per API process. Budget a pool slot for this connection and use session pooling or a direct database connection. Restart all worker processes when deploying the stream. The journal remains the source for catching up after a disconnect.
- Send the server revision as `expectedRevision` for stage changes and offers. On 409 reload the record and resolve competing edits before retrying. Application receipts use `Idempotency-Key`. Keep a key stable across retries of the same form.
- For job creation or booking, send `Prefer: respond-async` and an `Idempotency-Key`. A 202 acknowledges work. Poll `/api/v1/jobs/operations/{operation}` as the submitting admin. A timeout leaves the outcome unknown. Check the timeline or role and retry with the same key. Changed inputs require a fresh key. The frontend requests queued job publication. Build with `VITE_DURABLE_BOOKING=true` to use queued booking. Synchronous job creation and the existing booking progress stream remain available.

### Campus intake

Configure `CAMPUS_NETWORKS` with the verified public egress IPs or CIDRs of participating institutions. Only trust forwarding headers from your ingress. The server uses the resolved peer IP. Normal traffic retains the 10-per-minute application limit. A recognized address with an 8–128 character idempotency key gets `CAMPUS_APPLY_RPM` submissions per minute (default 120), plus a five-per-minute retry limit for each key. Signing and application requests have independent budgets. Use distributed mode for shared limits across replicas.

The web form sends `Prefer: respond-async`. The API validates PDF size and signature, stores the resume, then atomically saves the candidate, receipt and work record. A worker reads the private object, checks its SHA-256 digest and extracts the text before evaluation. Unreadable submissions are marked for review as `analysis_failed`. Older multipart clients without this preference keep inline text validation. Set `RESUME_PARALLELISM` to bound extraction concurrency per process. PostgreSQL uses a shared job lock during acceptance so applications can overlap while role closure waits. Queue capacity checks still serialize briefly. File-backed SQLite remains a single-writer development option.

For optional [Supabase signed uploads](https://supabase.com/docs/reference/javascript/storage-from-createsigneduploadurl), restrict the private application bucket to the allowed content types and 8 MiB per file. Allow browser PUT and range reads by the backend. Set `DIRECT_RESUME_UPLOADS=true` on the backend and `VITE_DIRECT_RESUME_UPLOAD=true` at frontend build time. The server issues a single-object upload URL and a 15-minute application ticket bound to the job, submission key, file digest and size. Never log signed URLs. Leave both off for local disk storage. Reconcile unclaimed uploads with live objects and pending work before removing any files.

The admin operations endpoint includes per-process application status counts and response latency percentiles for the latest 1,000 requests. Worker queue latency samples are local to dispatchers. Aggregate `application_dispatch` age logs across external workers. Watch overdue work, HTTP 429/503 rates and database pool saturation.

#### Retained load test

Use an offline local development database with revision 024 and one active role. Back it up before running. The [test script](../backend/scripts/campus_load.py) makes 50 simultaneous multipart POSTs over loopback. It retains all rows and PDFs, labels each candidate as a campus test, disables embedded consumers and blocks outbound SMTP and non-loopback connections in that process. It runs real extraction and queue handling with a synthetic score equal to the role cutoff. The supplied address is reused for all 50 records. After the run, normal admin actions on these candidates can send real mail. Keep them out of actual recruiting workflows.

```sh
python backend/scripts/campus_load.py --database backend/recruitment.db --uploads backend/uploads --job JOB_ID --email TEST_ADDRESS
```

Each invocation creates another cohort. Reports in `.tmp/campus-<run>/` record the queue, response timings and file digests. Client latency includes the wait for every request to arrive at the synchronization barrier.

## 2. Separate processing and reporting

Set `EMBEDDED_WORKERS=false` on the API only after providing external consumers. Run `python -m app.worker` from the backend directory with the repository and backend on PYTHONPATH. All processes must see the same database, keys, provider configuration and uploads. For multiple machines, configure Supabase with separate public JD and private application buckets. Migrate existing local objects and references before retiring a local volume. Verify an authorized download for a historical and a new application.

| Worker pool | WORKER_KINDS | Initial WORKER_CONCURRENCY |
| --- | --- | ---: |
| Analysis | application,screen,publish | 3 |
| Delivery and housekeeping | mail,decision | 2 |
| Scheduling | booking | 2 |

Start with one process covering every kind on a small installation. Scale separate pools based on overdue work, external limits and database headroom. The decision loop runs independently. Delivery also recovers pending notices and prunes expired setup and OAuth records, old receipts, completed operations and change rows in bounded batches. Set `RETENTION_DAYS` longer than the longest supported retry and offline window. Keep unresolved handoffs, score history and hiring decisions for explicit review. Reconcile staged files from failed uploads or conflicting edits against live references and pending operations before removing any objects.

Configure `REPORTING_DATABASE_URL` with a read-only PostgreSQL replica to divert dashboard queries. The dashboard can lag by replica delay plus the 15-second Redis cache. Authentication, change feeds, operations, reservations and writes stay on the primary. Unset the reporting URL and restart the API to move reports back if the replica is unhealthy.

Budget primary connections as the sum of processes times `DB_POOL_SIZE + DB_OVERFLOW`. Include rolling surge, migration and monitoring headroom. The example maximum of six API and six worker pods allows 84 primary connections before surge. Four extra rollout pods can add 28. Allow a separate replica budget. Reduce limits first if the database cannot sustain that total. Alert on pool wait time and query cancellations.

## 3. Run multiple API replicas

- Configure PostgreSQL failover and point-in-time recovery. Use a protected Redis service supporting transactions, WATCH and pub/sub. Configure `DISTRIBUTED=true`, an explicit `REDIS_URL`, shared Supabase and the same `COORDINATION_PREFIX` across one installation. Use separate prefixes for other environments. Keep Redis private, encrypted and monitored for eviction. Loss of Redis fails readiness and distributed admission. Reconnect rooms after recovery. Do not start an uncoordinated fallback replica.
- Set `PROVIDER_RPM` and `PROVIDER_TOKEN_BUDGET` below account allowances. These are shared per-minute admission estimates, including provider retries. Keep billing limits on the provider. Configure comma-separated `TURN_URLS` and the matching `TURN_SECRET` for networks requiring relay. Signaling uses ephemeral Redis pub/sub with per-participant leases. Media travels directly or through TURN. Drain live sessions before replacing pods.
- On dedicated private runner hosts deploy `python -m uvicorn app.runner:app` behind private TLS. Use isolated runtime configuration with a dedicated `SANDBOX_SECRET` of at least 32 random characters and no production database, mail, OAuth or grant credentials. Only the API and analysis workers should reach it. Set their `SANDBOX_URL` to the HTTPS service root and configure the same secret. Disable outbound access from execution sandboxes. Follow [compiled runtime setup](../backend/app/api/v1/coding/sandbox/README.md) on the isolated hosts. Never mount a Docker socket on application pods. Verify supported languages and overload responses before routing traffic.
- Keep static assets on the CDN. Forward WebSocket upgrades, disable progress buffering and set appropriate upload and idle timeouts. Restrict direct access to pods. Configure `FORWARDED_ALLOW_IPS` with trusted ingress addresses only and preserve client IPs at the edge. Include `127.0.0.1` in `TRUSTED_HOSTS` for probes. Disable access logging of query parameters and credentials.

### Kubernetes deployment

The [Kustomize base](../infrastructure/scale/kustomization.yaml) describes an internal service, API autoscaling, disruption budgets and independent replicated workers. Supply a namespace, ingress with TLS, metrics server, managed dependencies and a secret named `hireflow-runtime` with the production settings from the release guide. The example registry is intentionally invalid. Set the image to the tested release digest in a private overlay. Do not store credentials in the base. Migrate in a separate one-off release step before rolling out pods.

```sh
kubectl kustomize infrastructure/scale
kubectl diff -k path/to/private-overlay
kubectl apply -k path/to/private-overlay
kubectl rollout status deployment/hireflow-api
```

Validate two participants connected through different pods, a lost worker lease, repeated submissions, a saturated runner, stopped delivery workers, Redis failover and an unavailable replica. Measure p50/p95/p99 latency, queue age, connection utilization, provider errors, throughput and storage growth at representative loads before raising replica or quota limits. A replica count alone establishes no capacity guarantee.

### Optional queue autoscaling

Use [the autoscaling overlay](../infrastructure/scale-autoscale/kustomization.yaml) instead of the base when [KEDA's PostgreSQL scaler](https://keda.sh/docs/2.18/scalers/postgresql/) is installed. Create a namespace-local secret named `hireflow-scaler` with a `connection` field containing a PostgreSQL connection string with TLS and read-only access to the work table's kind and due columns. The scaler targets ten due analysis tasks per replica with two to eight pods, a 15-second polling interval and conservative scale-down. CPU-based API scaling is independent. At six API, eight analysis, two delivery and two booking pods, reserve up to 126 primary connections plus rollout, scaler and monitoring headroom. Tune per-process pool sizes and shared provider quotas before raising these ceilings.

### Data placement

Keep one authoritative recruitment dataset while reservations and candidate identities span jobs. Separate large documents in object storage. If change history dominates maintenance, range-partition the journal by UTC creation month with a default partition, a shared sequence and a composite primary key including the partition key. Retain the transaction and sequence index on every partition. Backfill, verify replay parity and switch under a short write pause before expiring complete partitions. The current migration uses indexed retention to avoid partition fan-out on small installations.

Only split the primary when measurements justify the additional coordination. First introduce explicit organization ownership and verify it on every entity and job. Route complete organizations to a shard with colocated assessments, reservations, offers and work items. Keep a unique routing directory for identities and any shared calendar resources. Reject cross-shard bookings until a shared reservation authority exists. Aggregate reporting asynchronously. The current schema has no organization boundary, so splitting records by job would compromise conflict checks.

## Recovery

- The application queue uses renewable 15-minute leases. Infrastructure errors back off and eventually become `dead_*` rows. Inspect queue counts, age and error logs before resubmitting. Do not blindly replay an interrupted SMTP, Zoom or Calendar call. Check remote state and reconcile ambiguous operations using the workflow in [RELEASE.md](RELEASE.md).
- Check `/health` for process liveness and `/ready` for dependencies. External worker mode reports `external` on `/worker-health`. Monitor consumer processes and overdue work separately. Alert on long transactions, expired leases, failed deliveries, dead work and repeatedly rising backlog.
- To roll back infrastructure first drain operations and live calls. Restore one consumer of each kind, then a single API with local coordination if necessary. Preserve keys and storage. For schema rollback stop writers, reconcile remote side effects, restore the compatible backup and prior image together, rotate the cache prefix and force a fresh client hydration. Downgrading the migration destroys the change journal.
