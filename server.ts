import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import dotenv from 'dotenv';
import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';

dotenv.config();

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const PORT = Number(process.env.PORT || 3000);
const MOCK_MODE = (process.env.MOCK_MODE ?? 'true').toLowerCase() !== 'false';
const MMDVM_INI_PATH = path.resolve(ROOT_DIR, process.env.MMDVM_INI_PATH || './config/MMDVM.ini');
const CROSSMODE_INI_PATH = path.resolve(ROOT_DIR, process.env.CROSSMODE_INI_PATH || './config/CrossMode.ini');
const MMDVM_LOG_DIR = path.resolve(ROOT_DIR, process.env.MMDVM_LOG_DIR || './logs');
const MMDVM_STDOUT_LOG = process.env.MMDVM_STDOUT_LOG || '/var/log/mmdvm/mmdvmhost-stdout.log';
const rawService = (process.env.MMDVM_SERVICE || 'mmdvmhost.service').trim();
const MMDVM_SERVICE = rawService.endsWith('.service') ? rawService : `${rawService}.service`;

const CALLSIGN_RE = /^[A-Z0-9/-]{3,12}$/;
const UART_PORT_RE = /^\/dev\/[a-zA-Z0-9._:/+-]{1,180}$/;
const SERIAL_DEV_NAME_RE = /^(ttyACM|ttyUSB|ttyAMA)\d+$/;
const HOST_RE = /^[a-zA-Z0-9.-]{1,128}$/;
const ALLOWED_BAUD_RATES = new Set([9600, 19200, 38400, 57600, 115200, 230400, 460800]);
const ALLOWED_ACTIONS = new Set(['start', 'stop', 'restart']);
const ALLOWED_BRIDGES = ['ysf2dmr', 'dmr2ysf', 'ysf2p25', 'ysf2nxdn', 'dmr2nxdn'] as const;
type CrossModeBridgeId = (typeof ALLOWED_BRIDGES)[number];
const ALLOWED_BRIDGE_SET = new Set<string>(ALLOWED_BRIDGES);
const ALLOWED_DIGITAL_MODES = ['dmr', 'ysf', 'dstar', 'p25', 'nxdn'] as const;
type DigitalModeId = (typeof ALLOWED_DIGITAL_MODES)[number];
const ALLOWED_DIGITAL_MODE_SET = new Set<string>(ALLOWED_DIGITAL_MODES);
const YSF_ROOM_RE = /^[A-Za-z0-9._ -]{1,32}$/;
const DSTAR_REFLECTOR_RE = /^(REF|XRF|DCS|XLX)[0-9]{3}[A-Z]$/;
const ALLOWED_SYSTEMD_UNITS = new Set<string>([
  'mmdvmhost.service',
  'ysfgateway.service',
  'p25gateway.service',
  'nxdngateway.service',
  'ysf2dmr.service',
  'dmr2ysf.service',
  'ysf2p25.service',
  'ysf2nxdn.service',
  'dmr2nxdn.service',
]);

if (!ALLOWED_SYSTEMD_UNITS.has(MMDVM_SERVICE)) {
  throw new Error(`Unsupported MMDVM_SERVICE environment value: ${MMDVM_SERVICE}`);
}

// Strict allowlist for inspectable installer, systemd, config & backend files in the UI
const INSPECTABLE_FILES: Record<string, { label: string; language: string; relPath: string }> = {
  'install.sh': { label: 'install.sh', language: 'bash', relPath: 'install.sh' },
  'systemd/dockstar-web.service': {
    label: 'systemd/dockstar-web.service',
    language: 'ini',
    relPath: 'systemd/dockstar-web.service',
  },
  'systemd/mmdvmhost.service': {
    label: 'systemd/mmdvmhost.service',
    language: 'ini',
    relPath: 'systemd/mmdvmhost.service',
  },
  'systemd/ysfgateway.service': {
    label: 'systemd/ysfgateway.service',
    language: 'ini',
    relPath: 'systemd/ysfgateway.service',
  },
  'systemd/p25gateway.service': {
    label: 'systemd/p25gateway.service',
    language: 'ini',
    relPath: 'systemd/p25gateway.service',
  },
  'systemd/nxdngateway.service': {
    label: 'systemd/nxdngateway.service',
    language: 'ini',
    relPath: 'systemd/nxdngateway.service',
  },
  'systemd/dockstar-mosquitto.conf': {
    label: 'systemd/dockstar-mosquitto.conf',
    language: 'text',
    relPath: 'systemd/dockstar-mosquitto.conf',
  },
  'config/MMDVM.ini': { label: 'config/MMDVM.ini', language: 'ini', relPath: 'config/MMDVM.ini' },
  'config/YSFGateway.ini': { label: 'config/YSFGateway.ini', language: 'ini', relPath: 'config/YSFGateway.ini' },
  'config/P25Gateway.ini': { label: 'config/P25Gateway.ini', language: 'ini', relPath: 'config/P25Gateway.ini' },
  'config/NXDNGateway.ini': { label: 'config/NXDNGateway.ini', language: 'ini', relPath: 'config/NXDNGateway.ini' },
  'config/CrossMode.ini': { label: 'config/CrossMode.ini', language: 'ini', relPath: 'config/CrossMode.ini' },
  'backend/main.py': { label: 'backend/main.py', language: 'python', relPath: 'backend/main.py' },
  'backend/mmdvm_parser.py': { label: 'backend/mmdvm_parser.py', language: 'python', relPath: 'backend/mmdvm_parser.py' },
};

export interface HeardEntry {
  id: string;
  timestamp: string;
  mode: string;
  modeGroup: 'DMR' | 'YSF' | 'D-Star' | 'P25' | 'NXDN';
  source: 'RF' | 'Net';
  callsign: string;
  dmrId: string | null;
  target: string;
  duration: number | null;
  ber: number | null;
  packetLoss: number | null;
  status: 'completed' | 'transmitting';
  rawLine: string;
}

