import { FolderKanban, Home, ListChecks, Plus, Star } from 'lucide-react';

export type NavTab = 'home' | 'library' | 'categories' | 'favourites' | 'settings';

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: Exclude<NavTab, 'settings'>) => void;
  onOpenQuickAdd: () => void;
}

export function BottomNav({ activeTab, onSelectTab, onOpenQuickAdd }: BottomNavProps) {
  const leftItems: Array<{ id: Exclude<NavTab, 'settings'>; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'library', label: 'Tasks', icon: ListChecks },
  ];

  const rightItems: Array<{ id: Exclude<NavTab, 'settings'>; label: string; icon: typeof Home }> = [
    { id: 'categories', label: 'Categories', icon: FolderKanban },
    { id: 'favourites', label: 'Favourites', icon: Star },
  ];

  const renderTabButton = (item: {
    id: Exclude<NavTab, 'settings'>;
    label: string;
    icon: typeof Home;
  }) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`flex flex-col items-center justify-center min-h-[48px] min-w-[56px] gap-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] rounded-xl cursor-pointer ${
          isActive ? 'text-accent-soft' : 'text-ink-muted hover:text-ink'
        }`}
      >
        <Icon
          className={`w-[21px] h-[21px] transition-transform duration-150 ${
            isActive ? 'scale-105' : ''
          }`}
          strokeWidth={isActive ? 2.25 : 1.75}
        />
        <span className="text-[11px] font-medium leading-none tracking-tight whitespace-nowrap">
          {item.label}
        </span>
      </button>
    );
  };

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-0 left-0 right-0 z-40 pointer-events-none pb-safe md:bottom-4 lg:hidden"
    >
      <div className="relative mx-auto w-full max-w-[460px] md:px-4 pointer-events-auto">
        {/* Elevated central floating + button */}
        <div className="absolute left-1/2 -top-6 -translate-x-1/2 z-20">
          <button
            type="button"
            onClick={onOpenQuickAdd}
            aria-label="Quick add task, idea, note, or reminder"
            title="Quick Add (N)"
            className="w-[58px] h-[58px] rounded-full bg-[#8215F5] hover:bg-[#9333FA] active:scale-95 text-white flex items-center justify-center shadow-[0_8px_24px_rgba(130,21,245,0.42)] ring-4 ring-canvas transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C4A5FF] cursor-pointer"
          >
            <Plus className="w-7 h-7" strokeWidth={2.5} />
          </button>
        </div>

        {/* Bar container with true smooth curved SVG cutout */}
        <div className="relative h-[66px] w-full md:rounded-2xl overflow-visible">
          <svg
            viewBox="0 0 420 66"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="absolute inset-0 w-full h-full md:rounded-2xl drop-shadow-[0_-4px_18px_var(--nav-shadow)]"
          >
            <path
              d="M 0,14 Q 0,0 14,0 L 154,0 C 168,0 174,4 180,15 C 188,29 198,35 210,35 C 222,35 232,29 240,15 C 246,4 252,0 266,0 L 406,0 Q 420,0 420,14 L 420,66 L 0,66 Z"
              fill="var(--bg-surface)"
              stroke="var(--border-strong)"
              strokeWidth="1"
            />
          </svg>

          <div className="relative z-10 grid grid-cols-5 items-center h-full px-2">
            {leftItems.map(renderTabButton)}
            {/* Center spacer reserved for floating + button */}
            <div aria-hidden="true" className="h-full" />
            {rightItems.map(renderTabButton)}
          </div>
        </div>
      </div>
    </nav>
  );
}
