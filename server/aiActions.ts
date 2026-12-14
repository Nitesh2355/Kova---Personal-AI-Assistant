import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  format12HourTime,
  getDateTimePartsInTimezone,
  MONTH_NAMES_SHORT,
  pad2,
  WEEKDAY_NAMES_SHORT,
  zonedPartsToIso,
} from '../src/lib/dateTimeParts.ts';
import type {
  AiActionEntityType,
  AiActionExecutionResponse,
  AiActionFieldDiff,
  AiActionItemResult,
  AiActionProposalBundle,
  AiActionTargetRef,
  AiActionType,
  CategoryIconName,
  EventLink,
  EventReminderPreset,
  ItemStatus,
  ItemType,
  RecurrenceType,
} from '../src/shared/types.ts';
import { sanitizeEventLinks, validateSafeHttpUrl } from '../src/shared/urlValidation.ts';

const PROPOSAL_TTL_MS = 30 * 60 * 1000; // 30 minutes
const MAX_ACTIONS_PER_BUNDLE = 12;
const MAX_BULK_DELETE_TARGETS = 50;

const VALID_ACTION_TYPES = new Set<AiActionType>([
  'CREATE',
  'UPDATE',
  'DELETE',
  'CREATE_CATEGORY',
  'UPDATE_CATEGORY',
  'DELETE_CATEGORY',
]);

const VALID_ITEM_TYPES = new Set<ItemType>(['task', 'idea', 'note', 'reminder']);
const VALID_ITEM_STATUSES = new Set<ItemStatus>(['pending', 'completed']);
const VALID_RECURRENCES = new Set<RecurrenceType>(['none', 'daily', 'weekly', 'monthly', 'custom']);
const VALID_REMINDER_PRESETS = new Set<EventReminderPreset>([
  'none',
  'at_time',
  '5m',
  '15m',
  '30m',
  '1h',
  '1d',
  'custom',
]);
const VALID_CATEGORY_ICONS = new Set<CategoryIconName>([
  'youtube',
  'smartphone',
  'briefcase',
  'user',
  'inbox',
  'sparkles',
  'folder',
  'bookmark',
  'code',
  'camera',
  'flame',
  'target',
  'heart',
  'calendar',
  'lightbulb',
  'wallet',
]);

const PRESET_OFFSET_MINUTES: Record<Exclude<EventReminderPreset, 'none' | 'custom'>, number> = {
  at_time: 0,
  '5m': 5,
  '15m': 15,
  '30m': 30,
  '1h': 60,
  '1d': 24 * 60,
};

const PRESET_LABELS: Record<EventReminderPreset, string> = {
  none: 'No reminder',
  at_time: 'At event time',
  '5m': '5 minutes before',
  '15m': '15 minutes before',
  '30m': '30 minutes before',
  '1h': '1 hour before',
  '1d': '1 day before',
  custom: 'Custom date & time',
};

let ephemeralFallbackSecret: Buffer | null = null;

function resolveSigningKey(): Buffer {
  const envSecret =
    process.env.ACTION_SIGNING_SECRET?.trim() ||
    process.env.ENCRYPTION_SECRET?.trim() ||
    '';

  if (envSecret.length >= 16) {
    return createHmac('sha256', envSecret)
      .update('kova-ai-action-proposal-v1')
      .digest();
  }

  if (!ephemeralFallbackSecret) {
    ephemeralFallbackSecret = randomBytes(32);
  }
  return ephemeralFallbackSecret;
}

/**
 * Deterministic recursive key-sorted JSON serializer for HMAC signing & verification.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean' || typeof value === 'number') {
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalizeJson(entry)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`;
  }
  return 'null';
}

export function computeProposalApprovalToken(params: {
  userId: string;
  proposalId: string;
  expiresAt: string;
  actions: AiActionProposalBundle['actions'];
}): string {
  const canonical = canonicalizeJson({
    userId: params.userId,
    proposalId: params.proposalId,
    expiresAt: params.expiresAt,
    actions: params.actions,
  });
  return createHmac('sha256', resolveSigningKey()).update(canonical, 'utf8').digest('hex');
}

export function verifyProposalApprovalToken(params: {
  userId: string;
  proposalId: string;
  expiresAt: string;
  actions: AiActionProposalBundle['actions'];
  approvalToken: string;
  nowMs?: number;
}): { valid: boolean; reason?: string } {
  const now = params.nowMs ?? Date.now();
  const expiresMs = Date.parse(params.expiresAt);
  if (Number.isNaN(expiresMs) || expiresMs < now) {
    return {
      valid: false,
      reason: 'This approval preview has expired. Ask Kova AI again to generate a fresh confirmation.',
    };
  }

  if (!/^[0-9a-f]{64}$/i.test(params.approvalToken.trim())) {
    return {
      valid: false,
      reason: 'Approval signature is invalid. Please request a fresh confirmation from Kova AI.',
    };
  }

  const expected = computeProposalApprovalToken({
    userId: params.userId,
    proposalId: params.proposalId,
    expiresAt: params.expiresAt,
    actions: params.actions,
  });

  const providedBuf = Buffer.from(params.approvalToken.trim().toLowerCase(), 'hex');
  const expectedBuf = Buffer.from(expected, 'hex');
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return {
      valid: false,
      reason:
        'This action changed after approval was requested. Ask Kova AI for a fresh confirmation before applying.',
    };
  }

  return { valid: true };
}

export interface WorkspaceCategorySnapshot {
  id: string;
  name: string;
  icon?: CategoryIconName;
  color?: string;
  isSystemInbox?: boolean;
}

export interface WorkspaceItemSnapshot {
  id: string;
  title: string;
  description?: string;
  itemType: ItemType;
  status: ItemStatus;
  categoryId: string;
  isFavourite?: boolean;
  dueAt: string | null;
  hasExplicitTime?: boolean;
  recurrence?: RecurrenceType;
}

export interface WorkspaceEventSnapshot {
  id: string;
  title: string;
  location: string;
  eventDate: string;
  eventTime: string | null;
  reminderEnabled: boolean;
  reminderPreset: EventReminderPreset;
  reminderAt: string | null;
  description: string;
  links: EventLink[];
}

export interface RawAiProposedActionInput {
  type?: string;
  entityType?: string;
  targetId?: string | null;
  targetIds?: string[] | null;
  title?: string | null;
  description?: string | null;
  itemType?: string | null;
  status?: string | null;
  categoryId?: string | null;
  categoryName?: string | null;
  dueAt?: string | null;
  isReminderRequest?: boolean | null;
  clearDueAt?: boolean | null;
  hasExplicitTime?: boolean | null;
  isFavourite?: boolean | null;
  recurrence?: string | null;
  recurrenceIntervalDays?: number | null;
  url?: string | null;
  // Event fields
  eventDate?: string | null;
  eventTime?: string | null;
  clearEventTime?: boolean | null;
  location?: string | null;
  reminderPreset?: string | null;
  reminderAt?: string | null;
  links?: Array<{ label?: string; url?: string }> | null;
  // Category fields
  name?: string | null;
  color?: string | null;
  icon?: string | null;
}

function formatIsoForDisplay(iso: string | null, timezone: string): string {
  if (!iso) return 'None';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'None';
  const p = getDateTimePartsInTimezone(d, timezone);
  const utc = new Date(Date.UTC(p.year, p.month - 1, p.day));
  const wd = WEEKDAY_NAMES_SHORT[utc.getUTCDay()];
  const mon = MONTH_NAMES_SHORT[p.month - 1];
  return `${wd}, ${mon} ${p.day}, ${p.year} at ${format12HourTime(p)}`;
}

function formatEventDateForDisplay(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return `${WEEKDAY_NAMES_SHORT[utc.getUTCDay()]}, ${MONTH_NAMES_SHORT[month - 1]} ${day}, ${year}`;
}

function normalizeTimeHHMM(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${pad2(h)}:${pad2(min)}`;
}

function formatTimeHHMM(hhmm: string | null): string {
  if (!hhmm) return 'All day';
  const [h, m] = hhmm.split(':').map((n) => Number.parseInt(n, 10));
  return format12HourTime({ hour24: h, minute: m });
}

function computeReminderAtServer(params: {
  eventDate: string;
  eventTime: string | null;
  preset: EventReminderPreset;
  customReminderAt?: string | null;
  timezone: string;
}): { reminderEnabled: boolean; reminderPreset: EventReminderPreset; reminderAt: string | null } {
  if (params.preset === 'none') {
    return { reminderEnabled: false, reminderPreset: 'none', reminderAt: null };
  }
  if (params.preset === 'custom') {
    if (params.customReminderAt && !Number.isNaN(Date.parse(params.customReminderAt))) {
      return {
        reminderEnabled: true,
        reminderPreset: 'custom',
        reminderAt: new Date(params.customReminderAt).toISOString(),
      };
    }
    return { reminderEnabled: false, reminderPreset: 'none', reminderAt: null };
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(params.eventDate);
  if (!m) return { reminderEnabled: false, reminderPreset: 'none', reminderAt: null };
  const [hour24, minute] = params.eventTime
    ? params.eventTime.split(':').map((n) => Number.parseInt(n, 10))
    : [9, 0];
  const startIso = zonedPartsToIso(
    {
      year: Number.parseInt(m[1], 10),
      month: Number.parseInt(m[2], 10),
      day: Number.parseInt(m[3], 10),
      hour24,
      minute,
    },
    params.timezone || 'Asia/Kolkata',
  );
  const offsetMin = PRESET_OFFSET_MINUTES[params.preset] ?? 0;
  return {
    reminderEnabled: true,
    reminderPreset: params.preset,
    reminderAt: new Date(new Date(startIso).getTime() - offsetMin * 60_000).toISOString(),
  };
}

function isValidYmd(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!m) return false;
  const y = Number.parseInt(m[1], 10);
  const mo = Number.parseInt(m[2], 10);
  const d = Number.parseInt(m[3], 10);
  if (y < 1970 || y > 2150 || mo < 1 || mo > 12) return false;
  const maxD = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return d >= 1 && d <= maxD;
}

/**
 * Validates raw untrusted AI action proposals against the user's real workspace records,
 * generates human-readable field diffs & exact affected target lists, and signs the bundle
 * with a server-side HMAC approval token.
 */
