export type ItemType = 'task' | 'idea' | 'note' | 'reminder';
export type ItemStatus = 'pending' | 'completed';
export type RecurrenceType = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom';
export type ReminderDeliveryStatus = 'scheduled' | 'delivered' | 'snoozed' | 'failed';
export type VoiceLanguage = 'auto' | 'en' | 'hi' | 'hinglish';
export type VoiceCaptureMode = 'auto' | 'browser' | 'gemini_audio';

export type CategoryIconName =
  | 'youtube'
  | 'smartphone'
  | 'briefcase'
  | 'user'
  | 'inbox'
  | 'sparkles'
  | 'folder'
  | 'bookmark'
  | 'code'
  | 'camera'
  | 'flame'
  | 'target'
  | 'heart'
  | 'calendar'
  | 'lightbulb'
  | 'wallet';

export interface Profile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  timezone: string;
  voiceLanguage: VoiceLanguage;
  voiceCaptureMode: VoiceCaptureMode;
  autoSaveVoice: boolean;
  notificationsEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  userId: string;
  name: string;
  icon: CategoryIconName;
  color: string;
  isDefault: boolean;
  isSystemInbox: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface Reminder {
  id: string;
  userId: string;
  itemId: string;
  scheduledAt: string; // ISO string
  recurrence: RecurrenceType;
  recurrenceIntervalDays?: number | null;
  deliveryStatus: ReminderDeliveryStatus;
  completed: boolean;
  snoozedUntil?: string | null;
  lastDeliveredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Item {
  id: string;
  userId: string;
  categoryId: string;
  title: string;
  description: string;
  itemType: ItemType;
  status: ItemStatus;
  isFavourite: boolean;
  dueAt: string | null;
  hasExplicitTime: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  reminders?: Reminder[];
}

export type VoiceIntent = 'create' | 'search' | 'complete' | 'update' | 'clarify';

export interface VoiceInterpretationResult {
  intent: VoiceIntent;
  confidence: 'high' | 'medium' | 'low';
  detectedLanguage: 'en' | 'hi' | 'hinglish';
  transcript: string;
  // For 'create'
  itemType?: ItemType;
  title?: string;
  description?: string;
  categoryName?: string;
  dueAt?: string | null;
  hasExplicitTime?: boolean;
  recurrence?: RecurrenceType;
  recurrenceIntervalDays?: number | null;
  isFavourite?: boolean;
  // For 'search'
  searchQuery?: string;
  filterCategoryName?: string | null;
  filterStatus?: 'all' | 'pending' | 'completed' | 'overdue';
  filterType?: ItemType | 'all';
  // For 'complete' or 'update'
  targetItemId?: string | null;
  targetItemQuery?: string | null;
  updateFields?: {
    title?: string;
    categoryName?: string;
    dueAt?: string | null;
    hasExplicitTime?: boolean;
    isFavourite?: boolean;
    status?: ItemStatus;
    recurrence?: RecurrenceType;
    recurrenceIntervalDays?: number | null;
  };
  // For 'clarify' or low confidence
  clarificationQuestion?: string | null;
  assistantReply?: string;
}

export interface WorkspaceBootstrap {
  profile: Profile;
  categories: Category[];
  items: Item[];
  reminders: Reminder[];
}
