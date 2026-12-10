# Stage 1: Build the DockStar web dashboard frontend natively on the host build platform
FROM --platform=$BUILDPLATFORM node:22-bookworm-slim AS frontend-builder
WORKDIR /build
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund --legacy-peer-deps
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

# Stage 2: Compile MMDVMHost, YSFGateway, P25Gateway, and NXDNGateway for target architecture (amd64 / arm64)
FROM debian:bookworm-slim AS mmdvm-builder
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
RUN mkdir -p /opt/dockstar-defaults /opt/p25gateway/Audio /opt/nxdngateway/Audio

# 1. MMDVMHost
RUN git clone --depth 1 https://github.com/g4klx/MMDVMHost.git \
    && cd MMDVMHost \
    && if grep -q '^GitVersion\.h:' Makefile; then make GitVersion.h; fi \
    && make -j"$(nproc)" \
    && if [ -x ./MMDVMHost ]; then install -m 755 ./MMDVMHost /usr/local/bin/MMDVMHost; \
       elif [ -x ./MMDVM-Host ]; then install -m 755 ./MMDVM-Host /usr/local/bin/MMDVMHost; \
       else echo "MMDVMHost binary not produced" >&2; exit 1; fi

# 2. YSFGateway
RUN git clone --depth 1 https://github.com/g4klx/YSFClients.git \
    && cd YSFClients/YSFGateway \
    && if grep -q '^GitVersion\.h:' Makefile; then make GitVersion.h; fi \
    && make -j"$(nproc)" \
    && if [ -x ./YSFGateway ]; then install -m 755 ./YSFGateway /usr/local/bin/YSFGateway; \
       elif [ -x ./YSF-Gateway ]; then install -m 755 ./YSF-Gateway /usr/local/bin/YSFGateway; \
       else echo "YSFGateway binary not produced" >&2; exit 1; fi \
    && if [ -f ./YSFHosts.txt ]; then cp ./YSFHosts.txt /opt/dockstar-defaults/YSFHosts.txt; fi \
    && if [ -f ./FCSRooms.txt ]; then cp ./FCSRooms.txt /opt/dockstar-defaults/FCSRooms.txt; fi

# 3. P25Gateway
RUN git clone --depth 1 https://github.com/g4klx/P25Clients.git \
    && cd P25Clients/P25Gateway \
    && if grep -q '^GitVersion\.h:' Makefile; then make GitVersion.h; fi \
    && make -j"$(nproc)" \
    && if [ -x ./P25Gateway ]; then install -m 755 ./P25Gateway /usr/local/bin/P25Gateway; \
       elif [ -x ./P25-Gateway ]; then install -m 755 ./P25-Gateway /usr/local/bin/P25Gateway; \
       else echo "P25Gateway binary not produced" >&2; exit 1; fi \
    && if [ -f ./P25Hosts.txt ]; then cp ./P25Hosts.txt /opt/dockstar-defaults/P25Hosts.txt; fi \
    && if [ -d ./Audio ]; then cp -r ./Audio/. /opt/p25gateway/Audio/; fi

# 4. NXDNGateway
RUN git clone --depth 1 https://github.com/g4klx/NXDNClients.git \
    && cd NXDNClients/NXDNGateway \
    && if grep -q '^GitVersion\.h:' Makefile; then make GitVersion.h; fi \
    && make -j"$(nproc)" \
    && if [ -x ./NXDNGateway ]; then install -m 755 ./NXDNGateway /usr/local/bin/NXDNGateway; \
       elif [ -x ./NXDN-Gateway ]; then install -m 755 ./NXDN-Gateway /usr/local/bin/NXDNGateway; \
       else echo "NXDNGateway binary not produced" >&2; exit 1; fi \
    && if [ -f ./NXDNHosts.txt ]; then cp ./NXDNHosts.txt /opt/dockstar-defaults/NXDNHosts.txt; fi \
    && if [ -d ./Audio ]; then cp -r ./Audio/. /opt/nxdngateway/Audio/; fi

# Stage 3: Debian-based runtime with MMDVMHost, YSF/P25/NXDN Gateways, Mosquitto, FastAPI, and Supervisor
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
    mosquitto \
    curl \
    usbutils \
    libmosquitto1 \
    libsamplerate0 \
    libstdc++6 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Compiled MMDVMHost and Digital Voice Gateway binaries
COPY --from=mmdvm-builder /usr/local/bin/MMDVMHost /usr/local/bin/MMDVMHost
COPY --from=mmdvm-builder /usr/local/bin/YSFGateway /usr/local/bin/YSFGateway
COPY --from=mmdvm-builder /usr/local/bin/P25Gateway /usr/local/bin/P25Gateway
COPY --from=mmdvm-builder /usr/local/bin/NXDNGateway /usr/local/bin/NXDNGateway
COPY --from=mmdvm-builder /opt/dockstar-defaults/ /usr/local/share/dockstar/defaults/
COPY --from=mmdvm-builder /opt/p25gateway/Audio/ /usr/local/share/p25gateway/Audio/
COPY --from=mmdvm-builder /opt/nxdngateway/Audio/ /usr/local/share/nxdngateway/Audio/

# Python FastAPI backend & compiled frontend
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r ./backend/requirements.txt

COPY backend ./backend
COPY --from=frontend-builder /build/dist ./dist

# Clean fresh-install default configs (seeded into /etc/mmdvmhost by entrypoint.sh)
COPY config/MMDVM.ini /usr/local/share/dockstar/defaults/MMDVM.ini
COPY config/CrossMode.ini /usr/local/share/dockstar/defaults/CrossMode.ini
COPY config/YSFGateway.ini /usr/local/share/dockstar/defaults/YSFGateway.ini
COPY config/P25Gateway.ini /usr/local/share/dockstar/defaults/P25Gateway.ini
COPY config/NXDNGateway.ini /usr/local/share/dockstar/defaults/NXDNGateway.ini

# Supervisor, loopback MQTT broker, and volume-seeding entrypoint
COPY docker/mosquitto.conf /etc/mosquitto/dockstar-mosquitto.conf
COPY docker/supervisord.conf /etc/supervisor/supervisord.conf
COPY docker/entrypoint.sh /usr/local/bin/dockstar-entrypoint.sh

RUN chmod +x /usr/local/bin/dockstar-entrypoint.sh \
    && mkdir -p /etc/mmdvmhost /var/log/mmdvm /var/log/supervisor

EXPOSE 8000

ENTRYPOINT ["/usr/local/bin/dockstar-entrypoint.sh"]
