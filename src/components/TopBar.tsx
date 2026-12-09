import { Menu, Radio } from 'lucide-react';
import type { NavTab, ServiceStatus } from '../types';

interface TopBarProps {
  activeTab: NavTab;
  status: ServiceStatus | null;
  onOpenMobileMenu: () => void;
  onSimulateQso: () => void;
  simulating: boolean;
}

const TAB_LABELS: Record<NavTab, string> = {
  live: 'Live Activity',
  config: 'Configuration',
  crossmode: 'Cross-Mode',
  logs: 'Raw Log',
  docker: 'Backend & Docker',
};

export function TopBar({
  activeTab,
  status,
  onOpenMobileMenu,
  onSimulateQso,
  simulating,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 h-14 flex items-center justify-between gap-4 px-5 lg:px-8 bg-[#090D14]/95 backdrop-blur-sm border-b border-[#1F2A3C]">
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          aria-label="Open navigation menu"
          className="lg:hidden p-2 -ml-2 text-slate-400 hover:text-slate-100 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2 text-sm truncate">
          <span className="text-slate-500 hidden sm:inline">DockStar</span>
          <span className="text-slate-600 hidden sm:inline" aria-hidden="true">
            /
          </span>
          <h1 className="font-semibold text-slate-100 truncate">
            {TAB_LABELS[activeTab]}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-4 shrink-0">
        {status?.mockMode && (
          <button
            type="button"
            disabled={simulating || !status.running}
            onClick={onSimulateQso}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md bg-cyan-500 text-slate-950 hover:bg-cyan-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 focus-visible:ring-offset-2 focus-visible:ring-offset-[#090D14]"
          >
            <Radio className="h-3.5 w-3.5 shrink-0" />
            <span>{simulating ? 'Transmitting...' : 'Simulate QSO'}</span>
          </button>
        )}
      </div>
    </header>
  );
}
