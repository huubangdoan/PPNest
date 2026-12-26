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

COPY backend/giac90/cc90/cutplan/ /giac90/cutplan/
COPY backend/giac90/cc90/travel/ /giac90/travel/
RUN cd /giac90/cutplan && cargo build --release --locked \
  && cd /giac90/travel && RUSTFLAGS="-C target-cpu=x86-64-v3" cargo build --release --locked

FROM python:3.11-slim-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends libgomp1 libstdc++6 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=node:24-bookworm-slim /usr/local/bin/node /usr/local/bin/node

COPY backend/formcut/tee/requirements.txt /tmp/requirements.txt
COPY backend/giac90/pack/solver/requirements.txt /tmp/giac90-requirements.txt
RUN pip install --no-cache-dir -r /tmp/requirements.txt -r /tmp/giac90-requirements.txt \
  && pip install --no-cache-dir torch==2.16.0 --index-url https://download.pytorch.org/whl/cpu

RUN useradd --create-home --uid 1000 ppnest
COPY --chown=ppnest backend/formcut/ /app/backend/formcut/
COPY --chown=ppnest backend/giac90/cc90/*.py /app/backend/giac90/cc90/
COPY --chown=ppnest backend/giac90/git88/ /app/backend/giac90/git88/
COPY --chown=ppnest backend/giac90/pack/solver/ /app/backend/giac90/pack/solver/
COPY --chown=ppnest --chmod=755 --from=solver /giac90/cutplan/target/release/cutplan /app/backend/giac90/cc90/bin1
COPY --chown=ppnest --chmod=755 --from=solver /giac90/travel/target/release/travel /app/backend/giac90/cc90/bin6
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
