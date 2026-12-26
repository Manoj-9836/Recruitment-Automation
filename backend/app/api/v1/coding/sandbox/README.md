# Compiled-language sandbox

The backend runs C, C++, and Java submissions in short-lived Docker containers. Build the runner image from the repository root:

```powershell
docker build -t recruitment-code-runner:latest -f backend/app/api/v1/coding/sandbox/Dockerfile backend/app/api/v1/coding/sandbox
```

The backend host must have access to a running Docker Engine and the built image. Set `CODE_SANDBOX_IMAGE` if the image uses a different tag. Compiled code is built once per evaluation and run against each test input in that sandbox. Python and JavaScript continue to use their existing restricted interpreters.

Each container runs without network access, as an unprivileged user, with a read-only root filesystem, a temporary working directory, and CPU, memory, process, file, and time limits. Do not mount the Docker socket into candidate-facing containers or expose Docker access to candidates. Access to the Docker daemon is highly privileged; use a dedicated backend host/daemon for this runner.