// ---------------------------------------------------------------------------
// Authentic MMDVM-YYYY-MM-DD.log Parser (Mirrors backend/mmdvm_parser.py)
// ---------------------------------------------------------------------------
const LOG_PREFIX_RE = /^([A-Z]):\s+(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(.+)$/;

const END_PATTERNS: Array<{ group: HeardEntry['modeGroup']; re: RegExp }> = [
  {
    group: 'DMR',
    re: /^(DMR Slot [12]),\s+received\s+(RF|network)\s+(?:end of voice transmission|voice transmission lost|watchdog has expired)(?:\s+from\s+(.+?)\s+to\s+([^,]+))?(?:,\s*([\d.]+)\s+seconds)?(?:,\s*([\d.]+)%\s+packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i,
  },
  {
    group: 'YSF',
    re: /^(YSF),\s+received\s+(RF|network)\s+(?:end of transmission|data lost)(?:\s+from\s+(.+?)\s+to\s+(.+?))?\s*,\s*([\d.]+)\s+seconds(?:,\s*([\d.]+)%\s+packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i,
  },
  {
    group: 'D-Star',
    re: /^(D-Star),\s+received\s+(RF|network)\s+(?:end of transmission|transmission lost)(?:\s+from\s+(.+?)\s+to\s+(.+?))?\s*,\s*([\d.]+)\s+seconds(?:,\s*([\d.]+)%\s+packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i,
  },
  {
    group: 'P25',
    re: /^(P25),\s+received\s+(RF|network)\s+(?:end of transmission|transmission lost)(?:\s+from\s+(.+?)\s+to\s+([^,]+))?(?:,\s*([\d.]+)\s+seconds)?(?:,\s*([\d.]+)%\s+packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i,
  },
  {
    group: 'NXDN',
    re: /^(NXDN),\s+received\s+(RF|network)\s+(?:end of voice transmission|transmission lost)(?:\s+from\s+(.+?)\s+to\s+([^,]+))?(?:,\s*([\d.]+)\s+seconds)?(?:,\s*([\d.]+)%\s+packet loss)?(?:,\s*BER:\s*([\d.]+)%)?/i,
  },
];

const START_PATTERNS: Array<{ group: HeardEntry['modeGroup']; re: RegExp }> = [
  {
    group: 'DMR',
    re: /^(DMR Slot [12]),\s+received\s+(RF|network)\s+voice header\s+from\s+(.+?)\s+to\s+(.+)$/i,
  },
  {
    group: 'YSF',
    re: /^(YSF),\s+received\s+(RF|network)\s+(?:data|header)\s+from\s+(.+?)\s+to\s+(.+?)(?:\s+at\s+.+)?$/i,
  },
  {
    group: 'D-Star',
    re: /^(D-Star),\s+received\s+(RF|network)\s+header\s+from\s+(.+?)\s+to\s+(.+?)(?:\s+via\s+(\S+))?$/i,
  },
  {
    group: 'P25',
    re: /^(P25),\s+received\s+(RF|network)\s+(?:transmission|voice header)\s+from\s+(.+?)\s+to\s+(.+)$/i,
  },
  {
    group: 'NXDN',
    re: /^(NXDN),\s+received\s+(RF|network)\s+voice header\s+from\s+(.+?)\s+to\s+(.+)$/i,
  },
];

function normalizeCallsign(raw: string): { callsign: string; dmrId: string | null } {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  const parenMatch = cleaned.match(/^([A-Z0-9/-]+)\s*\((\d{6,8})\)$/i);
  if (parenMatch) {
    return { callsign: parenMatch[1].toUpperCase(), dmrId: parenMatch[2] };
  }
  if (/^\d+$/.test(cleaned)) {
    return { callsign: cleaned, dmrId: cleaned };
  }
  return { callsign: cleaned.toUpperCase(), dmrId: null };
}

function parseMmdvmLine(line: string): HeardEntry | null {
  const stripped = line.trim();
  if (!stripped) return null;
  const prefix = stripped.match(LOG_PREFIX_RE);
  if (!prefix) return null;

  const timestamp = prefix[2].split('.')[0];
  const message = prefix[3].trim();
  const id = crypto.createHash('sha1').update(stripped).digest('hex').slice(0, 12);

  for (const { group, re } of END_PATTERNS) {
    const m = message.match(re);
    if (m) {
      const mode = m[1] || group;
      const source: 'RF' | 'Net' = m[2].toLowerCase() === 'rf' ? 'RF' : 'Net';
      const { callsign, dmrId } = normalizeCallsign(m[3] || 'UNKNOWN');
      const target = (m[4] || 'ALL').trim().replace(/\s+/g, ' ');
      const duration = m[5] !== undefined ? Number(m[5]) : null;
      const packetLoss = m[6] !== undefined ? Number(m[6]) : source === 'Net' ? 0.0 : null;
      const ber = m[7] !== undefined ? Number(m[7]) : null;
      return {
        id,
        timestamp,
        mode,
        modeGroup: group,
        source,
        callsign,
        dmrId,
        target,
        duration,
        ber,
        packetLoss,
        status: 'completed',
        rawLine: stripped,
      };
    }
  }

  for (const { group, re } of START_PATTERNS) {
    const m = message.match(re);
    if (m) {
      const mode = m[1] || group;
      const source: 'RF' | 'Net' = m[2].toLowerCase() === 'rf' ? 'RF' : 'Net';
      const { callsign, dmrId } = normalizeCallsign(m[3] || 'UNKNOWN');
      let target = (m[4] || 'ALL').trim().replace(/\s+/g, ' ');
      if (m[5]) {
        target = `${target} (${m[5]})`;
      }
      return {
        id,
        timestamp,
        mode,
        modeGroup: group,
        source,
        callsign,
        dmrId,
        target,
        duration: null,
        ber: null,
        packetLoss: null,
        status: 'transmitting',
        rawLine: stripped,
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// INI Reader & Comment-Preserving Writer
// ---------------------------------------------------------------------------
function parseIniToSections(content: string): Record<string, Record<string, string>> {
  const sections: Record<string, Record<string, string>> = {};
  let current = '';
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[') && line.endsWith(']')) {
      current = line.slice(1, -1).trim();
      if (!sections[current]) sections[current] = {};
      continue;
    }
    const idx = line.indexOf('=');
    if (idx > 0 && current) {
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      sections[current][key] = val;
    }
  }
  return sections;
}

function maskIniSecrets(rawText: string): string {
  return rawText
    .split(/\r?\n/)
    .map((line) => {
      if (/^\s*(?:DMR)?Password\s*=\s*\S+/i.test(line)) {
        const key = line.slice(0, line.indexOf('='));
        return `${key}=••••••••`;
      }
      return line;
    })
    .join('\n');
}

function readConfigFromDisk() {
  if (!fs.existsSync(MMDVM_INI_PATH)) {
    throw new Error(`MMDVM.ini not found at ${MMDVM_INI_PATH}`);
  }
  const rawIni = fs.readFileSync(MMDVM_INI_PATH, 'utf-8');
  const s = parseIniToSections(rawIni);

  const getBool = (sec: string, key: string, fallback = false) => {
    const val = s[sec]?.[key];
    if (val === undefined) return fallback;
    return val === '1' || val.toLowerCase() === 'true';
  };
  const getInt = (sec: string, key: string, fallback = 0) => {
    const parsed = Number.parseInt(s[sec]?.[key] ?? '', 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const getFloat = (sec: string, key: string, fallback = 0) => {
    const parsed = Number.parseFloat(s[sec]?.[key] ?? '');
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const existingPw = (s['DMR Network']?.['Password'] || '').trim();
  const rawType = (s['DMR Network']?.['Type'] || 'Direct').trim();
  const rawDisplay = (s['General']?.['Display'] || 'None').trim();
  const displayMode: 'None' | 'OLED' = rawDisplay.toLowerCase() === 'oled' ? 'OLED' : 'None';

  return {
    iniPath: MMDVM_INI_PATH,
    callsign: s['General']?.['Callsign'] || 'N0CALL',
    dmrId: getInt('General', 'Id', 1234567),
    duplex: getBool('General', 'Duplex', false),
    display: displayMode,
    timeout: getInt('General', 'Timeout', 180),
    rfModeHang: getInt('General', 'RFModeHang', 10),
    rxFrequency: getInt('Modem', 'RXFrequency', 0) || getInt('Info', 'RXFrequency', 430000000),
    txFrequency: getInt('Modem', 'TXFrequency', 0) || getInt('Info', 'TXFrequency', 430000000),
    power: getInt('Info', 'Power', 1),
    latitude: getFloat('Info', 'Latitude', 0),
    longitude: getFloat('Info', 'Longitude', 0),
    height: getInt('Info', 'Height', 0),
    location: s['Info']?.['Location'] || '',
    description: s['Info']?.['Description'] || '',
    dmrColorCode: getInt('DMR', 'ColorCode', 1),
    modes: {
      dmr: getBool('DMR', 'Enable', false),
      ysf: getBool('System Fusion', 'Enable', false),
      dstar: getBool('D-Star', 'Enable', false),
      nxdn: getBool('NXDN', 'Enable', false),
      p25: getBool('P25', 'Enable', false),
      dmrNetwork: getBool('DMR Network', 'Enable', false),
      ysfNetwork: getBool('System Fusion Network', 'Enable', false),
      dstarNetwork: getBool('D-Star Network', 'Enable', false),
      nxdnNetwork: getBool('NXDN Network', 'Enable', false),
      p25Network: getBool('P25 Network', 'Enable', false),
    },
    modem: {
      protocol: (s['Modem']?.['Protocol'] || 'uart').toLowerCase() === 'i2c' ? 'i2c' : 'uart',
      uartPort: s['Modem']?.['UARTPort'] || '/dev/ttyACM0',
      uartSpeed: getInt('Modem', 'UARTSpeed', 115200),
      rxInvert: getBool('Modem', 'RXInvert', false),
      txInvert: getBool('Modem', 'TXInvert', false),
      pttInvert: getBool('Modem', 'PTTInvert', false),
      txDelay: getInt('Modem', 'TXDelay', 100),
      rxOffset: getInt('Modem', 'RXOffset', 0),
      txOffset: getInt('Modem', 'TXOffset', 0),
      dmrDelay: getInt('Modem', 'DMRDelay', 0),
      rxLevel: getInt('Modem', 'RXLevel', 50),
      txLevel: getInt('Modem', 'TXLevel', 50),
      rfLevel: getInt('Modem', 'RFLevel', 100),
    },
    oled: {
      type: Math.max(0, Math.min(6, getInt('OLED', 'Type', 3))),
      brightness: Math.max(0, Math.min(255, getInt('OLED', 'Brightness', 0))),
      invert: getBool('OLED', 'Invert', false),
      scroll: getBool('OLED', 'Scroll', true),
      rotate: getBool('OLED', 'Rotate', false),
      logoScreensaver: getBool('OLED', 'LogoScreensaver', true),
    },
    dmrNetwork: {
      type: rawType.toLowerCase() === 'gateway' ? 'Gateway' : 'Direct',
      remoteAddress: s['DMR Network']?.['RemoteAddress'] || '3102.master.brandmeister.network',
      remotePort: getInt('DMR Network', 'RemotePort', 62031),
      localPort: getInt('DMR Network', 'LocalPort', 62032),
      jitter: getInt('DMR Network', 'Jitter', 360),
      slot1: getBool('DMR Network', 'Slot1', false),
      slot2: getBool('DMR Network', 'Slot2', true),
      hasPassword: existingPw.length > 0,
    },
    rawIni: maskIniSecrets(rawIni),
  };
}

function sanitizeIniString(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .replace(/[\r\n]/g, '')
    .trim()
    .slice(0, maxLen);
}

function validateAndWriteConfig(body: Record<string, unknown>) {
  const callsign = sanitizeIniString(body.callsign, 12).toUpperCase();
  if (!CALLSIGN_RE.test(callsign)) {
    throw new Error('Callsign must be 3-12 characters (A-Z, 0-9, /, -).');
  }
  const dmrId = Number(body.dmrId);
  if (!Number.isInteger(dmrId) || dmrId < 1 || dmrId > 16777215) {
    throw new Error('DMR ID must be an integer between 1 and 16777215.');
  }
  const rxFrequency = Number(body.rxFrequency);
  const txFrequency = Number(body.txFrequency);
  if (!Number.isInteger(rxFrequency) || rxFrequency < 50_000_000 || rxFrequency > 1_300_000_000) {
    throw new Error('RX Frequency must be in Hz between 50,000,000 and 1,300,000,000.');
  }
  if (!Number.isInteger(txFrequency) || txFrequency < 50_000_000 || txFrequency > 1_300_000_000) {
    throw new Error('TX Frequency must be in Hz between 50,000,000 and 1,300,000,000.');
  }
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new Error('Latitude must be between -90 and 90.');
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('Longitude must be between -180 and 180.');
  }
  const timeout = Math.max(0, Math.min(3600, Math.round(Number(body.timeout ?? 180))));
  const rfModeHang = Math.max(0, Math.min(120, Math.round(Number(body.rfModeHang ?? 10))));
  const power = Math.max(0, Math.min(100, Math.round(Number(body.power ?? 1))));
  const height = Math.max(-500, Math.min(10000, Math.round(Number(body.height ?? 0))));
  const dmrColorCode = Math.max(0, Math.min(15, Math.round(Number(body.dmrColorCode ?? 1))));
  const duplex = Boolean(body.duplex);
  const location = sanitizeIniString(body.location, 64);
  const description = sanitizeIniString(body.description, 80);

  const modes = (body.modes && typeof body.modes === 'object' ? body.modes : {}) as Record<string, unknown>;
  const modemRaw = (body.modem && typeof body.modem === 'object' ? body.modem : {}) as Record<string, unknown>;
  const oledRaw = (body.oled && typeof body.oled === 'object' ? body.oled : {}) as Record<string, unknown>;
  const dmrNetRaw = (body.dmrNetwork && typeof body.dmrNetwork === 'object' ? body.dmrNetwork : {}) as Record<string, unknown>;

  const displayMode = String(body.display ?? 'None').trim().toLowerCase() === 'oled' ? 'OLED' : 'None';
  const oledType = Math.max(0, Math.min(6, Math.round(Number(oledRaw.type ?? 3))));
  const oledBrightness = Math.max(0, Math.min(255, Math.round(Number(oledRaw.brightness ?? 0))));

  const protocol = String(modemRaw.protocol ?? 'uart').toLowerCase();
  if (protocol !== 'uart' && protocol !== 'i2c') {
    throw new Error('Modem protocol must be either uart or i2c.');
  }
  const uartPort = sanitizeIniString(modemRaw.uartPort ?? '/dev/ttyACM0', 185);
  if (!UART_PORT_RE.test(uartPort) || uartPort.includes('..')) {
    throw new Error('Modem UART Port must be a valid Linux device path under /dev/ (e.g. /dev/ttyACM0).');
  }
  const uartSpeed = Number(modemRaw.uartSpeed ?? 115200);
  if (!ALLOWED_BAUD_RATES.has(uartSpeed)) {
    throw new Error('Unsupported UART baud rate.');
  }
  const txDelay = Math.max(0, Math.min(1000, Math.round(Number(modemRaw.txDelay ?? 100))));
  const rxOffset = Math.max(-2000, Math.min(2000, Math.round(Number(modemRaw.rxOffset ?? 0))));
  const txOffset = Math.max(-2000, Math.min(2000, Math.round(Number(modemRaw.txOffset ?? 0))));
  const dmrDelay = Math.max(0, Math.min(200, Math.round(Number(modemRaw.dmrDelay ?? 0))));
  const rxLevel = Math.max(0, Math.min(100, Math.round(Number(modemRaw.rxLevel ?? 50))));
  const txLevel = Math.max(0, Math.min(100, Math.round(Number(modemRaw.txLevel ?? 50))));
  const rfLevel = Math.max(0, Math.min(100, Math.round(Number(modemRaw.rfLevel ?? 100))));

  const dmrNetType = String(dmrNetRaw.type ?? 'Direct').toLowerCase() === 'gateway' ? 'Gateway' : 'Direct';
  const remoteAddress = sanitizeIniString(dmrNetRaw.remoteAddress ?? '3102.master.brandmeister.network', 128);
  if (!HOST_RE.test(remoteAddress)) {
    throw new Error('BrandMeister / DMR Network address must be a valid hostname or IPv4 address.');
  }
  const remotePort = Math.max(1, Math.min(65535, Math.round(Number(dmrNetRaw.remotePort ?? 62031))));
  const localPort = Math.max(1, Math.min(65535, Math.round(Number(dmrNetRaw.localPort ?? 62032))));
  const jitter = Math.max(0, Math.min(2000, Math.round(Number(dmrNetRaw.jitter ?? 360))));
  const clearPassword = Boolean(dmrNetRaw.clearPassword);
  const incomingPassword =
    typeof dmrNetRaw.password === 'string'
      ? dmrNetRaw.password.replace(/[\r\n]/g, '').slice(0, 128)
      : '';

  const dmrNetworkUpdates: Record<string, string> = {
    Enable: modes.dmrNetwork ? '1' : '0',
    Type: dmrNetType,
    RemoteAddress: remoteAddress,
    RemotePort: String(remotePort),
    LocalPort: String(localPort),
    Jitter: String(jitter),
    Slot1: dmrNetRaw.slot1 === false ? '0' : '1',
    Slot2: dmrNetRaw.slot2 === false ? '0' : '1',
  };
  if (clearPassword) {
    dmrNetworkUpdates.Password = '';
  } else if (incomingPassword.length > 0) {
    dmrNetworkUpdates.Password = incomingPassword;
  }

  const updates: Record<string, Record<string, string>> = {
    General: {
      Callsign: callsign,
      Id: String(dmrId),
      Duplex: duplex ? '1' : '0',
      Display: displayMode,
      Timeout: String(timeout),
      RFModeHang: String(rfModeHang),
    },
    Info: {
      RXFrequency: String(rxFrequency),
      TXFrequency: String(txFrequency),
      Power: String(power),
      Latitude: latitude.toFixed(4),
      Longitude: longitude.toFixed(4),
      Height: String(height),
      Location: location,
      Description: description,
    },
    Modem: {
      Protocol: protocol,
      UARTPort: uartPort,
      UARTSpeed: String(uartSpeed),
      RXFrequency: String(rxFrequency),
      TXFrequency: String(txFrequency),
      RXInvert: modemRaw.rxInvert ? '1' : '0',
      TXInvert: modemRaw.txInvert ? '1' : '0',
      PTTInvert: modemRaw.pttInvert ? '1' : '0',
      TXDelay: String(txDelay),
      RXOffset: String(rxOffset),
      TXOffset: String(txOffset),
      DMRDelay: String(dmrDelay),
      RXLevel: String(rxLevel),
      TXLevel: String(txLevel),
      RFLevel: String(rfLevel),
    },
    OLED: {
      Type: String(oledType),
      Brightness: String(oledBrightness),
      Invert: oledRaw.invert ? '1' : '0',
      Scroll: oledRaw.scroll === false ? '0' : '1',
      Rotate: oledRaw.rotate ? '1' : '0',
      LogoScreensaver: oledRaw.logoScreensaver === false ? '0' : '1',
    },
    DMR: {
      Enable: modes.dmr ? '1' : '0',
      ColorCode: String(dmrColorCode),
    },
    'System Fusion': { Enable: modes.ysf ? '1' : '0' },
    'D-Star': { Enable: modes.dstar ? '1' : '0' },
    NXDN: { Enable: modes.nxdn ? '1' : '0' },
    P25: { Enable: modes.p25 ? '1' : '0' },
    'DMR Network': dmrNetworkUpdates,
    'System Fusion Network': { Enable: modes.ysfNetwork ? '1' : '0' },
    'D-Star Network': { Enable: modes.dstarNetwork ? '1' : '0' },
    'NXDN Network': { Enable: modes.nxdnNetwork ? '1' : '0' },
    'P25 Network': { Enable: modes.p25Network ? '1' : '0' },
  };

  const lines = fs.readFileSync(MMDVM_INI_PATH, 'utf-8').split(/\r?\n/);
  let currentSection: string | null = null;
  const applied: Record<string, Set<string>> = {};
  for (const sec of Object.keys(updates)) applied[sec] = new Set();
  const output: string[] = [];

  const flushMissing = (sec: string | null) => {
    if (sec && updates[sec]) {
      for (const [k, v] of Object.entries(updates[sec])) {
        if (!applied[sec].has(k)) {
          output.push(`${k}=${v}`);
          applied[sec].add(k);
        }
      }
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      flushMissing(currentSection);
      currentSection = trimmed.slice(1, -1).trim();
      output.push(line);
      continue;
    }
    if (currentSection && updates[currentSection] && line.includes('=') && !trimmed.startsWith('#') && !trimmed.startsWith(';')) {
      const key = line.slice(0, line.indexOf('=')).trim();
      if (key in updates[currentSection]) {
        output.push(`${key}=${updates[currentSection][key]}`);
        applied[currentSection].add(key);
        continue;
      }
    }
    output.push(line);
  }
  flushMissing(currentSection);

  for (const [sec, kv] of Object.entries(updates)) {
    if (applied[sec].size === 0) {
      output.push('', `[${sec}]`);
      for (const [k, v] of Object.entries(kv)) {
        output.push(`${k}=${v}`);
      }
    }
  }

  fs.writeFileSync(MMDVM_INI_PATH, output.join('\n').replace(/\n*$/, '\n'), 'utf-8');
}

// ---------------------------------------------------------------------------
// Cross-Mode Bridge Config & Process Management (CrossMode.ini)
// ---------------------------------------------------------------------------
const mockBridgeRunning: Record<CrossModeBridgeId, boolean> = {
  ysf2dmr: false,
  dmr2ysf: false,
  ysf2p25: false,
  ysf2nxdn: false,
  dmr2nxdn: false,
};

async function querySystemdUnit(unit: string): Promise<{ running: boolean; state: string; rawStatus: string }> {
  if (!ALLOWED_SYSTEMD_UNITS.has(unit)) {
    throw new Error(`Unsupported systemd unit: ${unit}`);
  }
  const { stdout, stderr } = await execFileAsync(
    'systemctl',
    ['show', unit, '--property=ActiveState,SubState', '--no-pager'],
    { timeout: 5000 },
  );
  const raw = (stdout || stderr).trim();
  const props: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) props[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  const activeState = (props.ActiveState || '').toLowerCase();
  const subState = (props.SubState || '').toLowerCase();
  const running = activeState === 'active';
  const state = running
    ? 'RUNNING'
    : activeState === 'inactive' || activeState === 'deactivating' || activeState === 'failed'
      ? 'STOPPED'
      : 'UNKNOWN';
  return {
    running,
    state,
    rawStatus: activeState ? `${activeState} (${subState})` : raw,
  };
}

async function runSystemctlControl(action: 'start' | 'stop' | 'restart', unit: string): Promise<string> {
  if (!ALLOWED_ACTIONS.has(action)) {
    throw new Error('Unsupported systemd action');
  }
  if (!ALLOWED_SYSTEMD_UNITS.has(unit)) {
    throw new Error(`Unsupported systemd unit: ${unit}`);
  }
  const isRoot = typeof process.geteuid === 'function' && process.geteuid() === 0;
  const cmd = isRoot ? 'systemctl' : 'sudo';
  const args = isRoot ? [action, unit] : ['-n', '/usr/bin/systemctl', action, unit];
  const { stdout, stderr } = await execFileAsync(cmd, args, { timeout: 15_000 });
  return (stdout || stderr).trim();
}

async function getBridgeStatus(bridge: CrossModeBridgeId) {
  if (MOCK_MODE) {
    const running = mockBridgeRunning[bridge];
    return { program: bridge, running, state: running ? 'RUNNING' : 'STOPPED' };
  }
  try {
    const result = await querySystemdUnit(`${bridge}.service`);
    return { program: bridge, running: result.running, state: result.state };
  } catch {
    return { program: bridge, running: false, state: 'UNAVAILABLE' };
  }
}

async function controlBridgeService(bridge: CrossModeBridgeId, action: 'start' | 'stop' | 'restart') {
  if (MOCK_MODE) {
    mockBridgeRunning[bridge] = action !== 'stop';
    appendLogLineAndBroadcast(
      `I: ${formatMmdvmTimestamp()} systemctl ${action} ${bridge}.service: ${action === 'stop' ? 'stopped' : 'running'} (MOCK_MODE)`,
    );
    return getBridgeStatus(bridge);
  }
  await runSystemctlControl(action, `${bridge}.service`);
  return getBridgeStatus(bridge);
}

async function readCrossModeFromDisk() {
  if (!fs.existsSync(CROSSMODE_INI_PATH)) {
    throw new Error(`CrossMode.ini not found at ${CROSSMODE_INI_PATH}`);
  }
  const rawIni = fs.readFileSync(CROSSMODE_INI_PATH, 'utf-8');
  const s = parseIniToSections(rawIni);

  const getBool = (sec: string, key: string, fallback = false) => {
    const val = s[sec]?.[key];
    if (val === undefined) return fallback;
    return val === '1' || val.toLowerCase() === 'true';
  };
  const getInt = (sec: string, key: string, fallback = 0) => {
    const parsed = Number.parseInt(s[sec]?.[key] ?? '', 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const processes: Record<string, { program: CrossModeBridgeId; running: boolean; state: string }> = {};
  for (const b of ALLOWED_BRIDGES) {
    processes[b] = await getBridgeStatus(b);
  }

  return {
    iniPath: CROSSMODE_INI_PATH,
    ysf2dmr: {
      enable: getBool('YSF2DMR', 'Enable', false),
      startupDstId: getInt('YSF2DMR', 'StartupDstId', 91),
      startupPC: getBool('YSF2DMR', 'StartupPC', false),
      dmrNetworkAddress: s['YSF2DMR']?.['DMRNetworkAddress'] || '3102.master.brandmeister.network',
      dmrNetworkPort: getInt('YSF2DMR', 'DMRNetworkPort', 62031),
      dmrNetworkLocal: getInt('YSF2DMR', 'DMRNetworkLocal', 62036),
      enableWiresX: getBool('YSF2DMR', 'EnableWiresX', true),
      dropDynamicGroups: getBool('YSF2DMR', 'DropDynamicGroups', true),
      hasPassword: (s['YSF2DMR']?.['DMRPassword'] || '').trim().length > 0,
    },
    dmr2ysf: {
      enable: getBool('DMR2YSF', 'Enable', false),
      defaultTG: getInt('DMR2YSF', 'DefaultTG', 70001),
      ysfStartupHost: s['DMR2YSF']?.['YSFStartupHost'] || '',
      ysfNetworkAddress: s['DMR2YSF']?.['YSFNetworkAddress'] || '127.0.0.1',
      ysfNetworkPort: getInt('DMR2YSF', 'YSFNetworkPort', 42000),
      ysfLocalPort: getInt('DMR2YSF', 'YSFLocalPort', 42013),
    },
    ysf2p25: {
      enable: getBool('YSF2P25', 'Enable', false),
      startupDstId: getInt('YSF2P25', 'StartupDstId', 10200),
      p25NetworkAddress: s['YSF2P25']?.['P25NetworkAddress'] || '127.0.0.1',
      p25NetworkPort: getInt('YSF2P25', 'P25NetworkPort', 42020),
      p25LocalPort: getInt('YSF2P25', 'P25LocalPort', 42014),
    },
    ysf2nxdn: {
      enable: getBool('YSF2NXDN', 'Enable', false),
      startupDstId: getInt('YSF2NXDN', 'StartupDstId', 65000),
      nxdnNetworkAddress: s['YSF2NXDN']?.['NXDNNetworkAddress'] || '127.0.0.1',
      nxdnNetworkPort: getInt('YSF2NXDN', 'NXDNNetworkPort', 14021),
      nxdnLocalPort: getInt('YSF2NXDN', 'NXDNLocalPort', 42015),
    },
    dmr2nxdn: {
      enable: getBool('DMR2NXDN', 'Enable', false),
      defaultTG: getInt('DMR2NXDN', 'DefaultTG', 65000),
      startupDstId: getInt('DMR2NXDN', 'StartupDstId', 65000),
      nxdnNetworkAddress: s['DMR2NXDN']?.['NXDNNetworkAddress'] || '127.0.0.1',
      nxdnNetworkPort: getInt('DMR2NXDN', 'NXDNNetworkPort', 14021),
      nxdnLocalPort: getInt('DMR2NXDN', 'NXDNLocalPort', 14022),
    },
    processes,
    rawIni: maskIniSecrets(rawIni),
  };
}

function validateHost(raw: unknown, label: string): string {
  const cleaned = sanitizeIniString(raw, 128);
  if (!HOST_RE.test(cleaned)) {
    throw new Error(`${label} must be a valid hostname or IPv4 address.`);
  }
  return cleaned;
}

function clampPort(raw: unknown, fallback: number): number {
  const n = Math.round(Number(raw ?? fallback));
  if (!Number.isFinite(n) || n < 1 || n > 65535) return fallback;
  return n;
}

function validateAndWriteCrossMode(body: Record<string, unknown>) {
  const y2d = (body.ysf2dmr || {}) as Record<string, unknown>;
  const d2y = (body.dmr2ysf || {}) as Record<string, unknown>;
  const y2p = (body.ysf2p25 || {}) as Record<string, unknown>;
  const y2n = (body.ysf2nxdn || {}) as Record<string, unknown>;
  const d2n = (body.dmr2nxdn || {}) as Record<string, unknown>;

  const ysf2dmrUpdates: Record<string, string> = {
    Enable: y2d.enable ? '1' : '0',
    StartupDstId: String(Math.max(1, Math.min(16777215, Math.round(Number(y2d.startupDstId ?? 91))))),
    StartupPC: y2d.startupPC ? '1' : '0',
    DMRNetworkAddress: validateHost(y2d.dmrNetworkAddress ?? '3102.master.brandmeister.network', 'YSF2DMR Master address'),
    DMRNetworkPort: String(clampPort(y2d.dmrNetworkPort, 62031)),
    DMRNetworkLocal: String(clampPort(y2d.dmrNetworkLocal, 62036)),
    EnableWiresX: y2d.enableWiresX === false ? '0' : '1',
    DropDynamicGroups: y2d.dropDynamicGroups === false ? '0' : '1',
  };
  if (y2d.clearPassword) {
    ysf2dmrUpdates.DMRPassword = '';
  } else if (typeof y2d.dmrPassword === 'string' && y2d.dmrPassword.length > 0) {
    ysf2dmrUpdates.DMRPassword = y2d.dmrPassword.replace(/[\r\n]/g, '').slice(0, 128);
  }

  const updates: Record<string, Record<string, string>> = {
    YSF2DMR: ysf2dmrUpdates,
    DMR2YSF: {
      Enable: d2y.enable ? '1' : '0',
      DefaultTG: String(Math.max(1, Math.min(16777215, Math.round(Number(d2y.defaultTG ?? 70001))))),
      YSFStartupHost: sanitizeIniString(d2y.ysfStartupHost ?? 'US-AmericaLink', 64),
      YSFNetworkAddress: validateHost(d2y.ysfNetworkAddress ?? 'americalink.ysfreflector.de', 'DMR2YSF Reflector address'),
      YSFNetworkPort: String(clampPort(d2y.ysfNetworkPort, 42000)),
      YSFLocalPort: String(clampPort(d2y.ysfLocalPort, 42013)),
    },
    YSF2P25: {
      Enable: y2p.enable ? '1' : '0',
      StartupDstId: String(Math.max(1, Math.min(65535, Math.round(Number(y2p.startupDstId ?? 10200))))),
      P25NetworkAddress: validateHost(y2p.p25NetworkAddress ?? '127.0.0.1', 'YSF2P25 Gateway address'),
      P25NetworkPort: String(clampPort(y2p.p25NetworkPort, 42020)),
      P25LocalPort: String(clampPort(y2p.p25LocalPort, 42014)),
    },
    YSF2NXDN: {
      Enable: y2n.enable ? '1' : '0',
      StartupDstId: String(Math.max(1, Math.min(65535, Math.round(Number(y2n.startupDstId ?? 65000))))),
      NXDNNetworkAddress: validateHost(y2n.nxdnNetworkAddress ?? '127.0.0.1', 'YSF2NXDN Gateway address'),
      NXDNNetworkPort: String(clampPort(y2n.nxdnNetworkPort, 14021)),
      NXDNLocalPort: String(clampPort(y2n.nxdnLocalPort, 42015)),
    },
    DMR2NXDN: {
      Enable: d2n.enable ? '1' : '0',
      DefaultTG: String(Math.max(1, Math.min(16777215, Math.round(Number(d2n.defaultTG ?? 65000))))),
      StartupDstId: String(Math.max(1, Math.min(65535, Math.round(Number(d2n.startupDstId ?? 65000))))),
      NXDNNetworkAddress: validateHost(d2n.nxdnNetworkAddress ?? '127.0.0.1', 'DMR2NXDN Gateway address'),
      NXDNNetworkPort: String(clampPort(d2n.nxdnNetworkPort, 14021)),
      NXDNLocalPort: String(clampPort(d2n.nxdnLocalPort, 14022)),
    },
  };

  const lines = fs.readFileSync(CROSSMODE_INI_PATH, 'utf-8').split(/\r?\n/);
  let currentSection: string | null = null;
  const applied: Record<string, Set<string>> = {};
  for (const sec of Object.keys(updates)) applied[sec] = new Set();
  const output: string[] = [];

  const flushMissing = (sec: string | null) => {
    if (sec && updates[sec]) {
      for (const [k, v] of Object.entries(updates[sec])) {
        if (!applied[sec].has(k)) {
          output.push(`${k}=${v}`);
          applied[sec].add(k);
        }
      }
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      flushMissing(currentSection);
      currentSection = trimmed.slice(1, -1).trim();
      output.push(line);
      continue;
    }
    if (currentSection && updates[currentSection] && line.includes('=') && !trimmed.startsWith('#') && !trimmed.startsWith(';')) {
      const key = line.slice(0, line.indexOf('=')).trim();
      if (key in updates[currentSection]) {
        output.push(`${key}=${updates[currentSection][key]}`);
        applied[currentSection].add(key);
        continue;
      }
    }
    output.push(line);
  }
  flushMissing(currentSection);

  fs.writeFileSync(CROSSMODE_INI_PATH, output.join('\n').replace(/\n*$/, '\n'), 'utf-8');
  return {
    ysf2dmr: Boolean(y2d.enable),
    dmr2ysf: Boolean(d2y.enable),
    ysf2p25: Boolean(y2p.enable),
    ysf2nxdn: Boolean(y2n.enable),
    dmr2nxdn: Boolean(d2n.enable),
  };
}

// ---------------------------------------------------------------------------
// Digital Mode Talkgroup / Reflector Connections (DMR, YSF, D-Star, P25, NXDN)
// ---------------------------------------------------------------------------
const connectionUpdatedAt: Record<DigitalModeId, string | null> = {
  dmr: null,
  ysf: null,
  dstar: null,
  p25: null,
  nxdn: null,
};

function patchIniFilePreservingComments(
  iniPath: string,
  updates: Record<string, Record<string, string>>,
  createIfMissing = false,
) {
  if (!fs.existsSync(iniPath)) {
    if (!createIfMissing) {
      throw new Error(`Configuration file not found: ${path.basename(iniPath)}`);
    }
    const created: string[] = [];
    for (const [sec, kv] of Object.entries(updates)) {
      created.push(`[${sec}]`);
      for (const [k, v] of Object.entries(kv)) {
        created.push(`${k}=${v}`);
      }
      created.push('');
    }
    fs.writeFileSync(iniPath, created.join('\n'), 'utf-8');
    return;
  }

  const lines = fs.readFileSync(iniPath, 'utf-8').split(/\r?\n/);
  let currentSection: string | null = null;
  const applied: Record<string, Set<string>> = {};
  for (const sec of Object.keys(updates)) applied[sec] = new Set();
  const output: string[] = [];

  const flushMissing = (sec: string | null) => {
    if (sec && updates[sec]) {
      for (const [k, v] of Object.entries(updates[sec])) {
        if (!applied[sec].has(k)) {
          output.push(`${k}=${v}`);
          applied[sec].add(k);
        }
      }
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
      flushMissing(currentSection);
      currentSection = trimmed.slice(1, -1).trim();
      output.push(line);
      continue;
    }
    if (
      currentSection &&
      updates[currentSection] &&
      line.includes('=') &&
      !trimmed.startsWith('#') &&
      !trimmed.startsWith(';')
    ) {
      const key = line.slice(0, line.indexOf('=')).trim();
      if (key in updates[currentSection]) {
        output.push(`${key}=${updates[currentSection][key]}`);
        applied[currentSection].add(key);
        continue;
      }
    }
    output.push(line);
  }
  flushMissing(currentSection);

  for (const [sec, kv] of Object.entries(updates)) {
    if (applied[sec].size === 0) {
      output.push('', `[${sec}]`);
      for (const [k, v] of Object.entries(kv)) {
        output.push(`${k}=${v}`);
      }
    }
  }

  fs.writeFileSync(iniPath, output.join('\n').replace(/\n*$/, '\n'), 'utf-8');
}

function parseDmrOptionsLink(optionsRaw: string): { target: string; slot: 1 | 2 } | null {
  const m = optionsRaw.match(/(?:^|;)\s*TS([12])_1=(\d{1,8})\s*(?:;|$)/i);
  if (!m) return null;
  return {
    slot: m[1] === '1' ? 1 : 2,
    target: m[2],
  };
}

function updateDmrOptionsLink(existingOptions: string, tg: number | null, slot: 1 | 2): string {
  const tokens = existingOptions
    .split(';')
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !/^TS[12]_1=/i.test(t));
  if (tg !== null) {
    tokens.push(`TS${slot}_1=${tg}`);
  }
  return tokens.length > 0 ? `${tokens.join(';')};` : '';
}

async function isUnitRunningSafe(unit: string): Promise<boolean> {
  if (MOCK_MODE) return mockRunning;
  try {
    const result = await querySystemdUnit(unit);
    return result.running;
  } catch {
    return false;
  }
}

async function restartUnitIfAvailable(unit: string): Promise<void> {
  if (MOCK_MODE) return;
  try {
    await runSystemctlControl('restart', unit);
  } catch {
    // Allow saving target even if the gateway service is not installed/running yet
  }
}

async function readModeConnections() {
  const cfgDir = path.dirname(MMDVM_INI_PATH);
  const ysfIniPath = path.join(cfgDir, 'YSFGateway.ini');
  const p25IniPath = path.join(cfgDir, 'P25Gateway.ini');
  const nxdnIniPath = path.join(cfgDir, 'NXDNGateway.ini');
  const dstarIniPath = path.join(cfgDir, 'DStarReflector.ini');

  const readSectionKey = (filePath: string, section: string, key: string): string => {
    if (!fs.existsSync(filePath)) return '';
    const parsed = parseIniToSections(fs.readFileSync(filePath, 'utf-8'));
    return (parsed[section]?.[key] || '').trim();
  };

  const mmdvmSections = fs.existsSync(MMDVM_INI_PATH)
    ? parseIniToSections(fs.readFileSync(MMDVM_INI_PATH, 'utf-8'))
    : {};
  const dmrOptions = (mmdvmSections['DMR Network']?.['Options'] || '').trim();
  const dmrLink = parseDmrOptionsLink(dmrOptions);
  const defaultSlot: 1 | 2 = (mmdvmSections['General']?.['Duplex'] || '0').trim() === '1' ? 1 : 2;

  const ysfTarget = readSectionKey(ysfIniPath, 'Network', 'Startup');
  const p25Target = readSectionKey(p25IniPath, 'Network', 'Startup');
  const nxdnTarget = readSectionKey(nxdnIniPath, 'Network', 'Startup');
  const dstarTarget = readSectionKey(dstarIniPath, 'Network', 'Startup');

  const [mmdvmRunning, ysfRunning, p25Running, nxdnRunning] = await Promise.all([
    isUnitRunningSafe(MMDVM_SERVICE),
    isUnitRunningSafe('ysfgateway.service'),
    isUnitRunningSafe('p25gateway.service'),
    isUnitRunningSafe('nxdngateway.service'),
  ]);

  return {
    modes: {
      dmr: {
        mode: 'dmr' as const,
        label: 'DMR',
        target: dmrLink?.target || '',
        connected: Boolean(dmrLink),
        slot: dmrLink?.slot ?? defaultSlot,
        service: MMDVM_SERVICE,
        serviceRunning: mmdvmRunning,
        configFile: path.basename(MMDVM_INI_PATH),
        updatedAt: connectionUpdatedAt.dmr,
      },
      ysf: {
        mode: 'ysf' as const,
        label: 'YSF',
        target: ysfTarget,
        connected: ysfTarget.length > 0,
        service: 'ysfgateway.service',
        serviceRunning: ysfRunning,
        configFile: 'YSFGateway.ini',
        updatedAt: connectionUpdatedAt.ysf,
      },
      dstar: {
        mode: 'dstar' as const,
        label: 'D-Star',
        target: dstarTarget,
        connected: dstarTarget.length > 0,
        service: MMDVM_SERVICE,
        serviceRunning: mmdvmRunning,
        configFile: 'DStarReflector.ini',
        updatedAt: connectionUpdatedAt.dstar,
      },
      p25: {
        mode: 'p25' as const,
        label: 'P25',
        target: p25Target,
        connected: p25Target.length > 0,
        service: 'p25gateway.service',
        serviceRunning: p25Running,
        configFile: 'P25Gateway.ini',
        updatedAt: connectionUpdatedAt.p25,
      },
      nxdn: {
        mode: 'nxdn' as const,
        label: 'NXDN',
        target: nxdnTarget,
        connected: nxdnTarget.length > 0,
        service: 'nxdngateway.service',
        serviceRunning: nxdnRunning,
        configFile: 'NXDNGateway.ini',
        updatedAt: connectionUpdatedAt.nxdn,
      },
    },
    mockMode: MOCK_MODE,
  };
}

async function applyModeConnection(mode: DigitalModeId, rawTarget: string | null, rawSlot?: unknown) {
  const cfgDir = path.dirname(MMDVM_INI_PATH);
  const ts = formatMmdvmTimestamp();

  if (mode === 'dmr') {
    const slot: 1 | 2 = Number(rawSlot) === 1 ? 1 : 2;
    const mmdvmSections = fs.existsSync(MMDVM_INI_PATH)
      ? parseIniToSections(fs.readFileSync(MMDVM_INI_PATH, 'utf-8'))
      : {};
    const existingOptions = (mmdvmSections['DMR Network']?.['Options'] || '').trim();

    if (rawTarget === null) {
      const nextOptions = updateDmrOptionsLink(existingOptions, null, slot);
      patchIniFilePreservingComments(MMDVM_INI_PATH, { 'DMR Network': { Options: nextOptions } });
      await restartUnitIfAvailable(MMDVM_SERVICE);
      connectionUpdatedAt.dmr = new Date().toISOString();
      if (MOCK_MODE) {
        appendLogLineAndBroadcast(`M: ${ts} DMR Slot ${slot}, unlinked static talkgroup (Options cleared)`);
      }
      return { message: 'Unlinked DMR static talkgroup.' };
    }

    const cleaned = sanitizeIniString(rawTarget, 12);
    if (!/^\d+$/.test(cleaned)) {
      throw new Error('DMR Talkgroup must be a numeric TG ID (1–16777215).');
    }
    const tgNum = Number.parseInt(cleaned, 10);
    if (!Number.isInteger(tgNum) || tgNum < 1 || tgNum > 16777215) {
      throw new Error('DMR Talkgroup must be between 1 and 16777215.');
    }
    const nextOptions = updateDmrOptionsLink(existingOptions, tgNum, slot);
    patchIniFilePreservingComments(MMDVM_INI_PATH, { 'DMR Network': { Options: nextOptions } });
    await restartUnitIfAvailable(MMDVM_SERVICE);
    connectionUpdatedAt.dmr = new Date().toISOString();
    if (MOCK_MODE) {
      appendLogLineAndBroadcast(`M: ${ts} DMR Slot ${slot}, linked static talkgroup TG ${tgNum} via MMDVM.ini`);
    }
    return { message: `Linked DMR Slot ${slot} to TG ${tgNum}.` };
  }

  if (mode === 'ysf') {
    const ysfPath = path.join(cfgDir, 'YSFGateway.ini');
    if (rawTarget === null) {
      patchIniFilePreservingComments(ysfPath, { Network: { Startup: '' } });
      await restartUnitIfAvailable('ysfgateway.service');
      connectionUpdatedAt.ysf = new Date().toISOString();
      if (MOCK_MODE) {
        appendLogLineAndBroadcast(`M: ${ts} YSFGateway, unlinked from YSF reflector`);
      }
      return { message: 'Unlinked YSF reflector.' };
    }
    const room = sanitizeIniString(rawTarget, 32);
    if (!YSF_ROOM_RE.test(room)) {
      throw new Error('YSF room/reflector must be 1–32 characters (letters, digits, spaces, ., _, -).');
    }
    patchIniFilePreservingComments(ysfPath, { Network: { Startup: room } });
    await restartUnitIfAvailable('ysfgateway.service');
    connectionUpdatedAt.ysf = new Date().toISOString();
    if (MOCK_MODE) {
      appendLogLineAndBroadcast(`M: ${ts} YSFGateway, linked to ${room}`);
    }
    return { message: `Linked YSFGateway to ${room}.` };
  }

  if (mode === 'dstar') {
    const dstarPath = path.join(cfgDir, 'DStarReflector.ini');
    if (rawTarget === null) {
      if (fs.existsSync(dstarPath)) {
        patchIniFilePreservingComments(dstarPath, { Network: { Startup: '' } }, true);
      }
      connectionUpdatedAt.dstar = new Date().toISOString();
      if (MOCK_MODE) {
        appendLogLineAndBroadcast(`M: ${ts} D-Star, unlinked reflector`);
      }
      return { message: 'Unlinked D-Star reflector.' };
    }
    const reflector = sanitizeIniString(rawTarget, 10).toUpperCase().replace(/\s+/g, '');
    if (!DSTAR_REFLECTOR_RE.test(reflector)) {
      throw new Error('D-Star reflector must match REF/XRF/DCS/XLX + 3 digits + module letter (e.g. REF030C).');
    }
    patchIniFilePreservingComments(dstarPath, { Network: { Startup: reflector } }, true);
    connectionUpdatedAt.dstar = new Date().toISOString();
    if (MOCK_MODE) {
      appendLogLineAndBroadcast(`M: ${ts} D-Star, linked to reflector ${reflector}`);
    }
    return { message: `Linked D-Star reflector to ${reflector}.` };
  }

  if (mode === 'p25') {
    const p25Path = path.join(cfgDir, 'P25Gateway.ini');
    if (rawTarget === null) {
      patchIniFilePreservingComments(p25Path, { Network: { Startup: '' } });
      await restartUnitIfAvailable('p25gateway.service');
      connectionUpdatedAt.p25 = new Date().toISOString();
      if (MOCK_MODE) {
        appendLogLineAndBroadcast(`M: ${ts} P25Gateway, unlinked from P25 talkgroup`);
      }
      return { message: 'Unlinked P25 talkgroup.' };
    }
    const cleaned = sanitizeIniString(rawTarget, 8);
    if (!/^\d+$/.test(cleaned)) {
      throw new Error('P25 Talkgroup must be a numeric TG ID (1–65535).');
    }
    const tgNum = Number.parseInt(cleaned, 10);
    if (!Number.isInteger(tgNum) || tgNum < 1 || tgNum > 65535) {
      throw new Error('P25 Talkgroup must be between 1 and 65535.');
    }
    patchIniFilePreservingComments(p25Path, { Network: { Startup: String(tgNum) } });
    await restartUnitIfAvailable('p25gateway.service');
    connectionUpdatedAt.p25 = new Date().toISOString();
    if (MOCK_MODE) {
      appendLogLineAndBroadcast(`M: ${ts} P25Gateway, linked to TG ${tgNum}`);
    }
    return { message: `Linked P25Gateway to TG ${tgNum}.` };
  }

  // NXDN
  const nxdnPath = path.join(cfgDir, 'NXDNGateway.ini');
  if (rawTarget === null) {
    patchIniFilePreservingComments(nxdnPath, { Network: { Startup: '' } });
    await restartUnitIfAvailable('nxdngateway.service');
    connectionUpdatedAt.nxdn = new Date().toISOString();
    if (MOCK_MODE) {
      appendLogLineAndBroadcast(`M: ${ts} NXDNGateway, unlinked from NXDN talkgroup`);
    }
    return { message: 'Unlinked NXDN talkgroup.' };
  }
  const cleaned = sanitizeIniString(rawTarget, 8);
  if (!/^\d+$/.test(cleaned)) {
    throw new Error('NXDN Talkgroup must be a numeric TG ID (1–65535).');
  }
  const tgNum = Number.parseInt(cleaned, 10);
  if (!Number.isInteger(tgNum) || tgNum < 1 || tgNum > 65535) {
    throw new Error('NXDN Talkgroup must be between 1 and 65535.');
  }
  patchIniFilePreservingComments(nxdnPath, { Network: { Startup: String(tgNum) } });
  await restartUnitIfAvailable('nxdngateway.service');
  connectionUpdatedAt.nxdn = new Date().toISOString();
  if (MOCK_MODE) {
    appendLogLineAndBroadcast(`M: ${ts} NXDNGateway, linked to TG ${tgNum}`);
  }
  return { message: `Linked NXDNGateway to TG ${tgNum}.` };
}

// ---------------------------------------------------------------------------
// Log File Management, Mock Runtime & SSE Broadcast
// ---------------------------------------------------------------------------
function getTodayLogPath(): string {
  fs.mkdirSync(MMDVM_LOG_DIR, { recursive: true });
  const dateStr = new Date().toISOString().slice(0, 10);
  const dailyPath = path.join(MMDVM_LOG_DIR, `MMDVM-${dateStr}.log`);
  if (fs.existsSync(dailyPath) && fs.statSync(dailyPath).size > 0) {
    return dailyPath;
  }
  if (fs.existsSync(MMDVM_STDOUT_LOG) && fs.statSync(MMDVM_STDOUT_LOG).size > 0) {
    return MMDVM_STDOUT_LOG;
  }
  return dailyPath;
}

function formatMmdvmTimestamp(date = new Date()): string {
  const iso = date.toISOString(); // 2026-12-09T23:00:01.123Z
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}`;
}

let mockRunning = true;
let mockStartedAt = Date.now();
let activeTransmission: HeardEntry | null = null;
const sseClients = new Set<Response>();

function broadcastSse(payload: unknown) {
  const data = `data: ${JSON.stringify(payload)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(data);
    } catch {
      sseClients.delete(client);
    }
  }
}

function appendLogLineAndBroadcast(line: string) {
  const logPath = getTodayLogPath();
  fs.appendFileSync(logPath, `${line}\n`, 'utf-8');
  const parsed = parseMmdvmLine(line);
  if (parsed) {
    if (parsed.status === 'transmitting') {
      activeTransmission = parsed;
    } else if (activeTransmission && activeTransmission.callsign === parsed.callsign) {
      activeTransmission = null;
    }
  }
  broadcastSse({
    type: 'line',
    rawLine: line,
    entry: parsed,
    activeTransmission,
  });
}

function readRecentEntries(limit = 100) {
  const logPath = getTodayLogPath();
  if (!fs.existsSync(logPath)) {
    return { entries: [] as HeardEntry[], rawLines: [] as string[], activeTransmission: null as HeardEntry | null };
  }
  const rawAll = fs.readFileSync(logPath, 'utf-8').split(/\r?\n/).filter(Boolean);
  const entries: HeardEntry[] = [];
  let active: HeardEntry | null = null;

  for (const line of rawAll.slice(-800)) {
    const parsed = parseMmdvmLine(line);
    if (!parsed) continue;
    if (parsed.status === 'transmitting') {
      active = parsed;
    } else {
      entries.push(parsed);
      if (active && active.callsign === parsed.callsign) {
        active = null;
      }
    }
  }
  entries.reverse();
  return {
    entries: entries.slice(0, limit),
    rawLines: rawAll.slice(-150),
    activeTransmission: active ?? activeTransmission,
  };
}

async function getServiceStatus() {
  if (MOCK_MODE) {
    return {
      program: MMDVM_SERVICE,
      state: mockRunning ? 'RUNNING' : 'STOPPED',
      running: mockRunning,
      uptimeSeconds: mockRunning ? Math.floor((Date.now() - mockStartedAt) / 1000) : 0,
      mockMode: true,
      logFile: getTodayLogPath(),
      iniPath: MMDVM_INI_PATH,
      activeTransmission,
    };
  }
  try {
    const result = await querySystemdUnit(MMDVM_SERVICE);
    return {
      program: MMDVM_SERVICE,
      state: result.state,
      running: result.running,
      rawStatus: result.rawStatus,
      mockMode: false,
      logFile: getTodayLogPath(),
      iniPath: MMDVM_INI_PATH,
      activeTransmission,
    };
  } catch {
    return {
      program: MMDVM_SERVICE,
      state: 'UNAVAILABLE',
      running: false,
      rawStatus: 'systemctl not found (set MOCK_MODE=true for local simulation)',
      mockMode: false,
      logFile: getTodayLogPath(),
      iniPath: MMDVM_INI_PATH,
      activeTransmission: null,
    };
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // 1. Service Status
  app.get('/api/status', async (_req: Request, res: Response) => {
    res.json(await getServiceStatus());
  });

  // 2. Recent Last Heard & Raw Log lines
  app.get('/api/logs/recent', (req: Request, res: Response) => {
    const limit = Math.max(1, Math.min(250, Number(req.query.limit) || 100));
    const snapshot = readRecentEntries(limit);
    res.json({
      ...snapshot,
      logFile: getTodayLogPath(),
    });
  });

  // 3. Real-time Server-Sent Events (SSE) Log Stream
  app.get('/api/logs/stream', async (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const snapshot = readRecentEntries(100);
    const status = await getServiceStatus();
    res.write(
      `data: ${JSON.stringify({
        type: 'snapshot',
        entries: snapshot.entries,
        rawLines: snapshot.rawLines,
        activeTransmission: snapshot.activeTransmission,
        status,
      })}\n\n`,
    );

    sseClients.add(res);

    const heartbeat = setInterval(async () => {
      try {
        const currentStatus = await getServiceStatus();
        res.write(`data: ${JSON.stringify({ type: 'heartbeat', status: currentStatus })}\n\n`);
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 8000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  // 4. Read MMDVM.ini
  app.get('/api/config', (_req: Request, res: Response) => {
    try {
      res.json(readConfigFromDisk());
    } catch (err) {
      res.status(404).json({ detail: err instanceof Error ? err.message : 'Unable to read MMDVM.ini' });
    }
  });

  // 5. Write MMDVM.ini
  app.put('/api/config', (req: Request, res: Response) => {
    try {
      validateAndWriteConfig(req.body || {});
      const updated = readConfigFromDisk();
      if (MOCK_MODE) {
        appendLogLineAndBroadcast(
          `I: ${formatMmdvmTimestamp()} Configuration saved to ${path.basename(MMDVM_INI_PATH)} (Callsign=${updated.callsign}, ID=${updated.dmrId})`,
        );
      }
      res.json({ ok: true, config: updated });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Invalid MMDVM.ini configuration' });
    }
  });

  // 5b. Scan attached USB / UART serial modem devices (pure filesystem, no shell commands)
  const readSysfsText = (filePath: string): string | null => {
    try {
      const raw = fs.readFileSync(filePath, 'utf-8').replace(/[\x00-\x1f\x7f]/g, '').trim();
      return raw ? raw.slice(0, 80) : null;
    } catch {
      return null;
    }
  };

  const lookupUsbSysfsMetadata = (devName: string): { manufacturer: string | null; product: string | null } => {
    if (!SERIAL_DEV_NAME_RE.test(devName)) {
      return { manufacturer: null, product: null };
    }
    const sysDevice = path.join('/sys/class/tty', devName, 'device');
    let resolvedSys: string;
    try {
      resolvedSys = fs.realpathSync(sysDevice);
    } catch {
      return { manufacturer: null, product: null };
    }
    const candidates = [path.dirname(resolvedSys), path.dirname(path.dirname(resolvedSys))];
    for (const candidate of candidates) {
      const manufacturer = readSysfsText(path.join(candidate, 'manufacturer'));
      const product = readSysfsText(path.join(candidate, 'product'));
      if (manufacturer || product) {
        return { manufacturer, product };
      }
    }
    return { manufacturer: null, product: null };
  };

  app.get('/api/modem/devices', (_req: Request, res: Response) => {
    const byIdMap = new Map<string, string>();
    const byIdDir = '/dev/serial/by-id';
    let serial0Target: string | null = null;

    try {
      if (fs.existsSync('/dev/serial0')) {
        const resolved = fs.realpathSync('/dev/serial0');
        if (path.dirname(resolved) === '/dev' && SERIAL_DEV_NAME_RE.test(path.basename(resolved))) {
          serial0Target = resolved;
        }
      }
    } catch {
      serial0Target = null;
    }

    try {
      if (fs.existsSync(byIdDir)) {
        for (const name of fs.readdirSync(byIdDir).sort()) {
          const fullById = path.join(byIdDir, name);
          try {
            const resolved = fs.realpathSync(fullById);
            if (path.dirname(resolved) === '/dev' && SERIAL_DEV_NAME_RE.test(path.basename(resolved))) {
              byIdMap.set(resolved, fullById);
            }
          } catch {
            // Skip broken symlinks
          }
        }
      }
    } catch {
      // /dev/serial/by-id unavailable
    }

    const devices: Array<{
      path: string;
      byIdPath: string | null;
      label: string;
      manufacturer: string | null;
      product: string | null;
      accessible: boolean;
      simulated: boolean;
    }> = [];

    try {
      if (fs.existsSync('/dev')) {
        for (const name of fs.readdirSync('/dev').sort()) {
          if (!SERIAL_DEV_NAME_RE.test(name)) continue;
          const devPath = `/dev/${name}`;
          const { manufacturer, product } = lookupUsbSysfsMetadata(name);
          const isPiGpioUart = serial0Target === devPath;
          const byIdPath = byIdMap.get(devPath) ?? (isPiGpioUart ? '/dev/serial0' : null);

          let label: string;
          if (product && manufacturer) {
            label = `${manufacturer} ${product}`;
          } else if (product) {
            label = product;
          } else if (isPiGpioUart) {
            label = `Raspberry Pi GPIO UART (${name} · GPIO 14/15)`;
          } else if (byIdPath) {
            label = path.basename(byIdPath).replace(/^usb-/, '').replace(/_/g, ' ');
          } else if (name === 'ttyAMA10') {
            label = 'Raspberry Pi 5 Debug UART (ttyAMA10 · not GPIO header)';
          } else if (name.startsWith('ttyACM')) {
            label = `USB CDC-ACM Modem (${name})`;
          } else if (name.startsWith('ttyUSB')) {
            label = `USB Serial Adapter (${name})`;
          } else {
            label = `GPIO / UART Serial Device (${name})`;
          }

          let accessible = false;
          try {
            fs.accessSync(devPath, fs.constants.R_OK | fs.constants.W_OK);
            accessible = true;
          } catch {
            accessible = false;
          }

          devices.push({
            path: devPath,
            byIdPath,
            label,
            manufacturer: manufacturer ?? (isPiGpioUart ? 'Raspberry Pi GPIO' : null),
            product: product ?? (isPiGpioUart ? 'PL011 Hardware UART' : null),
            accessible,
            simulated: false,
          });
        }
      }
    } catch {
      // Unable to enumerate /dev
    }

    if (devices.length === 0 && MOCK_MODE) {
      devices.push(
        {
          path: '/dev/ttyACM0',
          byIdPath: '/dev/serial/by-id/usb-STMicroelectronics_MMDVM_HS_ZUMspot-if00',
          label: 'ZUM Radio ZUMspot-USB (Simulated)',
          manufacturer: 'ZUM Radio / STMicroelectronics',
          product: 'ZUMspot-USB ADF7021',
          accessible: true,
          simulated: true,
        },
        {
          path: '/dev/ttyAMA0',
          byIdPath: '/dev/serial0',
          label: 'Raspberry Pi GPIO UART (ttyAMA0 · GPIO 14/15 · Simulated)',
          manufacturer: 'Raspberry Pi GPIO',
          product: 'Generic MMDVM_HS Hat (Simplex / Duplex)',
          accessible: true,
          simulated: true,
        },
      );
    }

    const i2cDevices: Array<{ path: string; accessible: boolean; simulated: boolean }> = [];
    try {
      if (fs.existsSync('/dev')) {
        for (const name of fs.readdirSync('/dev').sort()) {
          if (!/^i2c-\d+$/.test(name)) continue;
          const i2cPath = `/dev/${name}`;
          let accessible = false;
          try {
            fs.accessSync(i2cPath, fs.constants.R_OK | fs.constants.W_OK);
            accessible = true;
          } catch {
            accessible = false;
          }
          i2cDevices.push({ path: i2cPath, accessible, simulated: false });
        }
      }
    } catch {
      // Unable to enumerate /dev/i2c-*
    }

    if (i2cDevices.length === 0 && MOCK_MODE) {
      i2cDevices.push({ path: '/dev/i2c-1', accessible: true, simulated: true });
    }

    res.json({
      devices,
      i2cDevices,
      usbBusMounted: fs.existsSync('/dev/bus/usb'),
      mockMode: MOCK_MODE,
    });
  });

  // 6. Process Control via systemd / systemctl (start / stop / restart)
  app.post('/api/service/:action', async (req: Request, res: Response) => {
    const action = String(req.params.action || '').toLowerCase();
    if (!ALLOWED_ACTIONS.has(action)) {
      res.status(400).json({ detail: 'Unsupported action. Allowed: start, stop, restart.' });
      return;
    }

    if (MOCK_MODE) {
      if (action === 'start') {
        mockRunning = true;
        mockStartedAt = Date.now();
        appendLogLineAndBroadcast(`I: ${formatMmdvmTimestamp()} systemctl start ${MMDVM_SERVICE}: started (MOCK_MODE)`);
      } else if (action === 'stop') {
        mockRunning = false;
        activeTransmission = null;
        appendLogLineAndBroadcast(`I: ${formatMmdvmTimestamp()} systemctl stop ${MMDVM_SERVICE}: stopped (MOCK_MODE)`);
      } else {
        mockRunning = true;
        mockStartedAt = Date.now();
        activeTransmission = null;
        appendLogLineAndBroadcast(`I: ${formatMmdvmTimestamp()} systemctl restart ${MMDVM_SERVICE}: restarted (MOCK_MODE)`);
      }
      const status = await getServiceStatus();
      broadcastSse({ type: 'heartbeat', status });
      res.json({ ok: true, action, status });
      return;
    }

    try {
      const output = await runSystemctlControl(action as 'start' | 'stop' | 'restart', MMDVM_SERVICE);
      const status = await getServiceStatus();
      broadcastSse({ type: 'heartbeat', status });
      res.json({ ok: true, action, output, status });
    } catch (err) {
      res.status(503).json({ detail: err instanceof Error ? err.message : 'systemctl command failed' });
    }
  });

  // 7. Cross-Mode Configuration & Service Control
  app.get('/api/crossmode', async (_req: Request, res: Response) => {
    try {
      res.json(await readCrossModeFromDisk());
    } catch (err) {
      res.status(404).json({ detail: err instanceof Error ? err.message : 'Unable to read CrossMode.ini' });
    }
  });

  app.put('/api/crossmode', async (req: Request, res: Response) => {
    try {
      const desired = validateAndWriteCrossMode(req.body || {});
      if (req.body?.syncServices) {
        for (const bridge of ALLOWED_BRIDGES) {
          await controlBridgeService(bridge, desired[bridge] ? 'restart' : 'stop');
        }
      } else if (MOCK_MODE) {
        appendLogLineAndBroadcast(`I: ${formatMmdvmTimestamp()} Cross-Mode settings saved to CrossMode.ini`);
      }
      res.json({ ok: true, crossmode: await readCrossModeFromDisk() });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Invalid CrossMode.ini configuration' });
    }
  });

  app.post('/api/crossmode/:bridge/:action', async (req: Request, res: Response) => {
    const bridge = String(req.params.bridge || '').toLowerCase();
    const action = String(req.params.action || '').toLowerCase();
    if (!ALLOWED_BRIDGE_SET.has(bridge)) {
      res.status(400).json({ detail: 'Unsupported Cross-Mode bridge.' });
      return;
    }
    if (!ALLOWED_ACTIONS.has(action)) {
      res.status(400).json({ detail: 'Unsupported action. Allowed: start, stop, restart.' });
      return;
    }
    try {
      const processState = await controlBridgeService(
        bridge as CrossModeBridgeId,
        action as 'start' | 'stop' | 'restart',
      );
      res.json({
        ok: true,
        bridge,
        action,
        process: processState,
        crossmode: await readCrossModeFromDisk(),
      });
    } catch (err) {
      res.status(503).json({ detail: err instanceof Error ? err.message : 'Bridge systemctl action failed' });
    }
  });

  // 7b. Digital Mode Talkgroup / Reflector Connections (DMR, YSF, D-Star, P25, NXDN)
  app.get('/api/connections', async (_req: Request, res: Response) => {
    try {
      res.json(await readModeConnections());
    } catch (err) {
      res.status(500).json({ detail: err instanceof Error ? err.message : 'Unable to read mode connections' });
    }
  });

  app.post('/api/connections/:mode', async (req: Request, res: Response) => {
    const mode = String(req.params.mode || '').toLowerCase();
    if (!ALLOWED_DIGITAL_MODE_SET.has(mode)) {
      res.status(400).json({ detail: 'Unsupported digital mode. Allowed: dmr, ysf, dstar, p25, nxdn.' });
      return;
    }
    const target = typeof req.body?.target === 'string' ? req.body.target : String(req.body?.target ?? '');
    if (!target.trim()) {
      res.status(400).json({ detail: 'A talkgroup or reflector target is required.' });
      return;
    }
    try {
      const outcome = await applyModeConnection(mode as DigitalModeId, target, req.body?.slot);
      res.json({ ok: true, message: outcome.message, connections: await readModeConnections() });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Failed to connect talkgroup' });
    }
  });

  app.post('/api/connections/:mode/disconnect', async (req: Request, res: Response) => {
    const mode = String(req.params.mode || '').toLowerCase();
    if (!ALLOWED_DIGITAL_MODE_SET.has(mode)) {
      res.status(400).json({ detail: 'Unsupported digital mode. Allowed: dmr, ysf, dstar, p25, nxdn.' });
      return;
    }
    try {
      const outcome = await applyModeConnection(mode as DigitalModeId, null, req.body?.slot);
      res.json({ ok: true, message: outcome.message, connections: await readModeConnections() });
    } catch (err) {
      res.status(400).json({ detail: err instanceof Error ? err.message : 'Failed to unlink talkgroup' });
    }
  });

  // 8. Safe allowlisted inspection of DockStar installer, systemd, config & backend source files
  app.get('/api/project-files', (_req: Request, res: Response) => {
    const files: Array<{ key: string; label: string; language: string; content: string }> = [];
    for (const [key, meta] of Object.entries(INSPECTABLE_FILES)) {
      const resolved = path.resolve(ROOT_DIR, meta.relPath);
      if (!resolved.startsWith(ROOT_DIR + path.sep)) continue;
      if (fs.existsSync(resolved)) {
        const raw = fs.readFileSync(resolved, 'utf-8');
        files.push({
          key,
          label: meta.label,
          language: meta.language,
          content: key.endsWith('.ini') ? maskIniSecrets(raw) : raw,
        });
      }
    }
    res.json({ files });
  });

  // Mount Vite in dev mode or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DockStar preview server listening on http://0.0.0.0:${PORT} (MOCK_MODE=${MOCK_MODE})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DockStar server:', err);
  process.exit(1);
});
