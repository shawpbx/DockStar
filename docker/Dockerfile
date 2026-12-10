# Stage 1: Build the DockStar web dashboard frontend natively on the host build platform
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS frontend-builder
WORKDIR /build
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund --legacy-peer-deps
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

# Stage 2: Compile MMDVMHost from g4klx/MMDVMHost for target architecture (amd64 / arm64)
FROM debian:bookworm-slim AS mmdvmhost-builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    ca-certificates \
    git \
    libmosquitto-dev \
    libsamplerate0-dev \
    nlohmann-json3-dev \
    pkg-config \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git clone --depth 1 https://github.com/g4klx/MMDVMHost.git \
    && cd MMDVMHost \
    && make GitVersion.h \
    && make -j"$(nproc)" \
    && if [ -x ./MMDVMHost ]; then install -m 755 ./MMDVMHost /usr/local/bin/MMDVMHost; \
       elif [ -x ./MMDVM-Host ]; then install -m 755 ./MMDVM-Host /usr/local/bin/MMDVMHost; \
       else echo "MMDVMHost binary not produced" >&2; exit 1; fi

# Stage 3: Debian-based runtime with MMDVMHost + Python FastAPI + Supervisor (no systemd, no sudo)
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
    libmosquitto1 \
    libsamplerate0 \
    libstdc++6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=mmdvmhost-builder /usr/local/bin/MMDVMHost /usr/local/bin/MMDVMHost

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r ./backend/requirements.txt

COPY backend ./backend
COPY --from=frontend-builder /build/dist ./dist
COPY config/MMDVM.ini /etc/mmdvmhost/MMDVM.ini
COPY config/CrossMode.ini /etc/mmdvmhost/CrossMode.ini
COPY docker/supervisord.conf /etc/supervisor/supervisord.conf

RUN sed -i 's|^FilePath=.*|FilePath=/var/log/mmdvm|' /etc/mmdvmhost/MMDVM.ini \
    && mkdir -p /var/log/mmdvm /var/log/supervisor

EXPOSE 8000

CMD ["/usr/bin/supervisord", "-n", "-c", "/etc/supervisor/supervisord.conf"]