export function buildValidatedActionProposalBundle(params: {
  userId: string;
  rawActions: RawAiProposedActionInput[];
  categories: WorkspaceCategorySnapshot[];
  items: WorkspaceItemSnapshot[];
  events: WorkspaceEventSnapshot[];
  timezone: string;
}): AiActionProposalBundle | null {
  if (!Array.isArray(params.rawActions) || params.rawActions.length === 0) return null;

  const tz = params.timezone || 'Asia/Kolkata';
  const catById = new Map(params.categories.map((c) => [c.id, c]));
  const catByLowerName = new Map(params.categories.map((c) => [c.name.toLowerCase(), c]));
  const inboxCat =
    params.categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') ||
    params.categories[0] ||
    null;
  const itemById = new Map(params.items.map((i) => [i.id, i]));
  const eventById = new Map(params.events.map((e) => [e.id, e]));

  // Track categories proposed for creation inside this same batch so items can target them cleanly
  const pendingNewCategories = new Map<string, string>();
  for (const raw of params.rawActions.slice(0, MAX_ACTIONS_PER_BUNDLE)) {
    if (raw?.type === 'CREATE_CATEGORY' && typeof raw.name === 'string' && raw.name.trim()) {
      const clean = raw.name.trim().slice(0, 60);
      pendingNewCategories.set(clean.toLowerCase(), clean);
    }
  }

  const actions: AiActionProposalBundle['actions'] = [];

  for (const raw of params.rawActions.slice(0, MAX_ACTIONS_PER_BUNDLE)) {
    if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') continue;
    const type = raw.type.toUpperCase() as AiActionType;
    if (!VALID_ACTION_TYPES.has(type)) continue;

    const actionId = `act_${randomUUID().slice(0, 10)}`;

    // ------------------------------------------------------------------
    // CATEGORY ACTIONS
    // ------------------------------------------------------------------
    if (type === 'CREATE_CATEGORY') {
      const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
      if (!name) continue;
      if (catByLowerName.has(name.toLowerCase())) continue;

      const color =
        typeof raw.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(raw.color.trim())
          ? raw.color.trim()
          : '#8215F5';
      const icon: CategoryIconName =
        typeof raw.icon === 'string' && VALID_CATEGORY_ICONS.has(raw.icon as CategoryIconName)
          ? (raw.icon as CategoryIconName)
          : 'folder';

      actions.push({
        actionId,
        type: 'CREATE_CATEGORY',
        entityType: 'category',
        destinationLabel: 'Categories',
        recordTitle: name,
        summary: `Create new category "${name}"`,
        isDestructive: false,
        diffs: [
          { field: 'name', label: 'Category Name', before: null, after: name },
          { field: 'icon', label: 'Icon', before: null, after: icon },
          { field: 'color', label: 'Color', before: null, after: color },
        ],
        payload: { name, icon, color },
      });
      continue;
    }

    if (type === 'UPDATE_CATEGORY') {
      const targetCat =
        (raw.targetId && catById.get(raw.targetId)) ||
        (raw.categoryId && catById.get(raw.categoryId)) ||
        (raw.categoryName && catByLowerName.get(raw.categoryName.trim().toLowerCase())) ||
        null;
      if (!targetCat || targetCat.isSystemInbox || targetCat.name.toLowerCase() === 'inbox') {
        continue;
      }

      const patch: Record<string, unknown> = { targetId: targetCat.id };
      const diffs: AiActionFieldDiff[] = [];

      if (typeof raw.name === 'string' && raw.name.trim()) {
        const nextName = raw.name.trim().slice(0, 60);
        if (nextName !== targetCat.name) {
          patch.name = nextName;
          diffs.push({ field: 'name', label: 'Name', before: targetCat.name, after: nextName });
        }
      }
      if (typeof raw.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(raw.color.trim())) {
        const nextColor = raw.color.trim();
        if (nextColor !== targetCat.color) {
          patch.color = nextColor;
          diffs.push({
            field: 'color',
            label: 'Color',
            before: targetCat.color || 'Default',
            after: nextColor,
          });
        }
      }
      if (typeof raw.icon === 'string' && VALID_CATEGORY_ICONS.has(raw.icon as CategoryIconName)) {
        if (raw.icon !== targetCat.icon) {
          patch.icon = raw.icon;
          diffs.push({
            field: 'icon',
            label: 'Icon',
            before: targetCat.icon || 'folder',
            after: raw.icon,
          });
        }
      }

      if (diffs.length === 0) continue;

      actions.push({
        actionId,
        type: 'UPDATE_CATEGORY',
        entityType: 'category',
        destinationLabel: 'Categories',
        recordTitle: targetCat.name,
        summary: `Update category "${targetCat.name}"`,
        isDestructive: false,
        targets: [{ id: targetCat.id, title: targetCat.name, entityType: 'category' }],
        diffs,
        payload: patch,
      });
      continue;
    }

    if (type === 'DELETE_CATEGORY') {
      const targetCat =
        (raw.targetId && catById.get(raw.targetId)) ||
        (raw.categoryId && catById.get(raw.categoryId)) ||
        (raw.categoryName && catByLowerName.get(raw.categoryName.trim().toLowerCase())) ||
        null;
      if (!targetCat || targetCat.isSystemInbox || targetCat.name.toLowerCase() === 'inbox') {
        continue;
      }

      const affectedItemCount = params.items.filter((i) => i.categoryId === targetCat.id).length;
      actions.push({
        actionId,
        type: 'DELETE_CATEGORY',
        entityType: 'category',
        destinationLabel: 'Categories',
        recordTitle: targetCat.name,
        summary: `Delete category "${targetCat.name}"`,
        isDestructive: true,
        targets: [
          {
            id: targetCat.id,
            title: targetCat.name,
            entityType: 'category',
            subtitle:
              affectedItemCount > 0
                ? `${affectedItemCount} item${affectedItemCount === 1 ? '' : 's'} will safely move to Inbox`
                : 'Empty category',
          },
        ],
        diffs: [
          {
            field: 'category',
            label: 'Category to delete',
            before: targetCat.name,
            after: 'Deleted (items moved to Inbox)',
          },
        ],
        payload: { targetId: targetCat.id, name: targetCat.name },
      });
      continue;
    }

    // ------------------------------------------------------------------
    // DETERMINE ENTITY TYPE (event vs item)
    // ------------------------------------------------------------------
    const entityType: AiActionEntityType =
      raw.entityType === 'event' ||
      (type === 'CREATE' && Boolean(raw.eventDate)) ||
      Boolean(raw.targetId && eventById.has(raw.targetId)) ||
      Boolean(Array.isArray(raw.targetIds) && raw.targetIds.some((id) => eventById.has(id)))
        ? 'event'
        : 'item';

    // ------------------------------------------------------------------
    // EVENT ACTIONS
    // ------------------------------------------------------------------
    if (entityType === 'event') {
      if (type === 'CREATE') {
        const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 200) : '';
        if (!title || !isValidYmd(raw.eventDate)) continue;
        const eventDate = raw.eventDate.trim();
        const eventTime = normalizeTimeHHMM(raw.eventTime);
        const location = typeof raw.location === 'string' ? raw.location.trim().slice(0, 240) : '';
        const description =
          typeof raw.description === 'string' ? raw.description.trim().slice(0, 4000) : '';
        const links = sanitizeEventLinks([
          ...(Array.isArray(raw.links) ? raw.links : []),
          ...(typeof raw.url === 'string' ? [raw.url] : []),
        ]);

        const rawPreset =
          typeof raw.reminderPreset === 'string' &&
          VALID_REMINDER_PRESETS.has(raw.reminderPreset as EventReminderPreset)
            ? (raw.reminderPreset as EventReminderPreset)
            : raw.reminderAt
              ? 'custom'
              : 'none';

        const reminder = computeReminderAtServer({
          eventDate,
          eventTime,
          preset: rawPreset,
          customReminderAt: typeof raw.reminderAt === 'string' ? raw.reminderAt : null,
          timezone: tz,
        });

        const diffs: AiActionFieldDiff[] = [
          { field: 'eventDate', label: 'Date', before: null, after: formatEventDateForDisplay(eventDate) },
          { field: 'eventTime', label: 'Time', before: null, after: formatTimeHHMM(eventTime) },
        ];
        if (location) diffs.push({ field: 'location', label: 'Location', before: null, after: location });
        if (reminder.reminderEnabled && reminder.reminderAt) {
          diffs.push({
            field: 'reminder',
            label: 'Reminder',
            before: null,
            after:
              reminder.reminderPreset === 'custom'
                ? formatIsoForDisplay(reminder.reminderAt, tz)
                : `${PRESET_LABELS[reminder.reminderPreset]} (${formatIsoForDisplay(reminder.reminderAt, tz)})`,
          });
        }
        if (links.length > 0) {
          diffs.push({
            field: 'links',
            label: links.length === 1 ? 'Link' : `Links (${links.length})`,
            before: null,
            after: links.map((l) => `${l.label} (${l.url})`).join(', '),
          });
        }
        if (description) {
          diffs.push({ field: 'description', label: 'Description', before: null, after: description });
        }

        actions.push({
          actionId,
          type: 'CREATE',
          entityType: 'event',
          destinationLabel: 'Events',
          recordTitle: title,
          summary: `Create event "${title}" on ${formatEventDateForDisplay(eventDate)}`,
          isDestructive: false,
          diffs,
          payload: {
            title,
            eventDate,
            eventTime,
            location,
            description,
            links,
            reminderEnabled: reminder.reminderEnabled,
            reminderPreset: reminder.reminderPreset,
            reminderAt: reminder.reminderAt,
          },
        });
        continue;
      }

      if (type === 'UPDATE') {
        const targetId =
          (typeof raw.targetId === 'string' && raw.targetId.trim()) ||
          (Array.isArray(raw.targetIds) && typeof raw.targetIds[0] === 'string'
            ? raw.targetIds[0].trim()
            : '');
        const existing = targetId ? eventById.get(targetId) : undefined;
        if (!existing) continue;

        const patch: Record<string, unknown> = { targetId: existing.id };
        const diffs: AiActionFieldDiff[] = [];

        const nextTitle =
          typeof raw.title === 'string' && raw.title.trim()
            ? raw.title.trim().slice(0, 200)
            : existing.title;
        if (nextTitle !== existing.title) {
          patch.title = nextTitle;
          diffs.push({ field: 'title', label: 'Title', before: existing.title, after: nextTitle });
        }

        const nextDate = isValidYmd(raw.eventDate) ? raw.eventDate.trim() : existing.eventDate;
        if (nextDate !== existing.eventDate) {
          patch.eventDate = nextDate;
          diffs.push({
            field: 'eventDate',
            label: 'Date',
            before: formatEventDateForDisplay(existing.eventDate),
            after: formatEventDateForDisplay(nextDate),
          });
        }

        let nextTime = existing.eventTime;
        if (raw.clearEventTime) {
          nextTime = null;
        } else if (raw.eventTime !== undefined && raw.eventTime !== null) {
          const parsedTime = normalizeTimeHHMM(raw.eventTime);
          if (parsedTime) nextTime = parsedTime;
        }
        if (nextTime !== existing.eventTime) {
          patch.eventTime = nextTime;
          diffs.push({
            field: 'eventTime',
            label: 'Time',
            before: formatTimeHHMM(existing.eventTime),
            after: formatTimeHHMM(nextTime),
          });
        }

        if (typeof raw.location === 'string') {
          const nextLoc = raw.location.trim().slice(0, 240);
          if (nextLoc !== existing.location) {
            patch.location = nextLoc;
            diffs.push({
              field: 'location',
              label: 'Location',
              before: existing.location || 'None',
              after: nextLoc || 'None',
            });
          }
        }

        if (typeof raw.description === 'string') {
          const nextDesc = raw.description.trim().slice(0, 4000);
          if (nextDesc !== existing.description) {
            patch.description = nextDesc;
            diffs.push({
              field: 'description',
              label: 'Description',
              before: existing.description || 'None',
              after: nextDesc || 'None',
            });
          }
        }

        if (Array.isArray(raw.links) || typeof raw.url === 'string') {
          const nextLinks = sanitizeEventLinks([
            ...(Array.isArray(raw.links) ? raw.links : existing.links),
            ...(typeof raw.url === 'string' ? [raw.url] : []),
          ]);
          if (canonicalizeJson(nextLinks) !== canonicalizeJson(existing.links)) {
            patch.links = nextLinks;
            diffs.push({
              field: 'links',
              label: 'Links',
              before: existing.links.length ? existing.links.map((l) => l.url).join(', ') : 'None',
              after: nextLinks.length ? nextLinks.map((l) => l.url).join(', ') : 'None',
            });
          }
        }

        const dateOrTimeChanged = nextDate !== existing.eventDate || nextTime !== existing.eventTime;
        const explicitReminderChange =
          (typeof raw.reminderPreset === 'string' &&
            VALID_REMINDER_PRESETS.has(raw.reminderPreset as EventReminderPreset)) ||
          (typeof raw.reminderAt === 'string' && !Number.isNaN(Date.parse(raw.reminderAt)));

        if (explicitReminderChange || (dateOrTimeChanged && existing.reminderEnabled)) {
          const targetPreset: EventReminderPreset =
            typeof raw.reminderPreset === 'string' &&
            VALID_REMINDER_PRESETS.has(raw.reminderPreset as EventReminderPreset)
              ? (raw.reminderPreset as EventReminderPreset)
              : typeof raw.reminderAt === 'string'
                ? 'custom'
                : existing.reminderPreset;

          const computed = computeReminderAtServer({
            eventDate: nextDate,
            eventTime: nextTime,
            preset: targetPreset,
            customReminderAt:
              typeof raw.reminderAt === 'string' ? raw.reminderAt : existing.reminderAt,
            timezone: tz,
          });
          patch.reminderEnabled = computed.reminderEnabled;
          patch.reminderPreset = computed.reminderPreset;
          patch.reminderAt = computed.reminderAt;

          const beforeRem = existing.reminderEnabled
            ? `${PRESET_LABELS[existing.reminderPreset]} (${formatIsoForDisplay(existing.reminderAt, tz)})`
            : 'No reminder';
          const afterRem = computed.reminderEnabled
            ? `${PRESET_LABELS[computed.reminderPreset]} (${formatIsoForDisplay(computed.reminderAt, tz)})`
            : 'No reminder';

          if (beforeRem !== afterRem) {
            diffs.push({ field: 'reminder', label: 'Reminder', before: beforeRem, after: afterRem });
          }
        }

        if (diffs.length === 0) continue;

        actions.push({
          actionId,
          type: 'UPDATE',
          entityType: 'event',
          destinationLabel: 'Events',
          recordTitle: existing.title,
          summary: `Update event "${existing.title}"`,
          isDestructive: false,
          targets: [
            {
              id: existing.id,
              title: existing.title,
              entityType: 'event',
              subtitle: `${formatEventDateForDisplay(existing.eventDate)} · ${formatTimeHHMM(existing.eventTime)}`,
            },
          ],
          diffs,
          payload: patch,
        });
        continue;
      }

      if (type === 'DELETE') {
        const rawIds = [
          ...(typeof raw.targetId === 'string' ? [raw.targetId] : []),
          ...(Array.isArray(raw.targetIds) ? raw.targetIds : []),
        ];
        const uniqueIds = Array.from(
          new Set(rawIds.filter((id): id is string => typeof id === 'string' && eventById.has(id))),
        ).slice(0, MAX_BULK_DELETE_TARGETS);
        if (uniqueIds.length === 0) continue;

        const targets: AiActionTargetRef[] = uniqueIds.map((id) => {
          const ev = eventById.get(id)!;
          return {
            id: ev.id,
            title: ev.title,
            entityType: 'event',
            subtitle: `${formatEventDateForDisplay(ev.eventDate)}${ev.location ? ` · ${ev.location}` : ''}`,
          };
        });

        actions.push({
          actionId,
          type: 'DELETE',
          entityType: 'event',
          destinationLabel: 'Events',
          recordTitle:
            targets.length === 1 ? targets[0].title : `${targets.length} events`,
          summary:
            targets.length === 1
              ? `Delete event "${targets[0].title}"`
              : `Delete ${targets.length} events`,
          isDestructive: true,
          targets,
          diffs: [],
          payload: { targetIds: uniqueIds },
        });
        continue;
      }
    }

    // ------------------------------------------------------------------
    // ITEM ACTIONS (task, idea, note, reminder)
    // ------------------------------------------------------------------
    if (type === 'CREATE') {
      const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 200) : '';
      if (!title) continue;

      const itemType: ItemType =
        typeof raw.itemType === 'string' && VALID_ITEM_TYPES.has(raw.itemType as ItemType)
          ? (raw.itemType as ItemType)
          : 'task';

      let resolvedCatId = inboxCat?.id || '';
      let resolvedCatName = inboxCat?.name || 'Inbox';

      if (typeof raw.categoryId === 'string' && catById.has(raw.categoryId)) {
        const c = catById.get(raw.categoryId)!;
        resolvedCatId = c.id;
        resolvedCatName = c.name;
      } else if (typeof raw.categoryName === 'string' && raw.categoryName.trim()) {
        const lower = raw.categoryName.trim().toLowerCase();
        const existing = catByLowerName.get(lower);
        if (existing) {
          resolvedCatId = existing.id;
          resolvedCatName = existing.name;
        } else if (pendingNewCategories.has(lower)) {
          resolvedCatId = '';
          resolvedCatName = pendingNewCategories.get(lower)!;
        }
      }

      let description =
        typeof raw.description === 'string' ? raw.description.trim().slice(0, 3500) : '';
      if (typeof raw.url === 'string' && raw.url.trim()) {
        const check = validateSafeHttpUrl(raw.url);
        if (check.valid && check.url && !description.includes(check.url)) {
          description = description ? `${description}\n${check.url}` : check.url;
        }
      }

      let dueAt: string | null = null;
      if (typeof raw.dueAt === 'string' && !Number.isNaN(Date.parse(raw.dueAt))) {
        dueAt = new Date(raw.dueAt).toISOString();
      }
      const hasExplicitTime = Boolean(dueAt && raw.hasExplicitTime !== false);
      const recurrence: RecurrenceType =
        dueAt && typeof raw.recurrence === 'string' && VALID_RECURRENCES.has(raw.recurrence as RecurrenceType)
          ? (raw.recurrence as RecurrenceType)
          : 'none';
      const recurrenceIntervalDays =
        recurrence === 'custom' && typeof raw.recurrenceIntervalDays === 'number'
          ? Math.max(1, Math.min(365, Math.round(raw.recurrenceIntervalDays)))
          : null;
      const isFavourite = Boolean(raw.isFavourite);

      const typeLabel = itemType.charAt(0).toUpperCase() + itemType.slice(1);
      const diffs: AiActionFieldDiff[] = [
        { field: 'itemType', label: 'Type', before: null, after: typeLabel },
        { field: 'category', label: 'Category', before: null, after: resolvedCatName },
      ];
      if (dueAt) {
        diffs.push({
          field: 'dueAt',
          label: itemType === 'reminder' ? 'Remind at' : 'Due',
          before: null,
          after: formatIsoForDisplay(dueAt, tz),
        });
      }
      if (recurrence !== 'none') {
        diffs.push({
          field: 'recurrence',
          label: 'Repeat',
          before: null,
          after:
            recurrence === 'custom' && recurrenceIntervalDays
              ? `Every ${recurrenceIntervalDays} days`
              : recurrence,
        });
      }
      if (isFavourite) {
        diffs.push({ field: 'isFavourite', label: 'Favourite', before: null, after: 'Yes' });
      }
      if (description) {
        diffs.push({ field: 'description', label: 'Details', before: null, after: description });
      }

      actions.push({
        actionId,
        type: 'CREATE',
        entityType: 'item',
        destinationLabel: `${typeLabel}s · ${resolvedCatName}`,
        recordTitle: title,
        summary: `Create ${itemType} "${title}" in ${resolvedCatName}`,
        isDestructive: false,
        diffs,
        payload: {
          title,
          description,
          itemType,
          categoryId: resolvedCatId,
          categoryName: resolvedCatName,
          dueAt,
          hasExplicitTime,
          recurrence,
          recurrenceIntervalDays,
          isFavourite,
        },
      });
      continue;
    }

    if (type === 'UPDATE') {
      const targetId =
        (typeof raw.targetId === 'string' && raw.targetId.trim()) ||
        (Array.isArray(raw.targetIds) && typeof raw.targetIds[0] === 'string'
          ? raw.targetIds[0].trim()
          : '');
      const existing = targetId ? itemById.get(targetId) : undefined;
      if (!existing) continue;

      const patch: Record<string, unknown> = { targetId: existing.id };
      const diffs: AiActionFieldDiff[] = [];

      if (typeof raw.title === 'string' && raw.title.trim()) {
        const nextTitle = raw.title.trim().slice(0, 200);
        if (nextTitle !== existing.title) {
          patch.title = nextTitle;
          diffs.push({ field: 'title', label: 'Title', before: existing.title, after: nextTitle });
        }
      }

      if (typeof raw.description === 'string') {
        const nextDesc = raw.description.trim().slice(0, 3500);
        if (nextDesc !== (existing.description || '')) {
          patch.description = nextDesc;
          diffs.push({
            field: 'description',
            label: 'Description',
            before: existing.description || 'None',
            after: nextDesc || 'None',
          });
        }
      }

      if (typeof raw.itemType === 'string' && VALID_ITEM_TYPES.has(raw.itemType as ItemType)) {
        if (raw.itemType !== existing.itemType) {
          patch.itemType = raw.itemType;
          diffs.push({
            field: 'itemType',
            label: 'Type',
            before: existing.itemType,
            after: raw.itemType,
          });
        }
      }

      if (typeof raw.status === 'string' && VALID_ITEM_STATUSES.has(raw.status as ItemStatus)) {
        if (raw.status !== existing.status) {
          patch.status = raw.status;
          diffs.push({
            field: 'status',
            label: 'Status',
            before: existing.status,
            after: raw.status,
          });
        }
      }

      const currentCatName = catById.get(existing.categoryId)?.name || 'Inbox';
      if (typeof raw.categoryId === 'string' && catById.has(raw.categoryId)) {
        const targetCat = catById.get(raw.categoryId)!;
        if (targetCat.id !== existing.categoryId) {
          patch.categoryId = targetCat.id;
          patch.categoryName = targetCat.name;
          diffs.push({
            field: 'category',
            label: 'Category',
            before: currentCatName,
            after: targetCat.name,
          });
        }
      } else if (typeof raw.categoryName === 'string' && raw.categoryName.trim()) {
        const lower = raw.categoryName.trim().toLowerCase();
        const targetCat = catByLowerName.get(lower);
        if (targetCat && targetCat.id !== existing.categoryId) {
          patch.categoryId = targetCat.id;
          patch.categoryName = targetCat.name;
          diffs.push({
            field: 'category',
            label: 'Category',
            before: currentCatName,
            after: targetCat.name,
          });
        } else if (pendingNewCategories.has(lower)) {
          const pendingName = pendingNewCategories.get(lower)!;
          patch.categoryId = '';
          patch.categoryName = pendingName;
          diffs.push({
            field: 'category',
            label: 'Category',
            before: currentCatName,
            after: pendingName,
          });
        }
      }

      if (raw.clearDueAt) {
        if (existing.dueAt) {
          patch.dueAt = null;
          patch.hasExplicitTime = false;
          diffs.push({
            field: 'dueAt',
            label: 'Date & time',
            before: formatIsoForDisplay(existing.dueAt, tz),
            after: 'Cleared',
          });
        }
      } else if (typeof raw.dueAt === 'string' && !Number.isNaN(Date.parse(raw.dueAt))) {
        const nextIso = new Date(raw.dueAt).toISOString();
        if (nextIso !== existing.dueAt) {
          patch.dueAt = nextIso;
          patch.hasExplicitTime = raw.hasExplicitTime !== false;
          diffs.push({
            field: 'dueAt',
            label: raw.isReminderRequest || existing.itemType === 'reminder' ? 'Reminder time' : 'Due date & time',
            before: formatIsoForDisplay(existing.dueAt, tz),
            after: formatIsoForDisplay(nextIso, tz),
          });
        }
      }

      if (typeof raw.isFavourite === 'boolean' && raw.isFavourite !== Boolean(existing.isFavourite)) {
        patch.isFavourite = raw.isFavourite;
        diffs.push({
          field: 'isFavourite',
          label: 'Favourite',
          before: existing.isFavourite ? 'Yes' : 'No',
          after: raw.isFavourite ? 'Yes' : 'No',
        });
      }

      if (typeof raw.recurrence === 'string' && VALID_RECURRENCES.has(raw.recurrence as RecurrenceType)) {
        if (raw.recurrence !== (existing.recurrence || 'none')) {
          patch.recurrence = raw.recurrence;
          if (raw.recurrence === 'custom' && typeof raw.recurrenceIntervalDays === 'number') {
            patch.recurrenceIntervalDays = Math.max(1, Math.min(365, Math.round(raw.recurrenceIntervalDays)));
          }
          diffs.push({
            field: 'recurrence',
            label: 'Repeat',
            before: existing.recurrence || 'none',
            after: raw.recurrence,
          });
        }
      }

      if (diffs.length === 0) continue;

      const typeLabel = existing.itemType.charAt(0).toUpperCase() + existing.itemType.slice(1);
      actions.push({
        actionId,
        type: 'UPDATE',
        entityType: 'item',
        destinationLabel: raw.isReminderRequest ? `Reminders · ${currentCatName}` : `${typeLabel}s · ${currentCatName}`,
        recordTitle: existing.title,
        summary: `Update ${existing.itemType} "${existing.title}"`,
        isDestructive: false,
        targets: [
          {
            id: existing.id,
            title: existing.title,
            entityType: 'item',
            subtitle: `${typeLabel} in ${currentCatName}`,
          },
        ],
        diffs,
        payload: patch,
      });
      continue;
    }

    if (type === 'DELETE') {
      const rawIds = [
        ...(typeof raw.targetId === 'string' ? [raw.targetId] : []),
        ...(Array.isArray(raw.targetIds) ? raw.targetIds : []),
      ];
      const uniqueIds = Array.from(
        new Set(rawIds.filter((id): id is string => typeof id === 'string' && itemById.has(id))),
      ).slice(0, MAX_BULK_DELETE_TARGETS);
      if (uniqueIds.length === 0) continue;

      const targets: AiActionTargetRef[] = uniqueIds.map((id) => {
        const it = itemById.get(id)!;
        const cName = catById.get(it.categoryId)?.name || 'Inbox';
        return {
          id: it.id,
          title: it.title,
          entityType: 'item',
          subtitle: `${it.itemType} · ${cName}${it.status === 'completed' ? ' · Completed' : ''}`,
        };
      });

      actions.push({
        actionId,
        type: 'DELETE',
        entityType: 'item',
        destinationLabel:
          targets.length === 1
            ? `${itemById.get(uniqueIds[0])!.itemType} · ${catById.get(itemById.get(uniqueIds[0])!.categoryId)?.name || 'Inbox'}`
            : `Items (${targets.length} records)`,
        recordTitle:
          targets.length === 1 ? targets[0].title : `${targets.length} items`,
        summary:
          targets.length === 1
            ? `Delete "${targets[0].title}"`
            : `Delete ${targets.length} items`,
        isDestructive: true,
        targets,
        diffs: [],
        payload: { targetIds: uniqueIds },
      });
    }
  }

  if (actions.length === 0) return null;

  const proposalId = `prop_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const expiresAt = new Date(Date.now() + PROPOSAL_TTL_MS).toISOString();
  const approvalToken = computeProposalApprovalToken({
    userId: params.userId,
    proposalId,
    expiresAt,
    actions,
  });

  const hasDestructiveActions = actions.some((a) => a.isDestructive);
  const summary =
    actions.length === 1
      ? actions[0].summary
      : `${actions.length} actions prepared for your approval`;

  return {
    proposalId,
    expiresAt,
    approvalToken,
    summary,
    hasDestructiveActions,
    actions,
  };
}

// =========================================================================
// SECURE BACKEND EXECUTION ENGINE (Idempotent + Ownership & RLS Enforced)
// =========================================================================

const inFlightProposals = new Set<string>();
const executedProposalsCache = new Map<string, AiActionExecutionResponse>();

function isMissingExecutionsTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === 'PGRST205' ||
    error.code === '42P01' ||
    Boolean(error.message?.includes('Could not find the table')) ||
    Boolean(error.message?.includes('does not exist'))
  );
}

export async function executeApprovedActionBundle(params: {
  supabase: SupabaseClient;
  userId: string;
  proposalId: string;
  expiresAt: string;
  approvalToken: string;
  actions: AiActionProposalBundle['actions'];
  approvedActionIds: string[];
}): Promise<{ statusCode: number; response?: AiActionExecutionResponse; error?: string; code?: string }> {
  const { supabase, userId, proposalId, expiresAt, approvalToken, actions, approvedActionIds } = params;

  if (!proposalId || !expiresAt || !approvalToken || !Array.isArray(actions) || actions.length === 0) {
    return {
      statusCode: 400,
      code: 'INVALID_PROPOSAL',
      error: 'Missing required approval payload.',
    };
  }

  const verification = verifyProposalApprovalToken({
    userId,
    proposalId,
    expiresAt,
    actions,
    approvalToken,
  });
  if (!verification.valid) {
    return {
      statusCode: 400,
      code: 'INVALID_APPROVAL_SIGNATURE',
      error: verification.reason || 'Approval verification failed.',
    };
  }

  const approvedSet = new Set(
    (Array.isArray(approvedActionIds) ? approvedActionIds : []).filter(
      (id): id is string => typeof id === 'string',
    ),
  );
  const selectedActions = actions.filter((a) => approvedSet.has(a.actionId));
  if (selectedActions.length === 0) {
    return {
      statusCode: 400,
      code: 'NO_ACTIONS_SELECTED',
      error: 'Select at least one action to apply.',
    };
  }

  const cacheKey = `${userId}:${proposalId}`;

  // 1. Check in-memory duplicate / concurrent execution guard
  const cachedOutcome = executedProposalsCache.get(cacheKey);
  if (cachedOutcome) {
    return {
      statusCode: 200,
      response: { ...cachedOutcome, alreadyExecuted: true },
    };
  }
  if (inFlightProposals.has(cacheKey)) {
    return {
      statusCode: 409,
      code: 'EXECUTION_IN_PROGRESS',
      error: 'These approved actions are already being applied. Please wait a moment.',
    };
  }

  // 2. Check persistent Supabase idempotency table if migrated
  const { data: existingExec, error: execLookupErr } = await supabase
    .from('ai_action_executions')
    .select('outcome')
    .eq('user_id', userId)
    .eq('proposal_id', proposalId)
    .maybeSingle();

  if (!execLookupErr && existingExec?.outcome && typeof existingExec.outcome === 'object') {
    const saved = existingExec.outcome as AiActionExecutionResponse;
    executedProposalsCache.set(cacheKey, saved);
    return {
      statusCode: 200,
      response: { ...saved, alreadyExecuted: true },
    };
  }

  inFlightProposals.add(cacheKey);
  try {
    // Load fresh owned categories for reliable Inbox fallback & batch category lookup
    const { data: ownedCats } = await supabase
      .from('categories')
      .select('id, name, is_system_inbox')
      .eq('user_id', userId);

    const catByLowerName = new Map<string, { id: string; name: string; isSystemInbox: boolean }>();
    const catById = new Map<string, { id: string; name: string; isSystemInbox: boolean }>();
    let inboxId = '';

    for (const c of (ownedCats || []) as Array<{ id: string; name: string; is_system_inbox: boolean }>) {
      const entry = { id: c.id, name: c.name, isSystemInbox: Boolean(c.is_system_inbox) };
      catById.set(c.id, entry);
      catByLowerName.set(c.name.toLowerCase(), entry);
      if (entry.isSystemInbox || entry.name.toLowerCase() === 'inbox') {
        inboxId = entry.id;
      }
    }

    // Run CREATE_CATEGORY actions first so items created in the same batch can reference them
    const ordered = [
      ...selectedActions.filter((a) => a.type === 'CREATE_CATEGORY'),
      ...selectedActions.filter((a) => a.type !== 'CREATE_CATEGORY'),
    ];

    const results: AiActionItemResult[] = [];

    for (const action of ordered) {
      try {
        const p = action.payload || {};

        if (action.type === 'CREATE_CATEGORY') {
          const name = String(p.name || '').trim().slice(0, 60);
          if (!name) throw new Error('Category name is required.');
          const existing = catByLowerName.get(name.toLowerCase());
          if (existing) {
            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'category',
              recordTitle: existing.name,
              ok: true,
              message: `Category "${existing.name}" already existed and was reused.`,
              createdId: existing.id,
            });
            continue;
          }

          const icon =
            typeof p.icon === 'string' && VALID_CATEGORY_ICONS.has(p.icon as CategoryIconName)
              ? p.icon
              : 'folder';
          const color =
            typeof p.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(p.color) ? p.color : '#8215F5';

          const { data: created, error } = await supabase
            .from('categories')
            .insert({
              user_id: userId,
              name,
              icon,
              color,
              is_system_inbox: false,
            })
            .select('id, name, is_system_inbox')
            .single();

          if (error || !created) throw new Error(error?.message || 'Could not create category.');
          const entry = { id: created.id as string, name: created.name as string, isSystemInbox: false };
          catById.set(entry.id, entry);
          catByLowerName.set(entry.name.toLowerCase(), entry);

          results.push({
            actionId: action.actionId,
            type: action.type,
            entityType: 'category',
            recordTitle: entry.name,
            ok: true,
            message: `Created category "${entry.name}".`,
            createdId: entry.id,
          });
          continue;
        }

        if (action.type === 'UPDATE_CATEGORY') {
          const targetId = String(p.targetId || '');
          const owned = catById.get(targetId);
          if (!owned) throw new Error('Category not found.');
          if (owned.isSystemInbox || owned.name.toLowerCase() === 'inbox') {
            throw new Error('The Inbox category cannot be modified.');
          }
          const dbPatch: Record<string, unknown> = {};
          if (typeof p.name === 'string' && p.name.trim()) dbPatch.name = p.name.trim().slice(0, 60);
          if (typeof p.color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(p.color)) dbPatch.color = p.color;
          if (typeof p.icon === 'string' && VALID_CATEGORY_ICONS.has(p.icon as CategoryIconName)) {
            dbPatch.icon = p.icon;
          }
          const { error } = await supabase
            .from('categories')
            .update(dbPatch)
            .eq('id', targetId)
            .eq('user_id', userId);
          if (error) throw new Error(error.message);

          results.push({
            actionId: action.actionId,
            type: action.type,
            entityType: 'category',
            recordTitle: (dbPatch.name as string) || owned.name,
            ok: true,
            message: `Updated category "${(dbPatch.name as string) || owned.name}".`,
          });
          continue;
        }

        if (action.type === 'DELETE_CATEGORY') {
          const targetId = String(p.targetId || '');
          const owned = catById.get(targetId);
          if (!owned) throw new Error('Category not found.');
          if (owned.isSystemInbox || owned.name.toLowerCase() === 'inbox') {
            throw new Error('The system Inbox category cannot be deleted.');
          }
          if (inboxId) {
            await supabase
              .from('items')
              .update({ category_id: inboxId })
              .eq('user_id', userId)
              .eq('category_id', targetId);
          }
          const { error } = await supabase
            .from('categories')
            .delete()
            .eq('id', targetId)
            .eq('user_id', userId);
          if (error) throw new Error(error.message);

          results.push({
            actionId: action.actionId,
            type: action.type,
            entityType: 'category',
            recordTitle: owned.name,
            ok: true,
            message: `Deleted category "${owned.name}" (any items were moved to Inbox).`,
          });
          continue;
        }

        // EVENTS
        if (action.entityType === 'event') {
          if (action.type === 'CREATE') {
            const title = String(p.title || '').trim().slice(0, 200);
            const eventDate = String(p.eventDate || '').trim();
            if (!title || !isValidYmd(eventDate)) throw new Error('Invalid event title or date.');
            const eventTime = normalizeTimeHHMM(p.eventTime);
            const links = sanitizeEventLinks(p.links);
            const reminderEnabled = Boolean(p.reminderEnabled && p.reminderAt);

            const { data: created, error } = await supabase
              .from('events')
              .insert({
                user_id: userId,
                title,
                location: String(p.location || '').trim().slice(0, 240),
                event_date: eventDate,
                event_time: eventTime,
                reminder_enabled: reminderEnabled,
                reminder_preset: reminderEnabled ? String(p.reminderPreset || 'custom') : 'none',
                reminder_at: reminderEnabled ? String(p.reminderAt) : null,
                reminder_delivered_at: null,
                description: String(p.description || '').trim().slice(0, 4000),
                links,
              })
              .select('id')
              .single();

            if (error || !created) {
              if (isMissingExecutionsTable(error)) {
                throw new Error(
                  'Events table is not set up in Supabase yet. Run the SQL migration first.',
                );
              }
              throw new Error(error?.message || 'Could not create event.');
            }

            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'event',
              recordTitle: title,
              ok: true,
              message: `Created event "${title}".`,
              createdId: created.id as string,
            });
            continue;
          }

          if (action.type === 'UPDATE') {
            const targetId = String(p.targetId || '');
            if (!targetId) throw new Error('Event ID missing.');
            const dbPatch: Record<string, unknown> = {};
            if (typeof p.title === 'string' && p.title.trim()) dbPatch.title = p.title.trim().slice(0, 200);
            if (isValidYmd(p.eventDate)) dbPatch.event_date = p.eventDate;
            if ('eventTime' in p) dbPatch.event_time = normalizeTimeHHMM(p.eventTime);
            if (typeof p.location === 'string') dbPatch.location = p.location.trim().slice(0, 240);
            if (typeof p.description === 'string') dbPatch.description = p.description.trim().slice(0, 4000);
            if (Array.isArray(p.links)) dbPatch.links = sanitizeEventLinks(p.links);
            if ('reminderEnabled' in p) {
              const enabled = Boolean(p.reminderEnabled && p.reminderAt);
              dbPatch.reminder_enabled = enabled;
              dbPatch.reminder_preset = enabled ? String(p.reminderPreset || 'custom') : 'none';
              dbPatch.reminder_at = enabled ? String(p.reminderAt) : null;
              dbPatch.reminder_delivered_at = null;
            }

            const { data: updated, error } = await supabase
              .from('events')
              .update(dbPatch)
              .eq('id', targetId)
              .eq('user_id', userId)
              .select('id, title')
              .maybeSingle();

            if (error || !updated) throw new Error(error?.message || 'Event not found or could not be updated.');

            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'event',
              recordTitle: (updated.title as string) || action.recordTitle,
              ok: true,
              message: `Updated event "${(updated.title as string) || action.recordTitle}".`,
            });
            continue;
          }

          if (action.type === 'DELETE') {
            const targetIds = Array.isArray(p.targetIds)
              ? p.targetIds.filter((id): id is string => typeof id === 'string').slice(0, MAX_BULK_DELETE_TARGETS)
              : [];
            if (targetIds.length === 0) throw new Error('No events specified to delete.');

            const { error, count } = await supabase
              .from('events')
              .delete({ count: 'exact' })
              .in('id', targetIds)
              .eq('user_id', userId);

            if (error) throw new Error(error.message);

            const deletedCount = count ?? targetIds.length;
            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'event',
              recordTitle: action.recordTitle,
              ok: true,
              message:
                deletedCount === 1
                  ? `Deleted event "${action.recordTitle}".`
                  : `Deleted ${deletedCount} events.`,
              affectedCount: deletedCount,
            });
            continue;
          }
        }

        // ITEMS (task, idea, note, reminder)
        if (action.entityType === 'item') {
          if (action.type === 'CREATE') {
            const title = String(p.title || '').trim().slice(0, 200);
            if (!title) throw new Error('Title is required.');
            const itemType: ItemType =
              typeof p.itemType === 'string' && VALID_ITEM_TYPES.has(p.itemType as ItemType)
                ? (p.itemType as ItemType)
                : 'task';

            let resolvedCatId =
              typeof p.categoryId === 'string' && catById.has(p.categoryId) ? p.categoryId : '';
            if (!resolvedCatId && typeof p.categoryName === 'string') {
              resolvedCatId = catByLowerName.get(p.categoryName.trim().toLowerCase())?.id || '';
            }
            if (!resolvedCatId) resolvedCatId = inboxId;
            if (!resolvedCatId) throw new Error('No destination category found.');

            const dueAt =
              typeof p.dueAt === 'string' && !Number.isNaN(Date.parse(p.dueAt))
                ? new Date(p.dueAt).toISOString()
                : null;
            const hasExplicitTime = Boolean(dueAt && p.hasExplicitTime !== false);

            const { data: created, error } = await supabase
              .from('items')
              .insert({
                user_id: userId,
                category_id: resolvedCatId,
                title,
                description: String(p.description || '').trim().slice(0, 3500),
                item_type: itemType,
                status: 'pending',
                is_favourite: Boolean(p.isFavourite),
                due_at: dueAt,
                has_explicit_time: hasExplicitTime,
              })
              .select('id')
              .single();

            if (error || !created) throw new Error(error?.message || 'Could not create item.');

            if (dueAt) {
              const recurrence =
                typeof p.recurrence === 'string' && VALID_RECURRENCES.has(p.recurrence as RecurrenceType)
                  ? p.recurrence
                  : 'none';
              await supabase.from('reminders').insert({
                user_id: userId,
                item_id: created.id,
                scheduled_at: dueAt,
                recurrence,
                recurrence_interval_days:
                  recurrence === 'custom' && typeof p.recurrenceIntervalDays === 'number'
                    ? p.recurrenceIntervalDays
                    : null,
                status: 'pending',
              });
            }

            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'item',
              recordTitle: title,
              ok: true,
              message: `Created ${itemType} "${title}".`,
              createdId: created.id as string,
            });
            continue;
          }

          if (action.type === 'UPDATE') {
            const targetId = String(p.targetId || '');
            if (!targetId) throw new Error('Item ID missing.');

            const dbPatch: Record<string, unknown> = {};
            if (typeof p.title === 'string' && p.title.trim()) dbPatch.title = p.title.trim().slice(0, 200);
            if (typeof p.description === 'string') dbPatch.description = p.description.trim().slice(0, 3500);
            if (typeof p.itemType === 'string' && VALID_ITEM_TYPES.has(p.itemType as ItemType)) {
              dbPatch.item_type = p.itemType;
            }
            if (typeof p.status === 'string' && VALID_ITEM_STATUSES.has(p.status as ItemStatus)) {
              dbPatch.status = p.status;
              dbPatch.completed_at = p.status === 'completed' ? new Date().toISOString() : null;
            }
            if (typeof p.categoryId === 'string' && catById.has(p.categoryId)) {
              dbPatch.category_id = p.categoryId;
            } else if (typeof p.categoryName === 'string') {
              const found = catByLowerName.get(p.categoryName.trim().toLowerCase());
              if (found) dbPatch.category_id = found.id;
            }
            if ('dueAt' in p) {
              dbPatch.due_at = p.dueAt ? new Date(String(p.dueAt)).toISOString() : null;
              dbPatch.has_explicit_time = Boolean(p.dueAt && p.hasExplicitTime !== false);
            }
            if (typeof p.isFavourite === 'boolean') {
              dbPatch.is_favourite = p.isFavourite;
            }

            const { data: updated, error } = await supabase
              .from('items')
              .update(dbPatch)
              .eq('id', targetId)
              .eq('user_id', userId)
              .select('id, title, due_at')
              .maybeSingle();

            if (error || !updated) throw new Error(error?.message || 'Item not found or could not be updated.');

            // Sync primary reminder if dueAt or recurrence changed
            if ('dueAt' in p || 'recurrence' in p) {
              const nextDue = (updated.due_at as string | null) ?? null;
              const { data: existingRems } = await supabase
                .from('reminders')
                .select('id')
                .eq('item_id', targetId)
                .eq('user_id', userId)
                .order('created_at', { ascending: true })
                .limit(1);

              const firstRemId = existingRems?.[0]?.id as string | undefined;
              if (!nextDue) {
                if (firstRemId) {
                  await supabase.from('reminders').delete().eq('id', firstRemId).eq('user_id', userId);
                }
              } else {
                const remPatch: Record<string, unknown> = {
                  scheduled_at: nextDue,
                  status: 'pending',
                  delivered_at: null,
                };
                if (typeof p.recurrence === 'string' && VALID_RECURRENCES.has(p.recurrence as RecurrenceType)) {
                  remPatch.recurrence = p.recurrence;
                  remPatch.recurrence_interval_days =
                    p.recurrence === 'custom' && typeof p.recurrenceIntervalDays === 'number'
                      ? p.recurrenceIntervalDays
                      : null;
                }
                if (firstRemId) {
                  await supabase
                    .from('reminders')
                    .update(remPatch)
                    .eq('id', firstRemId)
                    .eq('user_id', userId);
                } else {
                  await supabase.from('reminders').insert({
                    user_id: userId,
                    item_id: targetId,
                    scheduled_at: nextDue,
                    recurrence: (remPatch.recurrence as string) || 'none',
                    recurrence_interval_days: (remPatch.recurrence_interval_days as number | null) ?? null,
                    status: 'pending',
                  });
                }
              }
            }

            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'item',
              recordTitle: (updated.title as string) || action.recordTitle,
              ok: true,
              message: `Updated "${(updated.title as string) || action.recordTitle}".`,
            });
            continue;
          }

          if (action.type === 'DELETE') {
            const targetIds = Array.isArray(p.targetIds)
              ? p.targetIds.filter((id): id is string => typeof id === 'string').slice(0, MAX_BULK_DELETE_TARGETS)
              : [];
            if (targetIds.length === 0) throw new Error('No items specified to delete.');

            const { error, count } = await supabase
              .from('items')
              .delete({ count: 'exact' })
              .in('id', targetIds)
              .eq('user_id', userId);

            if (error) throw new Error(error.message);

            const deletedCount = count ?? targetIds.length;
            results.push({
              actionId: action.actionId,
              type: action.type,
              entityType: 'item',
              recordTitle: action.recordTitle,
              ok: true,
              message:
                deletedCount === 1
                  ? `Deleted "${action.recordTitle}".`
                  : `Deleted ${deletedCount} items.`,
              affectedCount: deletedCount,
            });
            continue;
          }
        }
      } catch (err: unknown) {
        results.push({
          actionId: action.actionId,
          type: action.type,
          entityType: action.entityType,
          recordTitle: action.recordTitle,
          ok: false,
          message: err instanceof Error ? err.message : 'Action could not be completed.',
        });
      }
    }

    const succeededCount = results.filter((r) => r.ok).length;
    const failedCount = results.filter((r) => !r.ok).length;
    const summary =
      failedCount === 0
        ? succeededCount === 1
          ? results[0].message
          : `Successfully applied all ${succeededCount} approved actions.`
        : succeededCount === 0
          ? `Could not apply ${failedCount === 1 ? 'this action' : `any of the ${failedCount} actions`}.`
          : `Applied ${succeededCount} of ${results.length} actions (${failedCount} failed).`;

    const response: AiActionExecutionResponse = {
      proposalId,
      ok: failedCount === 0,
      summary,
      results,
      succeededCount,
      failedCount,
    };

    // Only lock idempotency if at least one action succeeded (so transient total failures can be retried)
    if (succeededCount > 0) {
      executedProposalsCache.set(cacheKey, response);
      if (executedProposalsCache.size > 300) {
        const oldestKey = executedProposalsCache.keys().next().value;
        if (oldestKey) executedProposalsCache.delete(oldestKey);
      }

      const { error: saveExecErr } = await supabase.from('ai_action_executions').insert({
        user_id: userId,
        proposal_id: proposalId,
        action_count: selectedActions.length,
        outcome: response,
      });
      if (saveExecErr && !isMissingExecutionsTable(saveExecErr)) {
        console.warn('[Kova AI Actions] Could not persist idempotency record:', saveExecErr.message);
      }
    }

    return { statusCode: 200, response };
  } finally {
    inFlightProposals.delete(cacheKey);
  }
}
