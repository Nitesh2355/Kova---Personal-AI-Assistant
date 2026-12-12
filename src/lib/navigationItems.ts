import type { ComponentType } from 'react';
import {
  CategoriesNavIcon,
  EventsNavIcon,
  FavouritesNavIcon,
  HomeNavIcon,
  TasksNavIcon,
  type NavIconProps,
} from '../components/NavIcons.tsx';

export type PrimaryNavTab = 'home' | 'library' | 'events' | 'categories' | 'favourites';
export type NavTab = PrimaryNavTab | 'insights' | 'settings';

export interface NavItemConfig {
  id: PrimaryNavTab;
  label: string;
  icon: ComponentType<NavIconProps>;
}

/**
 * Single source of truth for Kova's primary navigation destinations across
 * DesktopSidebar and BottomNav.
 */
export const PRIMARY_NAV_ITEMS: readonly NavItemConfig[] = [
  { id: 'home', label: 'Home', icon: HomeNavIcon },
  { id: 'library', label: 'Tasks', icon: TasksNavIcon },
  { id: 'categories', label: 'Categories', icon: CategoriesNavIcon },
  { id: 'favourites', label: 'Favourites', icon: FavouritesNavIcon },
  { id: 'events', label: 'Events', icon: EventsNavIcon },
] as const;

export const NAV_TAB_LABELS: Record<NavTab, string> = {
  home: 'Home',
  library: 'Tasks',
  events: 'Events',
  categories: 'Categories',
  favourites: 'Favourites',
  insights: 'Insights',
  settings: 'Settings',
};
