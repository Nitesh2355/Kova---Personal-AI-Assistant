import { Plus } from 'lucide-react';
import { memo } from 'react';
import {
  PRIMARY_NAV_ITEMS,
  type NavItemConfig,
  type NavTab,
  type PrimaryNavTab,
} from '../lib/navigationItems.ts';

interface BottomNavProps {
  activeTab: NavTab;
  onSelectTab: (tab: PrimaryNavTab) => void;
  onOpenQuickAdd: () => void;
}

export const BottomNav = memo(function BottomNav({
  activeTab,
  onSelectTab,
  onOpenQuickAdd,
}: BottomNavProps) {
  const leftItems = PRIMARY_NAV_ITEMS.filter((i) => i.id === 'home' || i.id === 'library');
  const rightItems = PRIMARY_NAV_ITEMS.filter((i) => i.id === 'categories' || i.id === 'favourites');

  const renderTabButton = (item: NavItemConfig) => {
    const Icon = item.icon;
    const isActive = activeTab === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onSelectTab(item.id)}
        aria-current={isActive ? 'page' : undefined}
        className={`flex flex-col items-center justify-center min-h-[48px] min-w-[56px] gap-1 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] rounded-xl cursor-pointer ${
          isActive ? 'text-[#8215F5]' : 'text-[#777777] hover:text-[#555555] dark:text-[#85858F] dark:hover:text-[#B5B5C0]'
        }`}
      >
        <Icon
          active={isActive}
          className={`w-[21px] h-[21px] transition-transform duration-150 ${
            isActive ? 'scale-105' : ''
          }`}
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
        {/* Elevated central floating + button with subtle purple ambient glow */}
        <div className="absolute left-1/2 -top-6 -translate-x-1/2 z-20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-3 rounded-full bg-[radial-gradient(circle,rgba(130,21,245,0.34)_0%,rgba(130,21,245,0)_70%)]"
          />
          <button
            type="button"
            onClick={onOpenQuickAdd}
            aria-label="Quick add task, idea, note, or reminder"
            title="Quick Add (N)"
            className="quick-add-fab relative w-[58px] h-[58px] rounded-full bg-[#8215F5] hover:bg-[#9333FA] active:scale-95 text-white flex items-center justify-center shadow-[0_8px_26px_rgba(130,21,245,0.48),0_2px_10px_rgba(0,0,0,0.36)] ring-4 ring-canvas transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C4A5FF] cursor-pointer"
          >
            <Plus className="quick-add-plus w-7 h-7" strokeWidth={2.5} />
          </button>
        </div>

        {/* Clean solid navigation surface — no blur, translucency, or glass effects */}
        <div className="relative h-[66px] w-full rounded-t-[22px] overflow-visible bg-white dark:bg-[#14141c] border-t border-x border-[#e8e8ee] dark:border-[#292934] shadow-none">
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
});
