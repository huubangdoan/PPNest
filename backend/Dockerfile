FROM node:24-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build && npm run build:server

FROM rust:1-bookworm AS solver
WORKDIR /solver
COPY backend/rust/ ./
RUN cargo build --release --locked -p nesting-cli

FROM python:3.11-slim-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends libgomp1 libstdc++6 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=node:24-bookworm-slim /usr/local/bin/node /usr/local/bin/node

COPY backend/formcut/tee/requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt \
  && pip install --no-cache-dir torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu

RUN useradd --create-home --uid 1000 ppnest
COPY --chown=ppnest backend/formcut/ /app/backend/formcut/
COPY --chown=ppnest backend/nesting/ /app/backend/nesting/
COPY --chown=ppnest frontend/formcut/ /app/frontend/formcut/
COPY --chown=ppnest frontend/package.json /app/frontend/package.json
COPY --chown=ppnest --from=frontend /app/frontend/dist/ /app/frontend/dist/
COPY --chown=ppnest --from=frontend /app/frontend/dist-server/ /app/frontend/dist-server/
COPY --from=solver /solver/target/release/nesting-cli /usr/local/bin/nesting-cli
COPY --chmod=755 backend/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN mkdir -p /app/db && chown ppnest /app/db

USER ppnest
ENV NESTING_CLI_BIN=/usr/local/bin/nesting-cli \
  OMP_NUM_THREADS=2 \
  OPENBLAS_NUM_THREADS=1 \
  PORT=8080
EXPOSE 8080
HEALTHCHECK --start-period=60s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/healthz`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["docker-entrypoint.sh"]
