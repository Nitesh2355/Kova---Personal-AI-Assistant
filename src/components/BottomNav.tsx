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
  // Keep Kova's existing four destinations and their exact order.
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
        className={`flex flex-col items-center justify-end gap-1.5 h-full min-w-0 pb-2.5 rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#8215F5] cursor-pointer ${
          isActive
            ? 'text-violet-600 dark:text-violet-400'
            : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200'
        }`}
      >
        <Icon
          active={isActive}
          className={`w-[21px] h-[21px] shrink-0 transition-transform duration-150 ${isActive ? 'scale-105' : ''}`}
        />
        <span className="text-[11px] font-medium leading-none truncate max-w-full">
          {item.label}
        </span>
      </button>
    );
  };

  return (
    <nav
      aria-label="Primary navigation"
      className="lg:hidden fixed inset-x-0 z-30 w-full rounded-t-[24px] folio-glass-dock"
    >
      <div className="relative grid grid-cols-5 items-end w-full max-w-xl mx-auto h-[66px] px-1">
        {leftItems.map(renderTabButton)}

        {/* Center elevated Quick Add button — Folio's exact ring, size and glow. */}
        <button
          type="button"
          onClick={onOpenQuickAdd}
          aria-label="Quick add task, idea, note, or reminder"
          title="Quick Add (N)"
          className="group relative flex flex-col items-center justify-end h-full min-w-0 pb-2.5 cursor-pointer focus-visible:outline-none"
        >
          <span className="absolute -top-[33px] left-1/2 -translate-x-1/2 w-[66px] h-[66px] p-[4px] rounded-full folio-glass-fab-ring flex items-center justify-center transition-transform duration-150 group-active:scale-95 group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-violet-400">
            <span className="w-full h-full rounded-full bg-gradient-to-b from-[#9B30FF] to-[#7C22F5] group-hover:from-[#A645FF] group-hover:to-[#842BFF] text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.34),0_0_20px_rgba(147,51,234,0.5),0_6px_16px_-3px_rgba(124,58,237,0.52)] flex items-center justify-center transition-colors duration-150">
              <Plus className="w-6 h-6 stroke-[2.35]" />
            </span>
          </span>
          <span className="text-[11px] font-medium leading-none text-neutral-500 dark:text-neutral-400 group-hover:text-neutral-800 dark:group-hover:text-neutral-200 transition-colors">
            Add
          </span>
        </button>

        {rightItems.map(renderTabButton)}
      </div>
    </nav>
  );
});
