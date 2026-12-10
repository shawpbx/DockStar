#!/bin/sh
set -eu

CONFIG_DIR="/etc/mmdvmhost"
DEFAULTS_DIR="/usr/local/share/dockstar/defaults"
LOG_DIR="/var/log/mmdvm"
SUPERVISOR_LOG_DIR="/var/log/supervisor"

mkdir -p "$CONFIG_DIR" "$LOG_DIR" "$SUPERVISOR_LOG_DIR"

# Seed clean default INI and host files into fresh/empty volumes without overwriting user edits
if [ -d "$DEFAULTS_DIR" ]; then
  for src in "$DEFAULTS_DIR"/*; do
    [ -f "$src" ] || continue
    base="$(basename "$src")"
    if [ ! -f "$CONFIG_DIR/$base" ]; then
      cp "$src" "$CONFIG_DIR/$base"
    fi
  done
fi

# Ensure optional lookup and local host files exist so gateways never fail on missing paths
for file in \
  DMRIds.dat \
  NXDN.csv \
  YSFHosts.txt \
  FCSRooms.txt \
  P25Hosts.txt \
  P25HostsLocal.txt \
  NXDNHosts.txt \
  NXDNHostsLocal.txt
do
  if [ ! -f "$CONFIG_DIR/$file" ]; then
    touch "$CONFIG_DIR/$file"
  fi
done

exec /usr/bin/supervisord -n -c /etc/supervisor/supervisord.conf
