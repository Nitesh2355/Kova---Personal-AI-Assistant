import { User } from 'lucide-react';
import { NAV_TAB_LABELS, type NavTab } from '../lib/navigationItems.ts';
import { EventsNavIcon, KovaAiIcon } from './NavIcons.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface TopBarProps {
  activeTab: NavTab;
  avatarUrl?: string | null;
  displayName?: string;
  aiOpen?: boolean;
  pendingRecommendationsCount?: number;
  onOpenSettings: () => void;
  onOpenAiAssistant: () => void;
  onOpenEvents?: () => void;
  onGoHome: () => void;
}

export function TopBar({
  activeTab,
  avatarUrl,
  displayName,
  aiOpen = false,
  pendingRecommendationsCount = 0,
  onOpenSettings,
  onOpenAiAssistant,
  onOpenEvents,
  onGoHome,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-white dark:bg-[#14141c] border-b border-edge shadow-[0_2px_8px_rgba(17,17,26,0.06)] dark:shadow-[0_2px_8px_rgba(0,0,0,0.22)]">
      <div className="w-full max-w-6xl mx-auto h-14 lg:h-16 px-4 sm:px-6 lg:px-10 flex items-center justify-between gap-4">
        {/* Mobile/Tablet (<1024px): Kova logo & wordmark; Desktop (>=1024px): current view label */}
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

        {/* Actions: Mobile Events + Distinctive Kova AI Assistant trigger + Profile icon/avatar */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />

          {onOpenEvents && (
            <button
              type="button"
              onClick={onOpenEvents}
              aria-label="Events"
              aria-current={activeTab === 'events' ? 'page' : undefined}
              title="Events"
              className={`lg:hidden w-10 h-10 rounded-xl flex items-center justify-center border transition-colors shrink-0 cursor-pointer ${
                activeTab === 'events'
                  ? 'bg-[#8215F5]/15 border-[#8215F5]/50 text-accent-soft'
                  : 'bg-surface hover:bg-elevated border-edge-strong text-ink-muted hover:text-ink'
              }`}
            >
              <EventsNavIcon active={activeTab === 'events'} className="w-[18px] h-[18px]" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenAiAssistant}
            aria-label="Open Kova AI Assistant"
            aria-expanded={aiOpen}
            title="Kova AI Assistant (A)"
            className={`relative inline-flex items-center justify-center gap-2 h-10 w-10 sm:w-auto sm:px-3.5 rounded-xl border text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] ${
              aiOpen
                ? 'bg-[#8215F5]/20 border-[#8215F5]/60 text-accent-soft shadow-[0_0_16px_rgba(130,21,245,0.28)]'
                : 'bg-[#8215F5]/10 hover:bg-[#8215F5]/18 border-[#8215F5]/30 text-accent-soft hover:border-[#8215F5]/50'
            }`}
          >
            <KovaAiIcon className="w-[22px] h-[22px] shrink-0" />
            <span className="hidden sm:inline text-ink">Kova AI</span>
            {pendingRecommendationsCount > 0 && (
              <span
                aria-label={`${pendingRecommendationsCount} AI recommendations`}
                className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-[#8215F5] ring-2 ring-canvas"
              />
            )}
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
