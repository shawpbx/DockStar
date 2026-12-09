import { Activity, ArrowLeftRight, FileCode2, Play, RotateCw, Sliders, Square, Terminal, X } from 'lucide-react';
import type { CrossModeConfig, MmdvmConfig, NavTab, ServiceStatus } from '../types';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  status: ServiceStatus | null;
  config: MmdvmConfig | null;
  crossmode: CrossModeConfig | null;
  serviceBusy: boolean;
  onServiceAction: (action: 'start' | 'stop' | 'restart') => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: typeof Activity }> = [
  { id: 'live', label: 'Live Activity', icon: Activity },
  { id: 'config', label: 'Configuration', icon: Sliders },
  { id: 'crossmode', label: 'Cross-Mode', icon: ArrowLeftRight },
  { id: 'logs', label: 'Raw Log', icon: Terminal },
  { id: 'docker', label: 'Backend & Docker', icon: FileCode2 },
];

function formatUptime(seconds?: number): string {
  if (!seconds || seconds <= 0) return '0m 00s';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  status,
  config,
  crossmode,
  serviceBusy,
  onServiceAction,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const isRunning = Boolean(status?.running);
  const isTransmitting = Boolean(status?.activeTransmission);

  const activeCrossModes = crossmode
    ? (['ysf2dmr', 'dmr2ysf', 'ysf2p25', 'ysf2nxdn', 'dmr2nxdn'] as const)
        .filter((b) => crossmode.processes[b]?.running)
        .map((b) => b.toUpperCase())
    : [];

  const enabledModes = config
    ? [
        config.modes.dmr && 'DMR',
        config.modes.ysf && 'YSF',
        config.modes.dstar && 'D-Star',
        config.modes.p25 && 'P25',
        config.modes.nxdn && 'NXDN',
      ].filter(Boolean)
    : [];

  const statusText = !status
    ? 'Checking'
    : !isRunning
      ? 'Stopped'
      : isTransmitting
        ? 'Transmitting'
        : 'Running · Idle';

  const statusColorClass = !status
    ? 'text-slate-400'
    : !isRunning
      ? 'text-rose-400'
      : isTransmitting
        ? 'text-amber-400'
        : 'text-emerald-400';

  const dotColorClass = !status
    ? 'bg-slate-500'
    : !isRunning
      ? 'bg-rose-500'
      : isTransmitting
        ? 'bg-amber-400'
        : 'bg-emerald-500';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0D121B] border-r border-[#1F2A3C]">
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between px-5 border-b border-[#1F2A3C]">
        <button
          type="button"
          onClick={() => {
            onSelectTab('live');
            onCloseMobile();
          }}
          className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 rounded"
        >
          <span className="text-base font-semibold tracking-tight text-slate-100 whitespace-nowrap">
            DockStar
          </span>
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation menu"
          className="lg:hidden p-1.5 text-slate-400 hover:text-slate-100 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Primary navigation" className="px-3 py-4 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                onSelectTab(item.id);
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-md transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 ${
                active
                  ? 'bg-[#162030] text-cyan-300'
                  : 'text-slate-400 hover:text-slate-100 hover:bg-[#131A26]'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Station summary (unboxed metadata separated by hairline) */}
      <div className="mx-5 my-2 pt-4 border-t border-[#1F2A3C] space-y-3 text-xs">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-500">Station</span>
          <span className="font-mono font-medium text-slate-200 tabular-nums">
            {config ? config.callsign : '—'}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-500">DMR ID</span>
          <span className="font-mono text-slate-300 tabular-nums">
            {config ? config.dmrId : '—'}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-500">Frequency</span>
          <span className="font-mono text-slate-300 tabular-nums">
            {config ? `${(config.rxFrequency / 1_000_000).toFixed(4)} MHz` : '—'}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-500">Modem</span>
          <span className="font-mono text-slate-300 truncate max-w-[130px]" title={config?.modem.uartPort || ''}>
            {config ? config.modem.uartPort : '—'}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-500">Active Modes</span>
          <span className="text-slate-300 text-right truncate max-w-[130px]">
            {enabledModes.length > 0 ? enabledModes.join(' · ') : 'None'}
          </span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-slate-500">Cross-Mode</span>
          <span
            className={`text-right truncate max-w-[130px] font-mono ${
              activeCrossModes.length > 0 ? 'text-cyan-300' : 'text-slate-500'
            }`}
          >
            {activeCrossModes.length > 0 ? activeCrossModes.join(' · ') : 'Off'}
          </span>
        </div>
      </div>

      {/* Process Control via supervisorctl */}
      <div className="mt-auto p-5 border-t border-[#1F2A3C] space-y-3.5">
        <div className="space-y-1">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-400">MMDVMHost</span>
            <span className="font-mono text-slate-500 tabular-nums">
              {isRunning && status?.uptimeSeconds !== undefined ? formatUptime(status.uptimeSeconds) : 'Offline'}
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-medium">
            <span
              className={`inline-block h-2 w-2 rounded-full shrink-0 ${dotColorClass}`}
              aria-hidden="true"
            />
            <span className={statusColorClass}>{statusText}</span>
          </div>
          {status?.mockMode && (
            <p className="text-[11px] text-slate-500 pt-0.5">
              Mock Mode active · supervisorctl simulated
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={serviceBusy || isRunning}
            onClick={() => onServiceAction('start')}
            className="flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md border border-[#243247] bg-[#131A26] text-slate-200 hover:bg-[#1B2536] hover:border-emerald-500/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            <Play className="h-3 w-3 text-emerald-400 shrink-0" />
            <span>Start</span>
          </button>
          <button
            type="button"
            disabled={serviceBusy || !isRunning}
            onClick={() => onServiceAction('stop')}
            className="flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md border border-[#243247] bg-[#131A26] text-slate-200 hover:bg-[#1B2536] hover:border-rose-500/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            <Square className="h-3 w-3 text-rose-400 shrink-0" />
            <span>Stop</span>
          </button>
          <button
            type="button"
            disabled={serviceBusy}
            onClick={() => onServiceAction('restart')}
            className="flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-md border border-[#243247] bg-[#131A26] text-slate-200 hover:bg-[#1B2536] hover:border-cyan-500/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
          >
            <RotateCw className={`h-3 w-3 text-cyan-400 shrink-0 ${serviceBusy ? 'animate-spin' : ''}`} />
            <span>Restart</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/65"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
