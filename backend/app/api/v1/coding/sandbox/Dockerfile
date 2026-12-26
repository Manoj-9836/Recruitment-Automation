FROM debian:bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends gcc g++ openjdk-17-jdk-headless python3 \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 runner \
    && useradd --system --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin runner

COPY runner.py /runner.py

ENV HOME=/tmp
USER 10001:10001
ENTRYPOINT ["python3", "-I", "/runner.py"]
