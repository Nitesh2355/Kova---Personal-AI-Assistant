import type { User } from '@supabase/supabase-js';
import type {
  Category,
  CategoryIconName,
  Item,
  ItemStatus,
  ItemType,
  Profile,
  RecurrenceType,
  Reminder,
  VoiceCaptureMode,
  VoiceLanguage,
  WorkspaceBootstrap,
} from '../shared/types.ts';
import { supabase } from './supabase.ts';

export class SchemaNotInitializedError extends Error {
  constructor(message = 'Supabase tables are not created yet.') {
    super(message);
    this.name = 'SchemaNotInitializedError';
  }
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(error.message?.includes('Could not find the table')) ||
    Boolean(error.message?.includes('does not exist'))
  );
}

// =========================================================================
// DB Row <-> Domain Mappers
// =========================================================================

interface ProfileRow {
  id: string;
  email: string;
  display_name: string;
  timezone: string;
  voice_language: VoiceLanguage;
  voice_capture_mode: VoiceCaptureMode;
  auto_save_voice: boolean;
  notifications_enabled: boolean;
  created_at: string;
  updated_at: string;
}

interface CategoryRow {
  id: string;
  user_id: string;
  name: string;
  icon: CategoryIconName;
  color: string;
  is_default: boolean;
  is_system_inbox: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

interface ItemRow {
  id: string;
  user_id: string;
  category_id: string | null;
  title: string;
  description: string;
  item_type: ItemType;
  status: ItemStatus;
  is_favourite: boolean;
  due_at: string | null;
  has_explicit_time: boolean;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface ReminderRow {
  id: string;
  user_id: string;
  item_id: string;
  scheduled_at: string;
  recurrence: RecurrenceType;
  recurrence_interval_days: number | null;
  delivery_status: 'scheduled' | 'delivered' | 'snoozed' | 'failed';
  completed: boolean;
  snoozed_until: string | null;
  last_delivered_at: string | null;
  created_at: string;
  updated_at: string;
}

function sanitizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 200_000) return null;
  if (
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) ||
    trimmed.startsWith('https://')
  ) {
    return trimmed;
  }
  return null;
}

function avatarStorageKey(userId: string): string {
  return `kova.avatar.${userId}`;
}

function getCachedAvatar(userId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return sanitizeAvatarUrl(window.localStorage.getItem(avatarStorageKey(userId)));
  } catch {
    return null;
  }
}

const MAX_JWT_AVATAR_LENGTH = 2_400;

async function compactAvatarForUserMetadata(avatarUrl: string | null): Promise<string | null> {
  if (!avatarUrl) return null;
  if (avatarUrl.startsWith('https://') || avatarUrl.length <= MAX_JWT_AVATAR_LENGTH) {
    return avatarUrl;
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return null;
  }

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = avatarUrl;
    });

    const attempts: Array<{ size: number; quality: number }> = [
      { size: 72, quality: 0.65 },
      { size: 56, quality: 0.55 },
      { size: 48, quality: 0.45 },
    ];

    for (const { size, quality } of attempts) {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, size, size);

      const webp = canvas.toDataURL('image/webp', quality);
      if (webp.startsWith('data:image/webp') && webp.length <= MAX_JWT_AVATAR_LENGTH) {
        return webp;
      }
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.length <= MAX_JWT_AVATAR_LENGTH) {
        return jpeg;
      }
    }
  } catch {
    // Fall back to keeping the full-resolution image in localStorage only
  }
  return null;
}

function setCachedAvatar(userId: string, avatarUrl: string | null): void {
  if (typeof window === 'undefined') return;
  const safe = sanitizeAvatarUrl(avatarUrl);
  try {
    if (safe) {
      window.localStorage.setItem(avatarStorageKey(userId), safe);
    } else {
      window.localStorage.removeItem(avatarStorageKey(userId));
    }
  } catch {
    // Ignore storage quota errors
  }
}

