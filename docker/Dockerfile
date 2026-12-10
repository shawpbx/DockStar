# Stage 1: Build the DockStar web dashboard frontend natively on the host build platform
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS frontend-builder
WORKDIR /build
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund --legacy-peer-deps
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

# Stage 2: Debian-based runtime with Python FastAPI + Supervisor (no systemd, no sudo)
FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    MOCK_MODE=false \
    MMDVM_INI_PATH=/etc/mmdvmhost/MMDVM.ini \
    CROSSMODE_INI_PATH=/etc/mmdvmhost/CrossMode.ini \
    MMDVM_LOG_DIR=/var/log/mmdvm \
    SUPERVISOR_PROGRAM=mmdvmhost \
    DOCKSTAR_STATIC_DIR=/app/dist

RUN apt-get update && apt-get install -y --no-install-recommends \
    supervisor \
    curl \
    usbutils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r ./backend/requirements.txt

COPY backend ./backend
COPY --from=frontend-builder /build/dist ./dist
COPY config/MMDVM.ini /etc/mmdvmhost/MMDVM.ini
COPY config/CrossMode.ini /etc/mmdvmhost/CrossMode.ini
COPY docker/supervisord.conf /etc/supervisor/supervisord.conf

RUN mkdir -p /var/log/mmdvm /var/log/supervisor

EXPOSE 8000

CMD ["/usr/bin/supervisord", "-n", "-c", "/etc/supervisor/supervisord.conf"]
