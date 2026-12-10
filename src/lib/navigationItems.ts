import type { ComponentType } from 'react';
import {
  CategoriesNavIcon,
  FavouritesNavIcon,
  HomeNavIcon,
  TasksNavIcon,
  type NavIconProps,
} from '../components/NavIcons.tsx';

export type NavTab = 'home' | 'library' | 'categories' | 'favourites' | 'settings';
export type PrimaryNavTab = Exclude<NavTab, 'settings'>;

export interface NavItemConfig {
  id: PrimaryNavTab;
  label: string;
  icon: ComponentType<NavIconProps>;
}

export const PRIMARY_NAV_ITEMS: readonly NavItemConfig[] = [
  { id: 'home', label: 'Home', icon: HomeNavIcon },
  { id: 'library', label: 'Tasks', icon: TasksNavIcon },
  { id: 'categories', label: 'Categories', icon: CategoriesNavIcon },
  { id: 'favourites', label: 'Favourites', icon: FavouritesNavIcon },
] as const;

export const NAV_TAB_LABELS: Record<NavTab, string> = {
  home: 'Home',
  library: 'Tasks',
  categories: 'Categories',
  favourites: 'Favourites',
  settings: 'Settings',
};
