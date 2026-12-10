import { FolderKanban, Home, ListChecks, Mic, Plus, Settings, Star } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import type { NavTab } from './BottomNav.tsx';

interface TopBarProps {
  activeTab: NavTab;
  onOpenSettings: () => void;
  onOpenVoice: () => void;
  onGoHome: () => void;
  onSelectTab: (tab: Exclude<NavTab, 'settings'>) => void;
  onOpenQuickAdd: () => void;
}

export function TopBar({ activeTab, onOpenSettings, onOpenVoice, onGoHome, onSelectTab, onOpenQuickAdd }: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 bg-canvas/85 backdrop-blur-md border-b border-edge">
      <div className="max-w-7xl mx-auto h-16 px-5 lg:px-8 flex items-center justify-between gap-6">
        {/* Zone 1: Clean single-element wordmark */}
        <button
          type="button"
          onClick={onGoHome}
          className="font-display text-lg font-semibold tracking-tight text-ink whitespace-nowrap shrink-0 hover:text-accent-soft transition-colors cursor-pointer"
        >
          Kova
        </button>

        {/* Desktop navigation: keep the compact floating bar for mobile only. */}
        <nav aria-label="Desktop navigation" className="hidden lg:flex items-center gap-1 flex-1 justify-center">
          {([
            { id: 'home', label: 'Home', icon: Home },
            { id: 'library', label: 'Tasks', icon: ListChecks },
            { id: 'categories', label: 'Categories', icon: FolderKanban },
            { id: 'favourites', label: 'Favourites', icon: Star },
          ] as const).map((item) => {
            const Icon = item.icon;
            const selected = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                aria-current={selected ? 'page' : undefined}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                  selected ? 'bg-[#8215F5]/15 text-accent-soft' : 'text-ink-muted hover:bg-surface hover:text-ink'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={onOpenQuickAdd}
            className="ml-3 inline-flex items-center gap-2 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_5px_18px_rgba(130,21,245,0.24)] transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" /> New item
          </button>
        </nav>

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
