import { Plus, User } from 'lucide-react';
import {
  PRIMARY_NAV_ITEMS,
  type NavTab,
  type PrimaryNavTab,
} from '../lib/navigationItems.ts';
import { InsightsNavIcon } from './NavIcons.tsx';

interface DesktopSidebarProps {
  activeTab: NavTab;
  displayName: string;
  email: string;
  avatarUrl?: string | null;
  pendingRecommendationsCount?: number;
  onSelectTab: (tab: PrimaryNavTab) => void;
  onOpenInsights: () => void;
  onOpenSettings: () => void;
  onOpenQuickAdd: () => void;
  onGoHome: () => void;
}

export function DesktopSidebar({
  activeTab,
  displayName,
  email,
  avatarUrl,
  pendingRecommendationsCount = 0,
  onSelectTab,
  onOpenInsights,
  onOpenSettings,
  onOpenQuickAdd,
  onGoHome,
}: DesktopSidebarProps) {
  const isSettingsActive = activeTab === 'settings';
  const isInsightsActive = activeTab === 'insights';

  return (
    <aside
      aria-label="Sidebar navigation"
      className="hidden lg:flex fixed inset-y-0 left-0 z-30 w-60 flex-col bg-surface border-r border-edge select-none"
    >
      {/* Top brand lockup */}
      <div className="h-16 px-5 flex items-center border-b border-edge">
        <button
          type="button"
          onClick={onGoHome}
          className="inline-flex items-center gap-2.5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] rounded-xl py-1 pr-2 cursor-pointer"
        >
          <img
            src="/kova-logo.png"
            alt="Kova logo"
            className="w-8 h-8 rounded-xl object-cover border border-edge-strong shrink-0"
          />
          <span className="font-display text-lg font-semibold tracking-tight text-ink group-hover:text-accent-soft transition-colors">
            Kova
          </span>
        </button>
      </div>

      {/* Primary Quick Capture CTA */}
      <div className="px-4 pt-5 pb-3">
        <button
          type="button"
          onClick={onOpenQuickAdd}
          title="Quick Add (N)"
          className="w-full h-11 px-4 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-[0_6px_18px_rgba(130,21,245,0.28)] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C4A5FF] cursor-pointer"
        >
          <Plus className="w-[18px] h-[18px]" strokeWidth={2.5} />
          <span>New Item</span>
        </button>
      </div>

      {/* Vertical Primary Navigation */}
      <nav aria-label="Primary navigation" className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative w-full h-11 px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] cursor-pointer ${
                isActive
                  ? 'bg-[#8215F5]/14 text-accent-soft'
                  : 'text-ink-muted hover:text-ink hover:bg-tint'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-[#8215F5]"
                />
              )}
              <Icon active={isActive} className="w-[18px] h-[18px] shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        <div className="pt-2 mt-2 border-t border-edge/70">
          <button
            type="button"
            onClick={onOpenInsights}
            aria-current={isInsightsActive ? 'page' : undefined}
            className={`relative w-full h-11 px-3.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] cursor-pointer ${
              isInsightsActive
                ? 'bg-[#8215F5]/14 text-accent-soft'
                : 'text-ink-muted hover:text-ink hover:bg-tint'
            }`}
          >
            {isInsightsActive && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full bg-[#8215F5]"
              />
            )}
            <InsightsNavIcon active={isInsightsActive} className="w-[18px] h-[18px] shrink-0" />
            <span className="truncate flex-1 text-left">Insights</span>
            {pendingRecommendationsCount > 0 && (
              <span className="text-[11px] font-semibold tabular-nums text-accent-soft">
                {pendingRecommendationsCount}
              </span>
            )}
          </button>
        </div>
      </nav>

      {/* Bottom Profile & Settings destination */}
      <div className="p-3 border-t border-edge">
        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Profile and Settings"
          aria-current={isSettingsActive ? 'page' : undefined}
          title="Profile & Settings"
          className={`relative w-full px-2.5 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] cursor-pointer ${
            isSettingsActive
              ? 'bg-[#8215F5]/14'
              : 'hover:bg-tint'
          }`}
        >
          {isSettingsActive && (
            <span
              aria-hidden="true"
              className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-6 rounded-r-full bg-[#8215F5]"
            />
          )}

          <span
            className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center shrink-0 border transition-colors ${
              isSettingsActive
                ? 'bg-[#8215F5]/15 border-[#8215F5]/50 text-accent-soft'
                : 'bg-elevated border-edge-strong text-ink-muted'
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
          </span>

          <div className="min-w-0 flex-1">
            <p
              className={`text-sm font-semibold truncate leading-tight ${
                isSettingsActive ? 'text-accent-soft' : 'text-ink'
              }`}
            >
              {displayName || 'Profile'}
            </p>
            {email && (
              <p className="mt-0.5 text-xs text-ink-muted truncate leading-tight">
                {email}
              </p>
            )}
          </div>
        </button>
      </div>
    </aside>
  );
}
