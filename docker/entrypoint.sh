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

# Migrate existing MMDVM.ini volumes so modern MMDVM-Host receives [Modem] frequencies & [MQTT]
if [ -f "$CONFIG_DIR/MMDVM.ini" ]; then
  python3 - "$CONFIG_DIR/MMDVM.ini" <<'PYEOF'
import configparser, sys
from pathlib import Path

ini_path = Path(sys.argv[1])
text = ini_path.read_text(encoding="utf-8", errors="replace")
parser = configparser.ConfigParser(interpolation=None)
parser.optionxform = str
parser.read_string(text)

info_rx = parser.get("Info", "RXFrequency", fallback="").strip()
info_tx = parser.get("Info", "TXFrequency", fallback="").strip()
modem_rx = parser.get("Modem", "RXFrequency", fallback="").strip()
modem_tx = parser.get("Modem", "TXFrequency", fallback="").strip()

lines = text.splitlines()
changed = False

if (not modem_rx or modem_rx == "0") and info_rx and info_rx != "0":
    out, in_modem, inserted = [], False, False
    for line in lines:
        stripped = line.strip()
        if stripped.startswith("[") and stripped.endswith("]"):
            if in_modem and not inserted:
                out.append(f"RXFrequency={info_rx}")
                if (not modem_tx or modem_tx == "0") and info_tx and info_tx != "0":
                    out.append(f"TXFrequency={info_tx}")
                inserted = True
            in_modem = stripped[1:-1].strip() == "Modem"
        out.append(line)
    if in_modem and not inserted:
        out.append(f"RXFrequency={info_rx}")
        if (not modem_tx or modem_tx == "0") and info_tx and info_tx != "0":
            out.append(f"TXFrequency={info_tx}")
    lines = out
    changed = True

if not parser.has_section("MQTT"):
    lines.extend(["", "[MQTT]", "Address=127.0.0.1", "Port=1883", "Keepalive=60", "Auth=0", "Name=MMDVMHost"])
    changed = True

if changed:
    ini_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
PYEOF
fi

exec /usr/bin/supervisord -n -c /etc/supervisor/supervisord.conf
