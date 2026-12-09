import {
  Bookmark,
  Briefcase,
  Calendar,
  Camera,
  Code2,
  Flame,
  Folder,
  Heart,
  Inbox,
  Lightbulb,
  Smartphone,
  Sparkles,
  Target,
  User,
  Wallet,
  Youtube,
} from 'lucide-react';
import type { CategoryIconName } from '../shared/types.ts';

interface CategoryIconProps {
  name: CategoryIconName;
  className?: string;
  style?: React.CSSProperties;
}

export const CATEGORY_ICON_OPTIONS: Array<{ name: CategoryIconName; label: string }> = [
  { name: 'youtube', label: 'Video' },
  { name: 'smartphone', label: 'Device' },
  { name: 'briefcase', label: 'Work' },
  { name: 'user', label: 'Personal' },
  { name: 'inbox', label: 'Inbox' },
  { name: 'folder', label: 'Folder' },
  { name: 'lightbulb', label: 'Idea' },
  { name: 'bookmark', label: 'Bookmark' },
  { name: 'calendar', label: 'Schedule' },
  { name: 'code', label: 'Code' },
  { name: 'camera', label: 'Media' },
  { name: 'flame', label: 'Focus' },
  { name: 'target', label: 'Goal' },
  { name: 'heart', label: 'Health' },
  { name: 'wallet', label: 'Finance' },
  { name: 'sparkles', label: 'Special' },
];

export function CategoryIcon({ name, className = 'w-4 h-4', style }: CategoryIconProps) {
  switch (name) {
    case 'youtube':
      return <Youtube className={className} style={style} />;
    case 'smartphone':
      return <Smartphone className={className} style={style} />;
    case 'briefcase':
      return <Briefcase className={className} style={style} />;
    case 'user':
      return <User className={className} style={style} />;
    case 'inbox':
      return <Inbox className={className} style={style} />;
    case 'sparkles':
      return <Sparkles className={className} style={style} />;
    case 'bookmark':
      return <Bookmark className={className} style={style} />;
    case 'code':
      return <Code2 className={className} style={style} />;
    case 'camera':
      return <Camera className={className} style={style} />;
    case 'flame':
      return <Flame className={className} style={style} />;
    case 'target':
      return <Target className={className} style={style} />;
    case 'heart':
      return <Heart className={className} style={style} />;
    case 'calendar':
      return <Calendar className={className} style={style} />;
    case 'lightbulb':
      return <Lightbulb className={className} style={style} />;
    case 'wallet':
      return <Wallet className={className} style={style} />;
    case 'folder':
    default:
      return <Folder className={className} style={style} />;
  }
}