function mapProfile(row: ProfileRow, avatarUrl?: string | null): Profile {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: avatarUrl !== undefined ? avatarUrl : getCachedAvatar(row.id),
    timezone: row.timezone || 'Asia/Kolkata',
    voiceLanguage: row.voice_language || 'auto',
    voiceCaptureMode: row.voice_capture_mode || 'auto',
    autoSaveVoice: row.auto_save_voice ?? true,
    notificationsEnabled: row.notifications_enabled ?? true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    icon: row.icon || 'folder',
    color: row.color || '#8215F5',
    isDefault: Boolean(row.is_default),
    isSystemInbox: Boolean(row.is_system_inbox || row.name.toLowerCase() === 'inbox'),
    sortOrder: row.sort_order ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapReminder(row: ReminderRow): Reminder {
  return {
    id: row.id,
    userId: row.user_id,
    itemId: row.item_id,
    scheduledAt: row.scheduled_at,
    recurrence: row.recurrence || 'none',
    recurrenceIntervalDays: row.recurrence_interval_days,
    deliveryStatus: row.delivery_status || 'scheduled',
    completed: Boolean(row.completed),
    snoozedUntil: row.snoozed_until,
    lastDeliveredAt: row.last_delivered_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapItem(row: ItemRow, reminders: Reminder[], fallbackInboxId: string): Item {
  return {
    id: row.id,
    userId: row.user_id,
    categoryId: row.category_id || fallbackInboxId,
    title: row.title,
    description: row.description || '',
    itemType: row.item_type || 'task',
    status: row.status || 'pending',
    isFavourite: Boolean(row.is_favourite),
    dueAt: row.due_at,
    hasExplicitTime: Boolean(row.has_explicit_time),
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reminders: reminders.sort(
      (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
    ),
  };
}

const DEFAULT_CATEGORIES: Array<{
  name: string;
  icon: CategoryIconName;
  color: string;
  isSystemInbox: boolean;
}> = [
  { name: 'YouTube', icon: 'youtube', color: '#EF4444', isSystemInbox: false },
  { name: 'iQOO Community', icon: 'smartphone', color: '#F59E0B', isSystemInbox: false },
  { name: 'GROVITY', icon: 'briefcase', color: '#8215F5', isSystemInbox: false },
  { name: 'Personal', icon: 'user', color: '#10B981', isSystemInbox: false },
  { name: 'Other', icon: 'folder', color: '#6366F1', isSystemInbox: false },
  { name: 'Inbox', icon: 'inbox', color: '#A1A1B5', isSystemInbox: true },
];

// Client-side 20s voice dedup cache to prevent repeated voice processing duplicates
const recentVoiceCreates = new Map<string, { itemId: string; ts: number }>();

// For timed tasks, keep the notification at the chosen time but make the
// task deadline the end of that same local calendar day.
function getEndOfLocalDayIso(value: string | Date): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid task date.');
  date.setHours(23, 59, 59, 999);
  return date.toISOString();
}

export function computeNextOccurrence(
  currentIso: string,
  recurrence: RecurrenceType,
  intervalDays?: number | null,
): string | null {
  if (recurrence === 'none') return null;
  const date = new Date(currentIso);
  if (Number.isNaN(date.getTime())) return null;

  switch (recurrence) {
    case 'daily':
      date.setDate(date.getDate() + 1);
      return date.toISOString();
    case 'weekly':
      date.setDate(date.getDate() + 7);
      return date.toISOString();
    case 'monthly':
      date.setMonth(date.getMonth() + 1);
      return date.toISOString();
    case 'custom': {
      const step = Math.max(1, Math.min(365, intervalDays || 2));
      date.setDate(date.getDate() + step);
      return date.toISOString();
    }
    default:
      return null;
  }
}

export const supabaseRepo = {
  async bootstrapWorkspace(user: User): Promise<WorkspaceBootstrap> {
    // Fetch profile, categories, items, and reminders in parallel (1 network round-trip)
    const [profileRes, catRes, itemsRes, remindersRes] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase
        .from('categories')
        .select('*')
        .eq('user_id', user.id)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('items')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false }),
      supabase
        .from('reminders')
        .select('*')
        .eq('user_id', user.id)
        .order('scheduled_at', { ascending: true }),
    ]);

    for (const res of [profileRes, catRes, itemsRes, remindersRes]) {
      if (res.error) {
        if (isMissingTableError(res.error)) throw new SchemaNotInitializedError();
        throw new Error(res.error.message || 'Failed to load workspace.');
      }
    }

    let profileRow = profileRes.data as ProfileRow | null;
    if (!profileRow) {
      const metaName =
        (user.user_metadata?.full_name as string | undefined) ||
        (user.user_metadata?.display_name as string | undefined) ||
        (user.email ? user.email.split('@')[0] : 'Personal');

      const { data: inserted, error: insertErr } = await supabase
        .from('profiles')
        .upsert(
          {
            id: user.id,
            email: user.email || '',
            display_name: metaName,
            timezone: 'Asia/Kolkata',
            voice_language: 'auto',
            voice_capture_mode: 'auto',
            auto_save_voice: true,
            notifications_enabled: true,
          },
          { onConflict: 'id' },
        )
        .select('*')
        .single();

      if (insertErr) {
        if (isMissingTableError(insertErr)) throw new SchemaNotInitializedError();
        throw new Error(insertErr.message || 'Failed to initialize user profile.');
      }
      profileRow = inserted as ProfileRow;
    }

    let categories = ((catRes.data as CategoryRow[]) || []).map(mapCategory);
    if (categories.length === 0) {
      const seedRows = DEFAULT_CATEGORIES.map((def, idx) => ({
        user_id: user.id,
        name: def.name,
        icon: def.icon,
        color: def.color,
        is_default: true,
        is_system_inbox: def.isSystemInbox,
        sort_order: idx,
      }));
      const { data: seeded, error: seedErr } = await supabase
        .from('categories')
        .insert(seedRows)
        .select('*');
      if (seedErr) throw new Error(seedErr.message || 'Failed to create default categories.');
      categories = (seeded as CategoryRow[])
        .map(mapCategory)
        .sort((a, b) => a.sortOrder - b.sortOrder);
    }

    const inbox =
      categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') || categories[0];

    const reminders = ((remindersRes.data as ReminderRow[]) || []).map(mapReminder);
    const remindersByItem = new Map<string, Reminder[]>();
    for (const r of reminders) {
      const list = remindersByItem.get(r.itemId) ?? [];
      list.push(r);
      remindersByItem.set(r.itemId, list);
    }

    const items = ((itemsRes.data as ItemRow[]) || []).map((row) =>
      mapItem(row, remindersByItem.get(row.id) ?? [], inbox?.id || ''),
    );

    const cachedAvatar = getCachedAvatar(user.id);
    const hasMetaAvatarKey = Boolean(user.user_metadata && 'avatar_url' in user.user_metadata);
    const rawMetaAvatar = hasMetaAvatarKey
      ? user.user_metadata.avatar_url
      : user.user_metadata?.picture ?? cachedAvatar;
    const safeMetaAvatar = sanitizeAvatarUrl(rawMetaAvatar);

    // If an older session stored a large base64 avatar directly in user_metadata,
    // preserve the crisp copy locally and compact user_metadata in the background
    // so Supabase JWT access tokens stay well below HTTP header size limits.
    if (
      safeMetaAvatar &&
      safeMetaAvatar.startsWith('data:image/') &&
      safeMetaAvatar.length > MAX_JWT_AVATAR_LENGTH
    ) {
      setCachedAvatar(user.id, safeMetaAvatar);
      void compactAvatarForUserMetadata(safeMetaAvatar).then((compact) => {
        if (compact) {
          void supabase.auth.updateUser({ data: { avatar_url: compact } });
        }
      });
    }

    const resolvedAvatar =
      hasMetaAvatarKey && user.user_metadata.avatar_url === null
        ? null
        : cachedAvatar &&
            safeMetaAvatar &&
            safeMetaAvatar.startsWith('data:image/') &&
            cachedAvatar.length >= safeMetaAvatar.length
          ? cachedAvatar
          : safeMetaAvatar ?? cachedAvatar;
    setCachedAvatar(user.id, resolvedAvatar);

    return {
      profile: mapProfile(profileRow, resolvedAvatar),
      categories,
      items,
      reminders,
    };
  },

  async updateProfile(
    userId: string,
    patch: {
      displayName?: string;
      avatarUrl?: string | null;
      timezone?: string;
      voiceLanguage?: VoiceLanguage;
      voiceCaptureMode?: VoiceCaptureMode;
      autoSaveVoice?: boolean;
      notificationsEnabled?: boolean;
    },
  ): Promise<Profile> {
    let sanitizedAvatar: string | null | undefined;
    if (patch.avatarUrl !== undefined) {
      sanitizedAvatar = sanitizeAvatarUrl(patch.avatarUrl);
      setCachedAvatar(userId, sanitizedAvatar);
      const compactMetaAvatar =
        sanitizedAvatar === null
          ? null
          : await compactAvatarForUserMetadata(sanitizedAvatar);
      if (sanitizedAvatar === null || compactMetaAvatar !== null) {
        const { error: authErr } = await supabase.auth.updateUser({
          data: { avatar_url: compactMetaAvatar },
        });
        if (authErr) {
          throw new Error(authErr.message || 'Could not save profile photo.');
        }
      }
    }

    const dbPatch: Record<string, unknown> = {};
    if (patch.displayName !== undefined) dbPatch.display_name = patch.displayName;
    if (patch.timezone !== undefined) dbPatch.timezone = patch.timezone;
    if (patch.voiceLanguage !== undefined) dbPatch.voice_language = patch.voiceLanguage;
    if (patch.voiceCaptureMode !== undefined) dbPatch.voice_capture_mode = patch.voiceCaptureMode;
    if (patch.autoSaveVoice !== undefined) dbPatch.auto_save_voice = patch.autoSaveVoice;
    if (patch.notificationsEnabled !== undefined) {
      dbPatch.notifications_enabled = patch.notificationsEnabled;
    }

    if (Object.keys(dbPatch).length === 0) {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .single();
      if (error) throw new Error(error.message || 'Could not load updated profile.');
      return mapProfile(data as ProfileRow, sanitizedAvatar);
    }

    const { data, error } = await supabase
      .from('profiles')
      .update(dbPatch)
      .eq('id', userId)
      .select('*')
      .single();

    if (error) throw new Error(error.message || 'Could not update settings.');
    return mapProfile(data as ProfileRow, sanitizedAvatar);
  },

  async createCategory(
    userId: string,
    data: { name: string; icon: CategoryIconName; color: string; sortOrder: number },
  ): Promise<Category> {
    const { data: created, error } = await supabase
      .from('categories')
      .insert({
        user_id: userId,
        name: data.name.trim(),
        icon: data.icon,
        color: data.color,
        is_default: false,
        is_system_inbox: false,
        sort_order: data.sortOrder,
      })
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('A category with this name already exists.');
      }
      throw new Error(error.message || 'Failed to create category.');
    }
    return mapCategory(created as CategoryRow);
  },

  async updateCategory(
    userId: string,
    id: string,
    patch: { name?: string; icon?: CategoryIconName; color?: string },
  ): Promise<Category> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.name !== undefined) dbPatch.name = patch.name.trim();
    if (patch.icon !== undefined) dbPatch.icon = patch.icon;
    if (patch.color !== undefined) dbPatch.color = patch.color;

    const { data, error } = await supabase
      .from('categories')
      .update(dbPatch)
      .eq('id', id)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('Another category already has that name.');
      }
      throw new Error(error.message || 'Failed to update category.');
    }
    return mapCategory(data as CategoryRow);
  },

  async deleteCategory(userId: string, id: string, inboxCategoryId: string): Promise<void> {
    // Safely move items to Inbox before deleting category
    const { error: moveErr } = await supabase
      .from('items')
      .update({ category_id: inboxCategoryId })
      .eq('user_id', userId)
      .eq('category_id', id);

    if (moveErr) throw new Error(moveErr.message || 'Could not reassign category items.');

    const { error: delErr } = await supabase
      .from('categories')
      .delete()
      .eq('id', id)
      .eq('user_id', userId);

    if (delErr) throw new Error(delErr.message || 'Failed to delete category.');
  },

  async createItem(
    userId: string,
    categories: Category[],
    payload: {
      title: string;
      description?: string;
      itemType: ItemType;
      categoryId?: string;
      categoryName?: string;
      isFavourite?: boolean;
      dueAt?: string | null;
      hasExplicitTime?: boolean;
      recurrence?: RecurrenceType;
      recurrenceIntervalDays?: number | null;
      extraReminderTimes?: string[];
      deduplicate?: boolean;
    },
  ): Promise<{ item: Item; deduplicated: boolean }> {
    const cleanTitle = payload.title.trim();
    const reminderAt = payload.dueAt ? new Date(payload.dueAt).toISOString() : null;
    const dueAt = reminderAt
      ? payload.hasExplicitTime
        ? getEndOfLocalDayIso(reminderAt)
        : reminderAt
      : null;

    if (payload.deduplicate) {
      const now = Date.now();
      for (const [k, v] of recentVoiceCreates.entries()) {
        if (now - v.ts > 20_000) recentVoiceCreates.delete(k);
      }
      const key = `${userId}::${payload.itemType}::${cleanTitle.toLowerCase()}::${dueAt ?? ''}`;
      const dup = recentVoiceCreates.get(key);
      if (dup) {
        const { data: existingRow } = await supabase
          .from('items')
          .select('*')
          .eq('id', dup.itemId)
          .eq('user_id', userId)
          .maybeSingle();
        if (existingRow) {
          const { data: rems } = await supabase
            .from('reminders')
            .select('*')
            .eq('item_id', dup.itemId)
            .eq('user_id', userId);
          return {
            item: mapItem(
              existingRow as ItemRow,
              ((rems as ReminderRow[]) || []).map(mapReminder),
              '',
            ),
            deduplicated: true,
          };
        }
      }
    }

    const inbox =
      categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') || categories[0];

    let resolvedCategoryId = payload.categoryId || '';
    if (!resolvedCategoryId && payload.categoryName) {
      const matched = categories.find(
        (c) => c.name.toLowerCase() === payload.categoryName!.trim().toLowerCase(),
      );
      if (matched) resolvedCategoryId = matched.id;
    }
    if (!resolvedCategoryId) {
      resolvedCategoryId = inbox?.id || '';
    }

    const { data: createdRow, error } = await supabase
      .from('items')
      .insert({
        user_id: userId,
        category_id: resolvedCategoryId || null,
        title: cleanTitle,
        description: (payload.description || '').trim(),
        item_type: payload.itemType,
        status: 'pending',
        is_favourite: Boolean(payload.isFavourite),
        due_at: dueAt,
        has_explicit_time: Boolean(dueAt && payload.hasExplicitTime),
      })
      .select('*')
      .single();

    if (error) throw new Error(error.message || 'Failed to save item.');
    const itemRow = createdRow as ItemRow;

    const remindersToInsert: Array<Record<string, unknown>> = [];
    if (reminderAt) {
      const rec = payload.recurrence || 'none';
      remindersToInsert.push({
        user_id: userId,
        item_id: itemRow.id,
        scheduled_at: reminderAt,
        recurrence: rec,
        recurrence_interval_days:
          rec === 'custom' ? Math.max(1, Math.min(365, payload.recurrenceIntervalDays || 2)) : null,
        delivery_status: 'scheduled',
        completed: false,
      });
    }

    if (Array.isArray(payload.extraReminderTimes)) {
      for (const extraIso of payload.extraReminderTimes.slice(0, 5)) {
        const d = new Date(extraIso);
        if (!Number.isNaN(d.getTime())) {
          remindersToInsert.push({
            user_id: userId,
            item_id: itemRow.id,
            scheduled_at: d.toISOString(),
            recurrence: 'none',
            recurrence_interval_days: null,
            delivery_status: 'scheduled',
            completed: false,
          });
        }
      }
    }

    let createdReminders: Reminder[] = [];
    if (remindersToInsert.length > 0) {
      const { data: remData, error: remErr } = await supabase
        .from('reminders')
        .insert(remindersToInsert)
        .select('*');
      if (remErr) throw new Error(remErr.message || 'Item saved, but reminder failed.');
      createdReminders = (remData as ReminderRow[]).map(mapReminder);
    }

    const dedupKey = `${userId}::${payload.itemType}::${cleanTitle.toLowerCase()}::${dueAt ?? ''}`;
    recentVoiceCreates.set(dedupKey, { itemId: itemRow.id, ts: Date.now() });

    return {
      item: mapItem(itemRow, createdReminders, inbox?.id || ''),
      deduplicated: false,
    };
  },

  async updateItem(
    userId: string,
    item: Item,
    categories: Category[],
    patch: {
      title?: string;
      description?: string;
      itemType?: ItemType;
      categoryId?: string;
      categoryName?: string;
      status?: ItemStatus;
      isFavourite?: boolean;
      dueAt?: string | null;
      hasExplicitTime?: boolean;
      recurrence?: RecurrenceType;
      recurrenceIntervalDays?: number | null;
    },
  ): Promise<Item> {
    const dbPatch: Record<string, unknown> = {};
    if (patch.title !== undefined) dbPatch.title = patch.title.trim();
    if (patch.description !== undefined) dbPatch.description = patch.description.trim();
    if (patch.itemType !== undefined) dbPatch.item_type = patch.itemType;
    if (patch.isFavourite !== undefined) dbPatch.is_favourite = patch.isFavourite;

    if (patch.categoryId !== undefined) {
      dbPatch.category_id = patch.categoryId;
    } else if (patch.categoryName) {
      const matched = categories.find(
        (c) => c.name.toLowerCase() === patch.categoryName!.trim().toLowerCase(),
      );
      if (matched) dbPatch.category_id = matched.id;
    }

    const existingPrimaryRem = item.reminders?.[0];

    // Handle completion (with automatic recurring advancement)
    if (patch.status !== undefined) {
      if (
        patch.status === 'completed' &&
        existingPrimaryRem &&
        existingPrimaryRem.recurrence !== 'none'
      ) {
        const nextIso = computeNextOccurrence(
          existingPrimaryRem.scheduledAt,
          existingPrimaryRem.recurrence,
          existingPrimaryRem.recurrenceIntervalDays,
        );
        if (nextIso) {
          await supabase
            .from('reminders')
            .update({
              scheduled_at: nextIso,
              delivery_status: 'scheduled',
              snoozed_until: null,
              completed: false,
            })
            .eq('id', existingPrimaryRem.id)
            .eq('user_id', userId);
          dbPatch.status = 'pending';
          dbPatch.completed_at = null;
          dbPatch.due_at = getEndOfLocalDayIso(nextIso);
        }
      } else {
        dbPatch.status = patch.status;
        dbPatch.completed_at = patch.status === 'completed' ? new Date().toISOString() : null;
        await supabase
          .from('reminders')
          .update({
            completed: patch.status === 'completed',
            delivery_status: patch.status === 'completed' ? 'delivered' : 'scheduled',
          })
          .eq('item_id', item.id)
          .eq('user_id', userId);
      }
    }

    // Handle dueAt & recurrence changes
    if (patch.dueAt !== undefined) {
      if (patch.dueAt === null || patch.dueAt === '') {
        dbPatch.due_at = null;
        dbPatch.has_explicit_time = false;
        await supabase.from('reminders').delete().eq('item_id', item.id).eq('user_id', userId);
      } else {
        const reminderIso = new Date(patch.dueAt).toISOString();
        const hasExplicitTime = patch.hasExplicitTime ?? item.hasExplicitTime;
        const dueIso = hasExplicitTime ? getEndOfLocalDayIso(reminderIso) : reminderIso;
        dbPatch.due_at = dueIso;
        if (patch.hasExplicitTime !== undefined) {
          dbPatch.has_explicit_time = patch.hasExplicitTime;
        }
        const rec = patch.recurrence ?? existingPrimaryRem?.recurrence ?? 'none';
        const intervalDays =
          rec === 'custom'
            ? patch.recurrenceIntervalDays ?? existingPrimaryRem?.recurrenceIntervalDays ?? 2
            : null;
        if (existingPrimaryRem) {
          await supabase
            .from('reminders')
            .update({
              scheduled_at: reminderIso,
              recurrence: rec,
              recurrence_interval_days: intervalDays,
              delivery_status: 'scheduled',
              snoozed_until: null,
              completed: (dbPatch.status ?? item.status) === 'completed',
            })
            .eq('id', existingPrimaryRem.id)
            .eq('user_id', userId);
        } else {
          await supabase.from('reminders').insert({
            user_id: userId,
            item_id: item.id,
            scheduled_at: reminderIso,
            recurrence: rec,
            recurrence_interval_days: intervalDays,
            delivery_status: 'scheduled',
            completed: (dbPatch.status ?? item.status) === 'completed',
          });
        }
      }
    } else if (patch.recurrence !== undefined && existingPrimaryRem) {
      await supabase
        .from('reminders')
        .update({
          recurrence: patch.recurrence,
          recurrence_interval_days:
            patch.recurrence === 'custom' ? patch.recurrenceIntervalDays || 2 : null,
        })
        .eq('id', existingPrimaryRem.id)
        .eq('user_id', userId);
    }

    const remindersChanged =
      patch.status !== undefined ||
      patch.dueAt !== undefined ||
      (patch.recurrence !== undefined && Boolean(existingPrimaryRem));

    const { data: updatedRow, error } = await supabase
      .from('items')
      .update(dbPatch)
      .eq('id', item.id)
      .eq('user_id', userId)
      .select('*')
      .single();

    if (error) throw new Error(error.message || 'Failed to update item.');

    let nextReminders = item.reminders ? [...item.reminders] : [];
    if (remindersChanged) {
      const { data: remData } = await supabase
        .from('reminders')
        .select('*')
        .eq('item_id', item.id)
        .eq('user_id', userId);
      nextReminders = ((remData as ReminderRow[]) || []).map(mapReminder);
    }

    const inbox =
      categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') || categories[0];

    return mapItem(updatedRow as ItemRow, nextReminders, inbox?.id || '');
  },

  async deleteItem(userId: string, itemId: string): Promise<void> {
    const { error } = await supabase
      .from('items')
      .delete()
      .eq('id', itemId)
      .eq('user_id', userId);
    if (error) throw new Error(error.message || 'Failed to delete item.');
  },

  async addReminder(
    userId: string,
    itemId: string,
    scheduledAt: string,
    recurrence: RecurrenceType = 'none',
    recurrenceIntervalDays?: number | null,
  ): Promise<Reminder> {
    const iso = new Date(scheduledAt).toISOString();
    const { data, error } = await supabase
      .from('reminders')
      .insert({
        user_id: userId,
        item_id: itemId,
        scheduled_at: iso,
        recurrence,
        recurrence_interval_days: recurrence === 'custom' ? recurrenceIntervalDays || 2 : null,
        delivery_status: 'scheduled',
        completed: false,
      })
      .select('*')
      .single();
    if (error) throw new Error(error.message || 'Failed to add reminder.');
    return mapReminder(data as ReminderRow);
  },

  async snoozeReminder(
    userId: string,
    reminder: Reminder,
    snoozeUntilIso: string,
  ): Promise<Reminder> {
    const { data, error } = await supabase
      .from('reminders')
      .update({
        scheduled_at: snoozeUntilIso,
        snoozed_until: snoozeUntilIso,
        delivery_status: 'snoozed',
        completed: false,
      })
      .eq('id', reminder.id)
      .eq('user_id', userId)
      .select('*')
      .single();
    if (error) throw new Error(error.message || 'Failed to snooze reminder.');

    await supabase
      .from('items')
      .update({ due_at: snoozeUntilIso, has_explicit_time: true })
      .eq('id', reminder.itemId)
      .eq('user_id', userId);

    return mapReminder(data as ReminderRow);
  },

  async deleteReminder(userId: string, reminderId: string): Promise<void> {
    const { error } = await supabase
      .from('reminders')
      .delete()
      .eq('id', reminderId)
      .eq('user_id', userId);
    if (error) throw new Error(error.message || 'Failed to remove reminder.');
  },

  async markReminderDeliveredAndAdvance(
    userId: string,
    reminder: Reminder,
  ): Promise<{ advancedTo: string | null }> {
    const nowIso = new Date().toISOString();
    if (reminder.recurrence !== 'none') {
      let nextIso = computeNextOccurrence(
        reminder.scheduledAt,
        reminder.recurrence,
        reminder.recurrenceIntervalDays,
      );
      const nowMs = Date.now();
      let guard = 0;
      while (nextIso && new Date(nextIso).getTime() <= nowMs && guard < 366) {
        nextIso = computeNextOccurrence(nextIso, reminder.recurrence, reminder.recurrenceIntervalDays);
        guard++;
      }
      if (nextIso) {
        await supabase
          .from('reminders')
          .update({
            scheduled_at: nextIso,
            delivery_status: 'scheduled',
            snoozed_until: null,
            last_delivered_at: nowIso,
          })
          .eq('id', reminder.id)
          .eq('user_id', userId);
        await supabase
          .from('items')
          .update({ due_at: nextIso })
          .eq('id', reminder.itemId)
          .eq('user_id', userId);
        return { advancedTo: nextIso };
      }
    }

    await supabase
      .from('reminders')
      .update({
        delivery_status: 'delivered',
        last_delivered_at: nowIso,
      })
      .eq('id', reminder.id)
      .eq('user_id', userId);
    return { advancedTo: null };
  },

  downloadWorkspaceExport(workspace: WorkspaceBootstrap): void {
    const payload = {
      exportedAt: new Date().toISOString(),
      profile: workspace.profile,
      categories: workspace.categories,
      items: workspace.items,
      reminders: workspace.reminders,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kova-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
