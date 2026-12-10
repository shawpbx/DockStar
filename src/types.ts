export type ModeGroup = 'DMR' | 'YSF' | 'D-Star' | 'P25' | 'NXDN';

export type DigitalModeId = 'dmr' | 'ysf' | 'dstar' | 'p25' | 'nxdn';

export type SetupSubTab = 'config' | 'logs' | 'install';

export type NavTab = 'live' | 'crossmode' | SetupSubTab;

export interface ModeConnectionState {
  mode: DigitalModeId;
  label: string;
  target: string;
  connected: boolean;
  slot?: 1 | 2;
  service: string;
  serviceRunning: boolean;
  configFile: string;
  updatedAt?: string | null;
}

export interface ConnectionsResponse {
  modes: Record<DigitalModeId, ModeConnectionState>;
  mockMode: boolean;
}

export interface HeardEntry {
  id: string;
  timestamp: string;
  mode: string;
  modeGroup: ModeGroup;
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

export interface ServiceStatus {
  program: string;
  state: 'RUNNING' | 'STOPPED' | 'UNKNOWN' | 'UNAVAILABLE';
  running: boolean;
  uptimeSeconds?: number;
  rawStatus?: string;
  mockMode: boolean;
  logFile: string;
  iniPath: string;
  activeTransmission: HeardEntry | null;
}

export interface ModeToggles {
  dmr: boolean;
  ysf: boolean;
  dstar: boolean;
  nxdn: boolean;
  p25: boolean;
  dmrNetwork: boolean;
  ysfNetwork: boolean;
  dstarNetwork: boolean;
  nxdnNetwork: boolean;
  p25Network: boolean;
}

export interface ModemConfig {
  protocol: 'uart' | 'i2c';
  uartPort: string;
  uartSpeed: number;
  rxInvert: boolean;
  txInvert: boolean;
  pttInvert: boolean;
  txDelay: number;
  rxOffset: number;
  txOffset: number;
  dmrDelay: number;
  rxLevel: number;
  txLevel: number;
  rfLevel: number;
}

export interface UsbSerialDevice {
  path: string;
  byIdPath: string | null;
  label: string;
  manufacturer: string | null;
  product: string | null;
  accessible: boolean;
  simulated?: boolean;
}

export interface I2cBusDevice {
  path: string;
  accessible: boolean;
  simulated?: boolean;
}

export interface OledConfig {
  type: number;
  brightness: number;
  invert: boolean;
  scroll: boolean;
  rotate: boolean;
  logoScreensaver: boolean;
}

export interface DmrNetworkConfig {
  type: 'Direct' | 'Gateway';
  remoteAddress: string;
  remotePort: number;
  localPort: number;
  jitter: number;
  slot1: boolean;
  slot2: boolean;
  hasPassword: boolean;
}

export interface DmrNetworkSavePayload {
  type: 'Direct' | 'Gateway';
  remoteAddress: string;
  remotePort: number;
  localPort: number;
  jitter: number;
  slot1: boolean;
  slot2: boolean;
  password?: string;
  clearPassword?: boolean;
}

export interface MmdvmConfig {
  iniPath: string;
  callsign: string;
  dmrId: number;
  duplex: boolean;
  display: 'None' | 'OLED';
  timeout: number;
  rfModeHang: number;
  rxFrequency: number;
  txFrequency: number;
  power: number;
  latitude: number;
  longitude: number;
  height: number;
  location: string;
  description: string;
  dmrColorCode: number;
  modes: ModeToggles;
  modem: ModemConfig;
  oled: OledConfig;
  dmrNetwork: DmrNetworkConfig;
  rawIni: string;
}

export type MmdvmConfigSavePayload = Omit<MmdvmConfig, 'iniPath' | 'rawIni' | 'dmrNetwork'> & {
  dmrNetwork: DmrNetworkSavePayload;
};

export type CrossModeBridgeId = 'ysf2dmr' | 'dmr2ysf' | 'ysf2p25' | 'ysf2nxdn' | 'dmr2nxdn';

export interface BridgeProcessStatus {
  program: CrossModeBridgeId;
  running: boolean;
  state: 'RUNNING' | 'STOPPED' | 'UNKNOWN' | 'UNAVAILABLE';
}

export interface Ysf2DmrConfig {
  enable: boolean;
  startupDstId: number;
  startupPC: boolean;
  dmrNetworkAddress: string;
  dmrNetworkPort: number;
  dmrNetworkLocal: number;
  enableWiresX: boolean;
  dropDynamicGroups: boolean;
  hasPassword: boolean;
}

export interface Dmr2YsfConfig {
  enable: boolean;
  defaultTG: number;
  ysfStartupHost: string;
  ysfNetworkAddress: string;
  ysfNetworkPort: number;
  ysfLocalPort: number;
}

export interface Ysf2P25Config {
  enable: boolean;
  startupDstId: number;
  p25NetworkAddress: string;
  p25NetworkPort: number;
  p25LocalPort: number;
}

export interface Ysf2NxdnConfig {
  enable: boolean;
  startupDstId: number;
  nxdnNetworkAddress: string;
  nxdnNetworkPort: number;
  nxdnLocalPort: number;
}

export interface Dmr2NxdnConfig {
  enable: boolean;
  defaultTG: number;
  startupDstId: number;
  nxdnNetworkAddress: string;
  nxdnNetworkPort: number;
  nxdnLocalPort: number;
}

export interface CrossModeConfig {
  iniPath: string;
  ysf2dmr: Ysf2DmrConfig;
  dmr2ysf: Dmr2YsfConfig;
  ysf2p25: Ysf2P25Config;
  ysf2nxdn: Ysf2NxdnConfig;
  dmr2nxdn: Dmr2NxdnConfig;
  processes: Record<CrossModeBridgeId, BridgeProcessStatus>;
  rawIni: string;
}

export interface CrossModeSavePayload {
  ysf2dmr: Omit<Ysf2DmrConfig, 'hasPassword'> & {
    dmrPassword?: string;
    clearPassword?: boolean;
  };
  dmr2ysf: Dmr2YsfConfig;
  ysf2p25: Ysf2P25Config;
  ysf2nxdn: Ysf2NxdnConfig;
  dmr2nxdn: Dmr2NxdnConfig;
  syncServices?: boolean;
}

export interface ProjectFileItem {
  key: string;
  label: string;
  language: string;
  content: string;
}
