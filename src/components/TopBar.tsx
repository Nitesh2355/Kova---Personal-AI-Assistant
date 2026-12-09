import { Mic, Settings } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import type { NavTab } from './BottomNav.tsx';

interface TopBarProps {
  activeTab: NavTab;
  onOpenSettings: () => void;
  onOpenVoice: () => void;
  onGoHome: () => void;
}

export function TopBar({ activeTab, onOpenSettings, onOpenVoice, onGoHome }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-canvas/85 backdrop-blur-md border-b border-edge">
      <div className="max-w-5xl mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-4">
        {/* Zone 1: Clean single-element wordmark */}
        <button
          type="button"
          onClick={onGoHome}
          className="font-display text-lg font-semibold tracking-tight text-ink whitespace-nowrap shrink-0 hover:text-accent-soft transition-colors cursor-pointer"
        >
          Kova
        </button>

        {/* Zone 2: Minimal actions */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />

          <button
            type="button"
            onClick={onOpenVoice}
            aria-label="Open voice assistant"
            title="Speak a command"
            className="inline-flex items-center gap-2 h-10 px-3 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-sm font-medium text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Mic className="w-4 h-4 text-accent-soft" />
            <span className="hidden sm:inline">Speak</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            title="Settings"
            className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-[#8215F5]/15 border-[#8215F5]/40 text-accent-soft'
                : 'bg-surface hover:bg-elevated border-edge-strong text-ink-muted hover:text-ink'
            }`}
          >
            <Settings className="w-[18px] h-[18px]" />
          </button>
        </div>
      </div>
    </header>
  );
}
