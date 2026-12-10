import { Mic, User } from 'lucide-react';
import { NAV_TAB_LABELS, type NavTab } from '../lib/navigationItems.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface TopBarProps {
  activeTab: NavTab;
  avatarUrl?: string | null;
  displayName?: string;
  onOpenSettings: () => void;
  onOpenVoice: () => void;
  onGoHome: () => void;
}

export function TopBar({
  activeTab,
  avatarUrl,
  displayName,
  onOpenSettings,
  onOpenVoice,
  onGoHome,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-20 bg-canvas/85 backdrop-blur-md border-b border-edge">
      <div className="w-full max-w-6xl mx-auto h-14 lg:h-16 px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
        {/* Mobile/Tablet (<1024px): Kova wordmark; Desktop (>=1024px): current view label */}
        <button
          type="button"
          onClick={onGoHome}
          className="lg:hidden inline-flex items-center gap-2 font-display text-lg font-semibold tracking-tight text-ink whitespace-nowrap shrink-0 hover:text-accent-soft transition-colors cursor-pointer"
        >
          <img
            src="/kova-logo.png"
            alt=""
            aria-hidden="true"
            className="w-7 h-7 rounded-lg object-cover border border-edge-strong shrink-0"
          />
          <span>Kova</span>
        </button>

        <span className="hidden lg:inline-block text-sm font-medium text-ink-muted tracking-tight">
          {NAV_TAB_LABELS[activeTab]}
        </span>

        {/* Actions: Speak voice assistant always accessible; Profile icon/avatar on mobile/tablet */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />

          <button
            type="button"
            onClick={onOpenVoice}
            aria-label="Open voice assistant"
            title="Speak a command (V)"
            className="inline-flex items-center gap-2 h-10 px-3.5 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-sm font-medium text-ink transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Mic className="w-4 h-4 text-accent-soft" />
            <span className="hidden sm:inline">Speak</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Profile and Settings"
            title="Profile & Settings"
            className={`lg:hidden w-10 h-10 rounded-xl overflow-hidden flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-[#8215F5]/15 border-[#8215F5]/50 text-accent-soft'
                : 'bg-surface hover:bg-elevated border-edge-strong text-ink-muted hover:text-ink'
            }`}
          >
            {avatarUrl ? (
              <img
                src={avatarUrl}
                alt={displayName || 'Profile'}
                className="w-full h-full object-cover"
              />
            ) : (
              <User className="w-[18px] h-[18px]" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
