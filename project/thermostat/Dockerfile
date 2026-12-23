FROM ghcr.io/astral-sh/uv:0.13.15@sha256:9e1afff0fa28872489c48436636abdb8b81f1a7cb4ad2052e73cb28b834f0027 AS uv
FROM python:3.13-slim-bookworm@sha256:e7eb637a371cde6969075753238611dfda78dc9eeea4b5790708ebf4f1addee7
LABEL org.opencontainers.image.source="https://github.com/zemn-me/monorepo"
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=from=uv,source=/uv,target=/usr/bin/uv \
    uv sync --locked --no-dev --no-build --no-install-project --no-python-downloads --no-cache
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY wifi_probe.py relay.py project/thermostat/
USER 65532:65532
ENTRYPOINT ["/app/.venv/bin/python", "-m", "project.thermostat.relay"]
RUN --network=none --mount=type=bind,source=image_test.py,target=/app/image_test.py \
    /app/.venv/bin/python -m unittest image_test
