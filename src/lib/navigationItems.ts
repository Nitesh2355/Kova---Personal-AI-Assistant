import { FolderKanban, Home, ListChecks, Star, type LucideIcon } from 'lucide-react';

export type NavTab = 'home' | 'library' | 'categories' | 'favourites' | 'settings';
export type PrimaryNavTab = Exclude<NavTab, 'settings'>;

export interface NavItemConfig {
  id: PrimaryNavTab;
  label: string;
  icon: LucideIcon;
}

export const PRIMARY_NAV_ITEMS: readonly NavItemConfig[] = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'library', label: 'Tasks', icon: ListChecks },
  { id: 'categories', label: 'Categories', icon: FolderKanban },
  { id: 'favourites', label: 'Favourites', icon: Star },
] as const;

export const NAV_TAB_LABELS: Record<NavTab, string> = {
  home: 'Home',
  library: 'Tasks',
  categories: 'Categories',
  favourites: 'Favourites',
  settings: 'Settings',
};
