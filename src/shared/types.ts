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
  dueByAt?: string | null;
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

// =========================================================================
// Proactive Personal AI Assistant, Recommendations, Insights & Habits Types
// =========================================================================

export interface Habit {
  id: string;
  userId: string;
  name: string;
  targetDaysPerWeek: number;
  color: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HabitLog {
  id: string;
  userId: string;
  habitId: string;
  loggedDate: string; // YYYY-MM-DD in user's local timezone
  createdAt: string;
}

export type RecommendationCategory =
  | 'category'
  | 'task'
  | 'organization'
  | 'productivity'
  | 'growth';

export type RecommendationStatus = 'pending' | 'applied' | 'dismissed';

export type RecommendationActionType =
  | 'merge_categories'
  | 'create_category'
  | 'rename_category'
  | 'reassign_items'
  | 'delete_duplicate_items'
  | 'prioritize_items'
  | 'reschedule_items'
  | 'create_habit';

export interface RecommendationAction {
  type: RecommendationActionType;
  description: string;
  // Category operations
  sourceCategoryNames?: string[];
  targetCategoryName?: string;
  newCategoryColor?: string;
  newCategoryIcon?: CategoryIconName;
  // Item operations
  itemIds?: string[];
  itemTitles?: string[];
  dueAt?: string | null;
  markFavourite?: boolean;
  // Habit creation
  habitName?: string;
  targetDaysPerWeek?: number;
}

export interface AiRecommendation {
  id: string;
  category: RecommendationCategory;
  title: string;
  summary: string;
  reason: string;
  expectedBenefit: string;
  proposedChanges: RecommendationAction[];
  isDestructive: boolean;
  status: RecommendationStatus;
  createdAt: string;
  appliedAt?: string | null;
}

export interface AiConversation {
  id: string;
  userId: string;
  title: string;
  summary: string;
  summaryMessageCount: number;
  messageCount: number;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiChatMessage {
  id: string;
  conversationId?: string;
  role: 'user' | 'assistant';
  content: string;
  clientMessageId?: string | null;
  createdAt: string;
  actionProposal?: AiActionProposalBundle | null;
  proposalStatus?: AiActionProposalStatus;
  executionOutcome?: AiActionExecutionResponse | null;
}

export interface WeeklyReviewReport {
  generatedAt: string;
  periodLabel: string;
  headline: string;
  accomplished: string[];
  unfinished: string[];
  topCategories: Array<{ name: string; count: number; note: string }>;
  productivityTrend: string;
  consistencyNote: string;
  keyIdeas: string[];
  nextWeekPriorities: string[];
}

export interface ProductivityFactor {
  label: string;
  valueLabel: string;
  score: number;
  weight: number;
  detail: string;
}

export interface DailyActivityPoint {
  date: string; // YYYY-MM-DD
  label: string; // Mon, Tue, ...
  completed: number;
  habitsDone: number;
}

export interface ProductivityMetrics {
  hasEnoughData: boolean;
  overallScore: number | null;
  todayScore: number | null;
  weeklyScore: number | null;
  monthlyScore: number | null;
  completedTotal: number;
  completedToday: number;
  completedThisWeek: number;
  completedThisMonth: number;
  pendingTasks: number;
  overdueTasks: number;
  ideasAndNotesCount: number;
  activeDaysLast7: number;
  activeDaysLast30: number;
  habitConsistencyPercent: number | null;
  trendDirection: 'up' | 'steady' | 'down' | 'insufficient';
  trendLabel: string;
  explanation: string;
  factors: ProductivityFactor[];
  last7Days: DailyActivityPoint[];
}

// =========================================================================
// Multi-Provider AI & Encrypted API Key Manager Types
// =========================================================================

export type AiProviderId = 'gemini' | 'openai' | 'openrouter' | 'anthropic' | 'deepseek' | 'custom';
export type ActiveAiProviderId = 'gemini' | 'openai' | 'custom';
export type VoiceAiProviderId = 'gemini' | 'openai';

export type AiKeyStatus =
  | 'connected'
  | 'temporarily_unavailable'
  | 'invalid'
  | 'quota_exceeded'
  | 'rate_limited'
  | 'model_error'
  | 'error'
  | 'disabled';

export type AiKeyErrorCategory =
  | 'auth_invalid'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'timeout'
  | 'outage'
  | 'model_not_found'
  | 'model_access'
  | 'bad_request'
  | 'internal';

export interface MaskedAiProviderKey {
  id: string;
  provider: ActiveAiProviderId;
  label: string;
  maskedKey: string;
  baseUrl?: string | null;
  defaultModel?: string | null;
  enabled: boolean;
  status: AiKeyStatus;
  lastTestedAt: string | null;
  lastTestValid?: boolean | null;
  lastTestMessage?: string | null;
  lastUsedAt: string | null;
  lastError: string | null;
  lastErrorAt?: string | null;
  lastErrorCategory?: AiKeyErrorCategory | null;
  cooldownUntil?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AiFallbackEntry {
  id: string;
  provider: ActiveAiProviderId;
  keyId: string | null;
  model: string;
  enabled: boolean;
}

export interface AiProviderSettings {
  primaryProvider: ActiveAiProviderId;
  primaryKeyId: string | null;
  primaryModel: string;
  fallbackChain: AiFallbackEntry[];
  voiceProvider: VoiceAiProviderId;
  voiceKeyId: string | null;
  voiceModel: string;
  allowLegacyFallback: boolean;
  updatedAt: string | null;
}

export interface AiModelInfo {
  id: string;
  provider: ActiveAiProviderId;
  displayName: string;
  supportsChat: boolean;
  supportsJson: boolean;
  supportsAudio: boolean;
  availability: 'verified' | 'supported';
  pricingPer1M: { input: number; output: number } | null;
}

export interface AiUsageRecord {
  id: string;
  provider: ActiveAiProviderId;
  model: string;
  requestCount: number;
  successCount: number;
  errorCount: number;
  inputTokens: number | null;
  outputTokens: number | null;
  tokenReportedRequests: number;
  estimatedCostUsd: number | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  updatedAt: string;
}

export interface AiProviderManagerState {
  keys: MaskedAiProviderKey[];
  settings: AiProviderSettings;
  usage: AiUsageRecord[];
  catalogModels?: Record<ActiveAiProviderId, AiModelInfo[]>;
  encryptionConfigured: boolean;
  legacyGeminiConfigured: boolean;
  tablesReady: boolean;
}

export interface AiKeyTestResult {
  valid: boolean;
  provider: ActiveAiProviderId;
  status: AiKeyStatus;
  message: string;
  testedAt?: string;
  checksBillingQuota?: boolean;
  availableModels: AiModelInfo[];
}

export interface AiExecutionMeta {
  provider: ActiveAiProviderId;
  model: string;
  fallbackUsed: boolean;
}

// =========================================================================
// EVENTS SECTION
// =========================================================================

export type EventReminderPreset =
  | 'none'
  | 'at_time'
  | '5m'
  | '15m'
  | '30m'
  | '1h'
  | '1d'
  | 'custom';

export interface EventLink {
  label: string;
  url: string;
}

export interface KovaEvent {
  id: string;
  userId: string;
  title: string;
  location: string;
  /** Calendar date in YYYY-MM-DD (user local timezone) */
  eventDate: string;
  /** Optional 24-hour time in HH:MM (or null for all-day / untimed event) */
  eventTime: string | null;
  /** UTC ISO timestamp when reminder should trigger, or null */
  reminderAt: string | null;
  reminderEnabled: boolean;
  reminderPreset: EventReminderPreset;
  reminderDeliveredAt: string | null;
  description: string;
  links: EventLink[];
  createdAt: string;
  updatedAt: string;
}

// =========================================================================
// KOVA AI - STRUCTURED ACTION PROPOSALS & MANDATORY APPROVAL WORKFLOW
// =========================================================================

export type AiActionType =
  | 'CREATE'
  | 'UPDATE'
  | 'DELETE'
  | 'CREATE_CATEGORY'
  | 'UPDATE_CATEGORY'
  | 'DELETE_CATEGORY';

export type AiActionEntityType = 'item' | 'event' | 'category';

export type AiActionProposalStatus = 'pending' | 'applying' | 'applied' | 'partial' | 'cancelled';

export interface AiActionFieldDiff {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface AiActionTargetRef {
  id: string;
  title: string;
  entityType: AiActionEntityType;
  subtitle?: string;
}

export interface AiProposedAction {
  /** Stable identifier inside this proposal bundle (for selective removal/approval) */
  actionId: string;
  type: AiActionType;
  entityType: AiActionEntityType;
  /** Human-friendly label for destination section or category (e.g. "Events", "Tasks · Business") */
  destinationLabel: string;
  /** Primary title of the record being created, updated, or deleted */
  recordTitle: string;
  /** Short 1-line summary of the action */
  summary: string;
  isDestructive: boolean;
  /** Exact target records affected (for UPDATE / DELETE / bulk DELETE) */
  targets?: AiActionTargetRef[];
  /** Human-readable field list or old -> new diffs */
  diffs: AiActionFieldDiff[];
  /** Server-validated normalized payload executed ONLY after approval */
  payload: Record<string, unknown>;
}

export interface AiActionProposalBundle {
  proposalId: string;
  expiresAt: string;
  /** Server-signed HMAC token binding userId + proposalId + canonical actions */
  approvalToken: string;
  summary: string;
  hasDestructiveActions: boolean;
  actions: AiProposedAction[];
}

export interface AiActionItemResult {
  actionId: string;
  type: AiActionType;
  entityType: AiActionEntityType;
  recordTitle: string;
  ok: boolean;
  message: string;
  createdId?: string;
  affectedCount?: number;
}

export interface AiActionExecutionResponse {
  proposalId: string;
  ok: boolean;
  alreadyExecuted?: boolean;
  summary: string;
  results: AiActionItemResult[];
  succeededCount: number;
  failedCount: number;
}



