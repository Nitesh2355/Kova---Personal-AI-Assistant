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
            className="relative w-[58px] h-[58px] rounded-full bg-[#8215F5] hover:bg-[#9333FA] active:scale-95 text-white flex items-center justify-center shadow-[0_8px_26px_rgba(130,21,245,0.48),0_2px_10px_rgba(0,0,0,0.36)] ring-4 ring-canvas transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C4A5FF] cursor-pointer"
          >
            <Plus className="w-7 h-7" strokeWidth={2.5} />
          </button>
        </div>

        {/* Bar container with true smooth curved frosted-glass cutout */}
        <div className="relative h-[66px] w-full md:rounded-2xl overflow-visible">
          {/* Normalized SVG clipPath matching the curved notch contour for backdrop-filter */}
          <svg
            width="0"
            height="0"
            aria-hidden="true"
            className="absolute pointer-events-none"
          >
            <defs>
              <clipPath id="kova-dock-clip" clipPathUnits="objectBoundingBox">
                <path d="M 0,0.212121 Q 0,0 0.033333,0 L 0.366667,0 C 0.4,0 0.414286,0.060606 0.428571,0.227273 C 0.447619,0.439394 0.471429,0.530303 0.5,0.530303 C 0.528571,0.530303 0.552381,0.439394 0.571429,0.227273 C 0.585714,0.060606 0.6,0 0.633333,0 L 0.966667,0 Q 1,0 1,0.212121 L 1,1 L 0,1 Z" />
              </clipPath>
            </defs>
          </svg>

          {/* Clipped frosted-glass backdrop surface (no ancestor filter so backdrop-filter blurs live page content) */}
          <div
            aria-hidden="true"
            className="kova-glass-dock pointer-events-none absolute inset-0 md:rounded-b-2xl"
          />

          {/* Glass sheen, subtle purple ambient spill, thin border, top specular highlight & soft dock shadow */}
          <svg
            viewBox="0 0 420 66"
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full md:rounded-2xl drop-shadow-[0_-6px_18px_var(--nav-shadow)]"
          >
            <defs>
              <linearGradient id="kova-dock-sheen" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--dock-sheen-top)" />
                <stop offset="45%" stopColor="transparent" />
              </linearGradient>
              <radialGradient id="kova-dock-ambient" cx="50%" cy="28%" r="34%">
                <stop offset="0%" stopColor="var(--dock-ambient-purple)" />
                <stop offset="100%" stopColor="transparent" />
              </radialGradient>
              <linearGradient id="kova-dock-top-highlight" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="transparent" />
                <stop offset="18%" stopColor="var(--dock-highlight)" />
                <stop offset="50%" stopColor="var(--dock-highlight)" />
                <stop offset="82%" stopColor="var(--dock-highlight)" />
                <stop offset="100%" stopColor="transparent" />
              </linearGradient>
            </defs>

            {/* Subtle glass depth sheen & ambient purple light under the + button */}
            <path
              d="M 0,14 Q 0,0 14,0 L 154,0 C 168,0 174,4 180,15 C 188,29 198,35 210,35 C 222,35 232,29 240,15 C 246,4 252,0 266,0 L 406,0 Q 420,0 420,14 L 420,66 L 0,66 Z"
              fill="url(#kova-dock-sheen)"
            />
            <path
              d="M 0,14 Q 0,0 14,0 L 154,0 C 168,0 174,4 180,15 C 188,29 198,35 210,35 C 222,35 232,29 240,15 C 246,4 252,0 266,0 L 406,0 Q 420,0 420,14 L 420,66 L 0,66 Z"
              fill="url(#kova-dock-ambient)"
            />

            {/* Thin low-opacity dock border */}
            <path
              d="M 0.5,14 Q 0.5,0.5 14,0.5 L 154,0.5 C 168,0.5 174,4.5 180,15.5 C 188,29.5 198,35.5 210,35.5 C 222,35.5 232,29.5 240,15.5 C 246,4.5 252,0.5 266,0.5 L 406,0.5 Q 419.5,0.5 419.5,14 L 419.5,65.5 L 0.5,65.5 Z"
              fill="none"
              stroke="var(--dock-border)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />

            {/* Subtle top-edge glass highlight along the upper lip & curved notch */}
            <path
              d="M 2,14 Q 2,1 14,1 L 154,1 C 168,1 174,5 180,16 C 188,30 198,36 210,36 C 222,36 232,30 240,16 C 246,5 252,1 266,1 L 406,1 Q 418,1 418,14"
              fill="none"
              stroke="url(#kova-dock-top-highlight)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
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
});
