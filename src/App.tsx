import type { User } from '@supabase/supabase-js';
import { Bell, CheckCircle2, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BottomNav } from './components/BottomNav.tsx';
import { DesktopSidebar } from './components/DesktopSidebar.tsx';
import { HomeDashboard } from './components/HomeDashboard.tsx';
import type { InsightsSection } from './components/InsightsView.tsx';
import type { LibraryState } from './components/LibraryView.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { TopBar } from './components/TopBar.tsx';

import { useChatHistory } from './hooks/useChatHistory.ts';
import { useNotifications } from './hooks/useNotifications.ts';
import { useTheme } from './hooks/useTheme.ts';
import { aiApi } from './lib/api.ts';
import { assistantRepo } from './lib/assistantRepository.ts';
import {
  eventsRepo,
  formatEventTimeDisplay,
  type SaveEventInput,
} from './lib/eventsRepository.ts';
import { formatFriendlyDue, suggestCategoryId } from './lib/helpers.ts';
import {
  getCurrentKovaState,
  initKovaRootHistory,
  isKovaState,
  popModalHistoryIfActive,
  pushKovaState,
  pushModalHistory,
  replaceKovaState,
  resetToHomeHistory,
} from './lib/navigationHistory.ts';
import type { NavTab } from './lib/navigationItems.ts';
import { computeProductivityMetrics, getTodayYmd } from './lib/productivity.ts';
import { supabase } from './lib/supabase.ts';
import { SchemaNotInitializedError, supabaseRepo } from './lib/supabaseRepository.ts';
import type {
  AiActionProposalBundle,
  AiRecommendation,
  Category,
  CategoryIconName,
  Habit,
  HabitLog,
  Item,
  ItemType,
  KovaEvent,
  RecurrenceType,
  VoiceCaptureMode,
  VoiceInterpretationResult,
  VoiceLanguage,
  WeeklyReviewReport,
  WorkspaceBootstrap,
} from './shared/types.ts';

// Keep the initial dashboard bundle small; load auth/setup, secondary screens,
// and the voice/quick-add/AI workflows only when needed.
const AuthScreen = lazy(() =>
  import('./components/AuthScreen.tsx').then((module) => ({ default: module.AuthScreen })),
);
const SchemaSetupScreen = lazy(() =>
  import('./components/SchemaSetupScreen.tsx').then((module) => ({
    default: module.SchemaSetupScreen,
  })),
);
const LibraryView = lazy(() =>
  import('./components/LibraryView.tsx').then((module) => ({ default: module.LibraryView })),
);
const EventsView = lazy(() =>
  import('./components/EventsView.tsx').then((module) => ({ default: module.EventsView })),
);
const EventFormModal = lazy(() =>
  import('./components/EventFormModal.tsx').then((module) => ({
    default: module.EventFormModal,
  })),
);
const CategoriesView = lazy(() =>
  import('./components/CategoriesView.tsx').then((module) => ({ default: module.CategoriesView })),
);
const FavouritesView = lazy(() =>
  import('./components/FavouritesView.tsx').then((module) => ({ default: module.FavouritesView })),
);
const SettingsView = lazy(() =>
  import('./components/SettingsView.tsx').then((module) => ({ default: module.SettingsView })),
);
const QuickAddSheet = lazy(() =>
  import('./components/QuickAddSheet.tsx').then((module) => ({ default: module.QuickAddSheet })),
);
const AiAssistantModal = lazy(() =>
  import('./components/AiAssistantModal.tsx').then((module) => ({
    default: module.AiAssistantModal,
  })),
);
const InsightsView = lazy(() =>
  import('./components/InsightsView.tsx').then((module) => ({ default: module.InsightsView })),
);

interface ToastState {
  id: number;
  title: string;
  subtitle?: string;
  isReminderAlert?: boolean;
}

export default function App() {
  useTheme();
  const [bootLoading, setBootLoading] = useState(true);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceBootstrap | null>(null);
  const [needsSchemaSetup, setNeedsSchemaSetup] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Restore the last visited section after a page refresh (including installed PWA sessions).
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    try {
      const saved = sessionStorage.getItem('kova:last-navigation');
      const parsed = saved ? JSON.parse(saved) as { tab?: NavTab } : null;
      const validTabs: NavTab[] = ['home', 'library', 'events', 'categories', 'favourites', 'insights', 'settings'];
      return parsed?.tab && validTabs.includes(parsed.tab) ? parsed.tab : 'home';
    } catch {
      return 'home';
    }
  });
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(() => {
    try {
      const saved = sessionStorage.getItem('kova:last-navigation');
      const parsed = saved ? JSON.parse(saved) as { categoryId?: string | null } : null;
      return typeof parsed?.categoryId === 'string' ? parsed.categoryId : null;
    } catch {
      return null;
    }
  });

  // Quick Add modal / bottom sheet state
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddVoiceStart, setQuickAddVoiceStart] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [quickAddDefaults, setQuickAddDefaults] = useState<{
    categoryId?: string | null;
    itemType?: ItemType;
  }>({});

  // Library search & filter state
  const [libraryState, setLibraryState] = useState<LibraryState>({
    search: '',
    filter: 'all',
    categoryId: 'all',
    sort: 'newest',
    voiceBanner: null,
  });

  // Proactive Kova AI Assistant, Recommendations, Weekly Review & Habits state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiInitialTab, setAiInitialTab] = useState<'chat' | 'recommendations'>('chat');
  const [aiWeeklyContext, setAiWeeklyContext] = useState<string | null>(null);
  const [insightsSection, setInsightsSection] = useState<InsightsSection>('productivity');
  const chatHistory = useChatHistory({
    userId: authUser?.id ?? null,
    enabled: aiOpen,
  });

  const [habits, setHabits] = useState<Habit[]>([]);
  const [habitLogs, setHabitLogs] = useState<HabitLog[]>([]);
  const [recommendations, setRecommendations] = useState<AiRecommendation[]>([]);
  const [cloudTablesReady, setCloudTablesReady] = useState(true);
  const [recommendationsLoading, setRecommendationsLoading] = useState(false);
  const [recommendationsError, setRecommendationsError] = useState<string | null>(null);
  const [weeklyReview, setWeeklyReview] = useState<WeeklyReviewReport | null>(null);
  const [weeklyReviewLoading, setWeeklyReviewLoading] = useState(false);
  const [weeklyReviewError, setWeeklyReviewError] = useState<string | null>(null);

  // Dedicated Events section state
  const [events, setEvents] = useState<KovaEvent[]>([]);
  const [eventsTableReady, setEventsTableReady] = useState(true);
  const [eventModalOpen, setEventModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<KovaEvent | null>(null);

  // Confirmation toast
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alertedReminderIdsRef = useRef<Set<string>>(new Set());
  const loadedUserIdRef = useRef<string | null>(null);
  const inFlightUserIdRef = useRef<string | null>(null);
  const workspaceRef = useRef<WorkspaceBootstrap | null>(workspace);
  workspaceRef.current = workspace;
  const eventsRef = useRef<KovaEvent[]>(events);
  eventsRef.current = events;
  const authUserRef = useRef<User | null>(authUser);
  authUserRef.current = authUser;
  const {
    permission: notificationPermission,
    requestPermission: requestNotificationPermission,
    showNotification,
  } = useNotifications();

  const showToast = useCallback((title: string, subtitle?: string, isReminderAlert = false) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id: Date.now(), title, subtitle, isReminderAlert });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, isReminderAlert ? 7000 : 4200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  // Register PWA Service Worker cleanly via vite-plugin-pwa virtual module
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      import('virtual:pwa-register')
        .then(({ registerSW }) => {
          registerSW({ immediate: true });
        })
        .catch(() => {
          // Safe fallback if virtual module unavailable
        });
    }
  }, []);

  const loadWorkspaceForUser = useCallback(async (user: User, force = false) => {
    if (!force && (loadedUserIdRef.current === user.id || inFlightUserIdRef.current === user.id)) {
      return;
    }
    inFlightUserIdRef.current = user.id;
    setLoadError(null);
    setNeedsSchemaSetup(false);
    try {
      const ws = await supabaseRepo.bootstrapWorkspace(user);
      loadedUserIdRef.current = user.id;
      setWorkspace(ws);
      // Load optional assistant data (habits, logs, saved recommendations) non-blockingly
      void assistantRepo
        .loadAssistantData(user.id)
        .then((data) => {
          if (loadedUserIdRef.current !== user.id) return;
          setHabits(data.habits);
          setHabitLogs(data.habitLogs);
          setRecommendations(data.recommendations);
          setCloudTablesReady(data.cloudTablesReady);
        })
        .catch(() => {
          // Non-fatal; workspace remains fully usable
        });
      // Load dedicated Events non-blockingly
      void eventsRepo
        .listEvents(user.id)
        .then((res) => {
          if (loadedUserIdRef.current !== user.id) return;
          setEvents(res.events);
          setEventsTableReady(res.tableReady);
        })
        .catch(() => {
          // Non-fatal; workspace remains usable
        });
    } catch (err: unknown) {
      loadedUserIdRef.current = null;
      if (err instanceof SchemaNotInitializedError) {
        setNeedsSchemaSetup(true);
        setWorkspace(null);
      } else {
        setLoadError(err instanceof Error ? err.message : 'Failed to load workspace from Supabase.');
      }
    } finally {
      if (inFlightUserIdRef.current === user.id) {
        inFlightUserIdRef.current = null;
      }
    }
  }, []);

  const refreshWorkspaceAfterAiMutation = useCallback(async () => {
    const user = authUserRef.current;
    if (!user) return;
    try {
      const [ws, evRes] = await Promise.all([
        supabaseRepo.bootstrapWorkspace(user),
        eventsRepo.listEvents(user.id),
      ]);
      if (authUserRef.current?.id !== user.id) return;
      setWorkspace(ws);
      setEvents(evRes.events);
      setEventsTableReady(evRes.tableReady);
    } catch {
      // Keep existing state if transient refresh fails
    }
  }, []);

  const reloadEvents = useCallback(async () => {
    const user = authUserRef.current;
    if (!user) return;
    const res = await eventsRepo.listEvents(user.id);
    if (authUserRef.current?.id !== user.id) return;
    setEvents(res.events);
    setEventsTableReady(res.tableReady);
  }, []);

  // Listen to Supabase Auth session state (deduplicated against INITIAL_SESSION)
  useEffect(() => {
    let active = true;

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!active) return;
        const user = data.session?.user ?? null;
        setAuthUser(user);
        if (user) {
          await loadWorkspaceForUser(user);
        }
      })
      .finally(() => {
        if (active) setBootLoading(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      const user = session?.user ?? null;
      setAuthUser(user);
      if (event === 'INITIAL_SESSION' || event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED') {
        return;
      }
      if (user) {
        void loadWorkspaceForUser(user);
      } else {
        loadedUserIdRef.current = null;
        inFlightUserIdRef.current = null;
        setWorkspace(null);
        setNeedsSchemaSetup(false);
        setLoadError(null);
        setHabits([]);
        setHabitLogs([]);
        setRecommendations([]);
        setWeeklyReview(null);
        setEvents([]);
        setEventsTableReady(true);
        setEventModalOpen(false);
        setEditingEvent(null);
        setAiOpen(false);
        setAiWeeklyContext(null);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadWorkspaceForUser]);

  // Scheduled reminder watcher (stable 30s interval; updates local state directly without full workspace refetch)
  const signedInUserId = authUser?.id ?? null;
  useEffect(() => {
    if (!signedInUserId) return;

    const checkDue = async () => {
      const ws = workspaceRef.current;
      if (!ws) return;
      const now = Date.now();
      const deliveredUpdates = new Map<string, { itemId: string; advancedTo: string | null }>();

      for (const item of ws.items) {
        if (item.status !== 'pending' || !item.reminders?.length) continue;
        for (const rem of item.reminders) {
          if (rem.completed || rem.deliveryStatus === 'delivered') continue;
          const targetMs = new Date(
            rem.deliveryStatus === 'snoozed' && rem.snoozedUntil ? rem.snoozedUntil : rem.scheduledAt,
          ).getTime();
          if (
            !Number.isNaN(targetMs) &&
            targetMs <= now &&
            !alertedReminderIdsRef.current.has(`${rem.id}:${rem.scheduledAt}`)
          ) {
            alertedReminderIdsRef.current.add(`${rem.id}:${rem.scheduledAt}`);
            const catName = ws.categories.find((c) => c.id === item.categoryId)?.name || 'Inbox';
            showToast(`Reminder: ${item.title}`, catName, true);
            if (ws.profile.notificationsEnabled) {
              void showNotification(item.title, catName, rem.id);
            }
            try {
              const { advancedTo } = await supabaseRepo.markReminderDeliveredAndAdvance(
                signedInUserId,
                rem,
              );
              deliveredUpdates.set(rem.id, { itemId: item.id, advancedTo });
            } catch {
              // ignore transient reminder update error
            }
          }
        }
      }

      if (deliveredUpdates.size > 0) {
        const deliveredAt = new Date().toISOString();
        setWorkspace((prev) => {
          if (!prev) return prev;
          const applyReminderPatch = (r: (typeof prev.reminders)[number]) => {
            const upd = deliveredUpdates.get(r.id);
            if (!upd) return r;
            if (upd.advancedTo) {
              return {
                ...r,
                scheduledAt: upd.advancedTo,
                deliveryStatus: 'scheduled' as const,
                snoozedUntil: null,
                lastDeliveredAt: deliveredAt,
              };
            }
            return {
              ...r,
              deliveryStatus: 'delivered' as const,
              lastDeliveredAt: deliveredAt,
            };
          };

          const advancedItemDue = new Map<string, string>();
          for (const upd of deliveredUpdates.values()) {
            if (upd.advancedTo) advancedItemDue.set(upd.itemId, upd.advancedTo);
          }

          return {
            ...prev,
            reminders: prev.reminders.map(applyReminderPatch),
            items: prev.items.map((it) => {
              const nextDue = advancedItemDue.get(it.id);
              const nextRems = it.reminders?.map(applyReminderPatch);
              if (!nextDue && !it.reminders?.some((r) => deliveredUpdates.has(r.id))) {
                return it;
              }
              return {
                ...it,
                dueAt: nextDue ?? it.dueAt,
                reminders: nextRems,
              };
            }),
          };
        });
      }

      // Check due Event reminders
      const deliveredEventIds = new Set<string>();
      for (const ev of eventsRef.current) {
        if (!ev.reminderEnabled || !ev.reminderAt || ev.reminderDeliveredAt) continue;
        const targetMs = Date.parse(ev.reminderAt);
        const dedupKey = `event:${ev.id}:${ev.reminderAt}`;
        if (!Number.isNaN(targetMs) && targetMs <= now) {
          const firstAlert = !alertedReminderIdsRef.current.has(dedupKey);
          const subtitleParts = [
            ev.eventTime ? formatEventTimeDisplay(ev.eventTime) : 'All day',
            ev.location ? ev.location : null,
          ].filter(Boolean);
          const subtitle = subtitleParts.join(' · ') || 'Event';
          if (firstAlert) {
            alertedReminderIdsRef.current.add(dedupKey);
            showToast(`Event: ${ev.title}`, subtitle, true);
          }

          // Retry system delivery on later checks until the browser confirms it.
          if (!ws.profile.notificationsEnabled) continue;
          const notificationShown = await showNotification(
            `Event: ${ev.title}`,
            subtitle,
            `kova-event-${ev.id}`,
          );
          if (!notificationShown) continue;

          try {
            await eventsRepo.markReminderDelivered(signedInUserId, ev.id);
            deliveredEventIds.add(ev.id);
          } catch {
            // Leave it pending; a later check can retry the delivery marker.
          }
        }
      }

      if (deliveredEventIds.size > 0) {
        const deliveredIso = new Date().toISOString();
        setEvents((prev) =>
          prev.map((ev) =>
            deliveredEventIds.has(ev.id) ? { ...ev, reminderDeliveredAt: deliveredIso } : ev,
          ),
        );
      }
    };

    // Check immediately after login/load, then every 30 seconds while Kova is open.
    void checkDue();
    const interval = setInterval(() => {
      void checkDue();
    }, 30_000);

    // Mobile browsers may suspend timers in the background. Re-check as soon
    // as the user returns to Kova so overdue reminders are not missed.
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void checkDue();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [signedInUserId, showNotification, showToast]);

  // Initialize History API root state when workspace is ready & handle browser/Android Back button
  const isWorkspaceReady = Boolean(workspace);
  useEffect(() => {
    if (!isWorkspaceReady) return;
    initKovaRootHistory();
    // A full reload creates a new in-memory navigation session. Rebuild its
    // root from the section restored above instead of always starting at Home.
    replaceKovaState({ tab: activeTab, categoryId: selectedCategoryId, modal: null });

    const handlePopState = (event: PopStateEvent) => {
      if (!isKovaState(event.state)) return;
      const next = event.state;

      if (next.modal !== 'quick-add') {
        setQuickAddOpen(false);
        setEditingItem(null);
        setQuickAddVoiceStart(false);
      }
      if (next.modal !== 'ai-assistant') {
        setAiOpen(false);
      }
      if (next.modal !== 'event-modal') {
        setEventModalOpen(false);
        setEditingEvent(null);
      }
      setActiveTab(next.tab);
      setSelectedCategoryId(next.categoryId);
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [isWorkspaceReady]);

  // Keep the current section and category detail across browser refreshes.
  useEffect(() => {
    try {
      sessionStorage.setItem(
        'kova:last-navigation',
        JSON.stringify({ tab: activeTab, categoryId: selectedCategoryId }),
      );
    } catch {
      // Navigation persistence is best-effort when storage is unavailable.
    }
  }, [activeTab, selectedCategoryId]);

  // If a saved category was removed, return to the Categories overview safely.
  useEffect(() => {
    if (!workspace || activeTab !== 'categories' || !selectedCategoryId) return;
    if (!workspace.categories.some((category) => category.id === selectedCategoryId)) {
      setSelectedCategoryId(null);
    }
  }, [workspace, activeTab, selectedCategoryId]);

  const navigateToTab = useCallback(
    (tab: NavTab, opts?: { replaceIfModal?: boolean }) => {
      if (tab === 'home') {
        setQuickAddOpen(false);
        setEditingItem(null);
        setQuickAddVoiceStart(false);
        setEventModalOpen(false);
        setEditingEvent(null);
        setAiOpen(false);
        setActiveTab('home');
        setSelectedCategoryId(null);
        resetToHomeHistory();
        return;
      }

      if (tab === 'categories' && activeTab === 'categories' && selectedCategoryId !== null) {
        setSelectedCategoryId(null);
        const current = getCurrentKovaState();
        if (current?.categoryId !== null && (current?.depth ?? 0) > 0) {
          window.history.back();
        } else {
          replaceKovaState({ tab: 'categories', categoryId: null, modal: null });
        }
        return;
      }

      if (
        tab === activeTab &&
        selectedCategoryId === null &&
        !quickAddOpen &&
        !aiOpen &&
        !eventModalOpen
      ) {
        return;
      }

      setAiOpen(false);
      setEventModalOpen(false);
      setEditingEvent(null);
      setActiveTab(tab);
      setSelectedCategoryId(null);

      const currentModal = getCurrentKovaState()?.modal;
      if (
        opts?.replaceIfModal &&
        (currentModal === 'quick-add' ||
          currentModal === 'ai-assistant' ||
          currentModal === 'event-modal')
      ) {
        replaceKovaState({ tab, categoryId: null, modal: null });
      } else {
        pushKovaState({ tab, categoryId: null, modal: null });
      }
    },
    [activeTab, selectedCategoryId, quickAddOpen, aiOpen, eventModalOpen],
  );

  const handleSelectCategory = useCallback(
    (categoryId: string | null) => {
      if (categoryId === null) {
        if (selectedCategoryId === null) return;
        setSelectedCategoryId(null);
        const current = getCurrentKovaState();
        if (current?.categoryId !== null && (current?.depth ?? 0) > 0) {
          window.history.back();
        } else {
          replaceKovaState({ tab: 'categories', categoryId: null, modal: null });
        }
        return;
      }

      if (activeTab === 'categories' && selectedCategoryId === categoryId) {
        return;
      }

      // If jumping directly to a category from another tab (e.g. Home -> Areas),
      // push the Categories overview beneath it so pressing Back returns to Categories first.
      if (activeTab !== 'categories') {
        pushKovaState({ tab: 'categories', categoryId: null, modal: null });
      }
      pushKovaState({ tab: 'categories', categoryId, modal: null });
      setActiveTab('categories');
      setSelectedCategoryId(categoryId);
    },
    [activeTab, selectedCategoryId],
  );

  const openQuickAdd = useCallback(
    (opts?: { voice?: boolean; categoryId?: string | null; itemType?: ItemType }) => {
      setEditingItem(null);
      setQuickAddVoiceStart(Boolean(opts?.voice));
      // When Quick Add is opened while viewing a category folder, keep
      // new items in that folder by default (unless a caller explicitly
      // supplies another category).
      const activeCategoryId =
        activeTab === 'categories' ? selectedCategoryId : null;
      setQuickAddDefaults({
        categoryId: opts?.categoryId ?? activeCategoryId,
        itemType: opts?.itemType ?? 'task',
      });
      setQuickAddOpen(true);
      if (getCurrentKovaState()?.modal !== 'quick-add') {
        pushModalHistory('quick-add');
      }
    },
    [activeTab, selectedCategoryId],
  );

  const openEditItem = useCallback((item: Item) => {
    setEditingItem(item);
    setQuickAddVoiceStart(false);
    setQuickAddDefaults({});
    setQuickAddOpen(true);
    if (getCurrentKovaState()?.modal !== 'quick-add') {
      pushModalHistory('quick-add');
    }
  }, []);

  const closeQuickAdd = useCallback(() => {
    setQuickAddOpen(false);
    setEditingItem(null);
    setQuickAddVoiceStart(false);
    popModalHistoryIfActive('quick-add');
  }, []);

  const openAiAssistant = useCallback((tab: 'chat' | 'recommendations' = 'chat') => {
    setAiInitialTab(tab);
    setAiOpen(true);
    if (getCurrentKovaState()?.modal !== 'ai-assistant') {
      pushModalHistory('ai-assistant');
    }
  }, []);

  const closeAiAssistant = useCallback(() => {
    setAiOpen(false);
    popModalHistoryIfActive('ai-assistant');
  }, []);

  const openEventModal = useCallback((event?: KovaEvent | null) => {
    setEditingEvent(event ?? null);
    setEventModalOpen(true);
    if (getCurrentKovaState()?.modal !== 'event-modal') {
      pushModalHistory('event-modal');
    }
  }, []);

  const closeEventModal = useCallback(() => {
    setEventModalOpen(false);
    setEditingEvent(null);
    popModalHistoryIfActive('event-modal');
  }, []);

  // Fast keyboard shortcuts (N for Quick Add, V for Voice, A for Kova AI Assistant)
  useEffect(() => {
    if (!workspace) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (quickAddOpen || aiOpen || eventModalOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        openQuickAdd({ voice: false });
      } else if (e.key === 'v' || e.key === 'V') {
        e.preventDefault();
        openQuickAdd({ voice: true });
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        openAiAssistant('chat');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [workspace, quickAddOpen, aiOpen, eventModalOpen, openQuickAdd, openAiAssistant]);

  // CRUD handlers backed directly by Supabase
  const handleSaveManual = async (payload: {
    id?: string;
    title: string;
    description: string;
    itemType: ItemType;
    categoryId: string;
    isFavourite: boolean;
    dueAt: string | null;
    hasExplicitTime: boolean;
    recurrence: RecurrenceType;
    recurrenceIntervalDays: number | null;
    extraReminderTimes?: string[];
  }) => {
    if (!workspace || !authUser) return;
    const catName =
      workspace.categories.find((c) => c.id === payload.categoryId)?.name || 'Inbox';
    const tz = workspace.profile.timezone || 'Asia/Kolkata';

    if (payload.id) {
      const existing = workspace.items.find((i) => i.id === payload.id);
      if (!existing) return;
      const updated = await supabaseRepo.updateItem(
        authUser.id,
        existing,
        workspace.categories,
        payload,
      );
      setWorkspace((prev) =>
        prev
          ? { ...prev, items: prev.items.map((i) => (i.id === updated.id ? updated : i)) }
          : prev,
      );
      showToast('Updated ✓', catName);
    } else {
      const { item } = await supabaseRepo.createItem(authUser.id, workspace.categories, payload);
      setWorkspace((prev) => (prev ? { ...prev, items: [item, ...prev.items] } : prev));
      const dueStr = formatFriendlyDue(item.dueAt, item.hasExplicitTime, tz);
      const label =
        item.itemType === 'idea'
          ? 'Idea saved ✓'
          : item.itemType === 'note'
            ? 'Note saved ✓'
            : item.itemType === 'reminder'
              ? 'Reminder saved ✓'
              : 'Task saved ✓';
      showToast(label, dueStr ? `${catName} · ${dueStr}` : catName);
    }
  };

  const handleToggleComplete = useCallback(
    async (item: Item) => {
      const ws = workspaceRef.current;
      const user = authUserRef.current;
      if (!ws || !user) return;
      const nextStatus = item.status === 'completed' ? 'pending' : 'completed';
      const optimisticItem: Item = {
        ...item,
        status: nextStatus,
        completedAt: nextStatus === 'completed' ? new Date().toISOString() : null,
      };
      setWorkspace((prev) =>
        prev
          ? { ...prev, items: prev.items.map((i) => (i.id === item.id ? optimisticItem : i)) }
          : prev,
      );
      try {
        const updated = await supabaseRepo.updateItem(user.id, item, ws.categories, {
          status: nextStatus,
        });
        setWorkspace((prev) =>
          prev
            ? { ...prev, items: prev.items.map((i) => (i.id === updated.id ? updated : i)) }
            : prev,
        );
        if (nextStatus === 'completed') {
          const recurringAdvanced = updated.status === 'pending' && updated.dueAt !== item.dueAt;
          showToast(
            recurringAdvanced ? 'Completed & scheduled next ✓' : 'Completed ✓',
            updated.title,
          );
        }
      } catch (err: unknown) {
        // Rollback optimistic update on failure
        setWorkspace((prev) =>
          prev
            ? { ...prev, items: prev.items.map((i) => (i.id === item.id ? item : i)) }
            : prev,
        );
        showToast(
          'Could not update item',
          err instanceof Error ? err.message : 'Please try again.',
        );
      }
    },
    [showToast],
  );

  const handleToggleFavourite = useCallback(
    async (item: Item) => {
      const ws = workspaceRef.current;
      const user = authUserRef.current;
      if (!ws || !user) return;
      const nextFav = !item.isFavourite;
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((i) =>
                i.id === item.id ? { ...i, isFavourite: nextFav } : i,
              ),
            }
          : prev,
      );
      try {
        const updated = await supabaseRepo.updateItem(user.id, item, ws.categories, {
          isFavourite: nextFav,
        });
        setWorkspace((prev) =>
          prev
            ? { ...prev, items: prev.items.map((i) => (i.id === updated.id ? updated : i)) }
            : prev,
        );
      } catch (err: unknown) {
        setWorkspace((prev) =>
          prev
            ? { ...prev, items: prev.items.map((i) => (i.id === item.id ? item : i)) }
            : prev,
        );
        showToast(
          'Could not update favourite',
          err instanceof Error ? err.message : 'Please try again.',
        );
      }
    },
    [showToast],
  );

  const handleDeleteItem = useCallback(
    async (item: Item) => {
      const ws = workspaceRef.current;
      const user = authUserRef.current;
      if (!ws || !user) return;
      const removedReminders = ws.reminders.filter((r) => r.itemId === item.id);
      const originalIndex = ws.items.findIndex((i) => i.id === item.id);
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.filter((i) => i.id !== item.id),
              reminders: prev.reminders.filter((r) => r.itemId !== item.id),
            }
          : prev,
      );
      showToast('Deleted', item.title);
      try {
        await supabaseRepo.deleteItem(user.id, item.id);
      } catch (err: unknown) {
        // Restore deleted item and reminders if backend delete failed
        setWorkspace((prev) => {
          if (!prev) return prev;
          if (prev.items.some((i) => i.id === item.id)) return prev;
          const nextItems = [...prev.items];
          const insertAt = originalIndex >= 0 && originalIndex <= nextItems.length ? originalIndex : 0;
          nextItems.splice(insertAt, 0, item);
          return {
            ...prev,
            items: nextItems,
            reminders: [...prev.reminders, ...removedReminders],
          };
        });
        showToast(
          'Could not delete item',
          err instanceof Error ? err.message : 'Item was restored.',
        );
      }
    },
    [showToast],
  );

  const handleSnooze = useCallback(
    async (reminderId: string, option: '15m' | '1h' | 'tomorrow') => {
      const ws = workspaceRef.current;
      const user = authUserRef.current;
      if (!ws || !user) return;
      const rem = ws.items.flatMap((i) => i.reminders || []).find((r) => r.id === reminderId);
      if (!rem) return;

      let targetDate = new Date(Date.now() + 15 * 60_000);
      if (option === '1h') {
        targetDate = new Date(Date.now() + 60 * 60_000);
      } else if (option === 'tomorrow') {
        targetDate = new Date();
        targetDate.setDate(targetDate.getDate() + 1);
        targetDate.setHours(9, 0, 0, 0);
      }

      const snoozeIso = targetDate.toISOString();
      const updatedRem = await supabaseRepo.snoozeReminder(user.id, rem, snoozeIso);
      setWorkspace((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          reminders: prev.reminders.map((r) => (r.id === updatedRem.id ? updatedRem : r)),
          items: prev.items.map((item) => {
            if (item.id !== rem.itemId) return item;
            const nextReminders = (item.reminders || [])
              .map((r) => (r.id === updatedRem.id ? updatedRem : r))
              .sort(
                (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
              );
            return {
              ...item,
              dueAt: snoozeIso,
              hasExplicitTime: true,
              reminders: nextReminders,
            };
          }),
        };
      });
      showToast(
        'Reminder snoozed',
        option === '15m' ? 'In 15 minutes' : option === '1h' ? 'In 1 hour' : 'Tomorrow · 9:00 AM',
      );
    },
    [showToast],
  );

  const handleAddExtraReminder = useCallback(
    async (itemId: string, scheduledAt: string) => {
      const user = authUserRef.current;
      if (!user) return;
      const createdRem = await supabaseRepo.addReminder(user.id, itemId, scheduledAt);
      setWorkspace((prev) => {
        if (!prev) return prev;
        const nextItems = prev.items.map((item) => {
          if (item.id !== itemId) return item;
          const nextReminders = [...(item.reminders || []), createdRem].sort(
            (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
          );
          return { ...item, reminders: nextReminders };
        });
        return {
          ...prev,
          reminders: [...prev.reminders, createdRem].sort(
            (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
          ),
          items: nextItems,
        };
      });
      setEditingItem((prev) => {
        if (!prev || prev.id !== itemId) return prev;
        const nextReminders = [...(prev.reminders || []), createdRem].sort(
          (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime(),
        );
        return { ...prev, reminders: nextReminders };
      });
      showToast('Additional reminder added');
    },
    [showToast],
  );

  const handleDeleteReminder = useCallback(async (reminderId: string) => {
    const user = authUserRef.current;
    if (!user) return;
    await supabaseRepo.deleteReminder(user.id, reminderId);
    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        reminders: prev.reminders.filter((r) => r.id !== reminderId),
        items: prev.items.map((item) =>
          item.reminders?.some((r) => r.id === reminderId)
            ? { ...item, reminders: item.reminders.filter((r) => r.id !== reminderId) }
            : item,
        ),
      };
    });
    setEditingItem((prev) =>
      prev && prev.reminders?.some((r) => r.id === reminderId)
        ? { ...prev, reminders: prev.reminders.filter((r) => r.id !== reminderId) }
        : prev,
    );
  }, []);

  // AI Voice & Natural Language Execution
  const handleVoiceInterpretation = async (
    result: VoiceInterpretationResult,
  ): Promise<{ handled: boolean; keepOpenWithClarification?: string }> => {
    if (!workspace || !authUser) return { handled: false };
    const tz = workspace.profile.timezone || 'Asia/Kolkata';

    // 1. SEARCH intent
    if (result.intent === 'search') {
      const matchedCat = result.filterCategoryName
        ? workspace.categories.find(
            (c) => c.name.toLowerCase() === result.filterCategoryName!.toLowerCase(),
          )
        : null;

      let filter: LibraryState['filter'] = 'all';
      if (result.filterStatus === 'pending') filter = 'pending';
      else if (result.filterStatus === 'completed') filter = 'completed';
      else if (result.filterStatus === 'overdue') filter = 'overdue';
      else if (result.filterType === 'idea') filter = 'ideas';
      else if (result.filterType === 'note') filter = 'notes';
      else if (result.filterType === 'task' || result.filterType === 'reminder') filter = 'tasks';

      setLibraryState({
        search: matchedCat ? '' : result.searchQuery || '',
        filter,
        categoryId: matchedCat ? matchedCat.id : 'all',
        sort: 'newest',
        voiceBanner: `Voice search: “${result.transcript}”`,
      });
      navigateToTab('library', { replaceIfModal: true });
      showToast('Showing matching items', result.assistantReply || result.transcript);
      return { handled: true };
    }

    // 2. COMPLETE intent
    if (result.intent === 'complete') {
      const target = findMatchingItem(workspace.items, result.targetItemId, result.targetItemQuery);
      if (!target) {
        return {
          handled: false,
          keepOpenWithClarification: `I couldn’t find a pending task matching “${
            result.targetItemQuery || result.transcript
          }”.`,
        };
      }
      const updated = await supabaseRepo.updateItem(authUser.id, target, workspace.categories, {
        status: 'completed',
      });
      setWorkspace((prev) =>
        prev
          ? { ...prev, items: prev.items.map((i) => (i.id === updated.id ? updated : i)) }
          : prev,
      );
      showToast('Marked completed ✓', target.title);
      return { handled: true };
    }

    // 3. UPDATE intent
    if (result.intent === 'update' && result.updateFields) {
      const target = findMatchingItem(workspace.items, result.targetItemId, result.targetItemQuery);
      if (!target) {
        return {
          handled: false,
          keepOpenWithClarification: `Which item should I update for “${result.transcript}”?`,
        };
      }
      const updated = await supabaseRepo.updateItem(authUser.id, target, workspace.categories, {
        title: result.updateFields.title || undefined,
        categoryName: result.updateFields.categoryName || undefined,
        dueAt: result.updateFields.dueAt !== undefined ? result.updateFields.dueAt : undefined,
        hasExplicitTime: result.updateFields.hasExplicitTime,
        isFavourite: result.updateFields.isFavourite,
        status: result.updateFields.status,
        recurrence: result.updateFields.recurrence,
        recurrenceIntervalDays: result.updateFields.recurrenceIntervalDays,
      });
      setWorkspace((prev) =>
        prev
          ? { ...prev, items: prev.items.map((i) => (i.id === updated.id ? updated : i)) }
          : prev,
      );
      showToast('Updated ✓', updated.title);
      return { handled: true };
    }

    // 4. CLARIFY or low confidence
    if (result.intent === 'clarify' || result.confidence === 'low' || !result.title?.trim()) {
      return {
        handled: false,
        keepOpenWithClarification:
          result.clarificationQuestion ||
          'Please confirm the title or time below before saving.',
      };
    }

    // 5. CREATE intent - Automatic Saving Rule
    if (workspace.profile.autoSaveVoice && result.confidence === 'high') {
      const itemType: ItemType = result.itemType || (result.dueAt ? 'reminder' : 'task');
      const { item, deduplicated } = await supabaseRepo.createItem(
        authUser.id,
        workspace.categories,
        {
          title: result.title.trim(),
          description: result.description || '',
          itemType,
          categoryName: result.categoryName || 'Inbox',
          dueAt: result.dueAt ?? null,
          hasExplicitTime: Boolean(result.dueAt && result.hasExplicitTime),
          recurrence: result.recurrence || 'none',
          recurrenceIntervalDays: result.recurrenceIntervalDays ?? null,
          isFavourite: Boolean(result.isFavourite),
          deduplicate: true,
        },
      );

      if (!deduplicated) {
        setWorkspace((prev) => (prev ? { ...prev, items: [item, ...prev.items] } : prev));
      }

      const catName =
        workspace.categories.find((c) => c.id === item.categoryId)?.name || 'Inbox';
      const dueStr = formatFriendlyDue(item.dueAt, item.hasExplicitTime, tz);
      const label =
        item.itemType === 'idea'
          ? 'Idea saved ✓'
          : item.itemType === 'note'
            ? 'Note saved ✓'
            : item.itemType === 'reminder'
              ? 'Reminder saved ✓'
              : 'Task saved ✓';
      showToast(label, dueStr ? `${catName} · ${dueStr}` : catName);
      return { handled: true };
    }

    return {
      handled: false,
      keepOpenWithClarification:
        result.clarificationQuestion || 'Review the details below and tap Save.',
    };
  };

  // Home Quick Capture text submit
  const handleHomeQuickCapture = async (text: string, useAi: boolean) => {
    if (!workspace || !authUser) return;
    if (useAi) {
      try {
        const { interpretation } = await aiApi.interpretCommand({
          transcript: text,
          timezone: workspace.profile.timezone || 'Asia/Kolkata',
          voiceLanguage: workspace.profile.voiceLanguage || 'auto',
          categories: workspace.categories,
          recentItems: workspace.items,
        });
        const outcome = await handleVoiceInterpretation(interpretation);
        if (!outcome.handled) {
          openQuickAdd();
        }
      } catch (err: unknown) {
        showToast('AI unavailable', err instanceof Error ? err.message : 'Please try again.');
      }
      return;
    }

    const suggestedId = suggestCategoryId(text, workspace.categories);
    const inbox =
      workspace.categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') ||
      workspace.categories[0];
    const targetCatId = suggestedId || inbox?.id;
    const { item } = await supabaseRepo.createItem(authUser.id, workspace.categories, {
      title: text,
      itemType: 'task',
      categoryId: targetCatId,
    });
    setWorkspace((prev) => (prev ? { ...prev, items: [item, ...prev.items] } : prev));
    const catName =
      workspace.categories.find((c) => c.id === item.categoryId)?.name || 'Inbox';
    showToast('Task saved ✓', catName);
  };

  // Category CRUD handlers
  const handleCreateCategory = async (data: {
    name: string;
    icon: CategoryIconName;
    color: string;
  }): Promise<Category | null> => {
    if (!workspace || !authUser) return null;
    const category = await supabaseRepo.createCategory(authUser.id, {
      ...data,
      sortOrder: workspace.categories.length,
    });
    setWorkspace((prev) =>
      prev ? { ...prev, categories: [...prev.categories, category] } : prev,
    );
    showToast('Category created', category.name);
    return category;
  };

  const handleUpdateCategory = async (
    id: string,
    data: { name?: string; icon?: CategoryIconName; color?: string },
  ) => {
    if (!authUser) return;
    const category = await supabaseRepo.updateCategory(authUser.id, id, data);
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            categories: prev.categories.map((c) => (c.id === category.id ? category : c)),
          }
        : prev,
    );
    showToast('Category updated', category.name);
  };

  const handleDeleteCategory = async (id: string) => {
    if (!workspace || !authUser) return;
    const inbox =
      workspace.categories.find((c) => c.isSystemInbox || c.name.toLowerCase() === 'inbox') ||
      workspace.categories[0];
    if (!inbox) return;
    await supabaseRepo.deleteCategory(authUser.id, id, inbox.id);
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            categories: prev.categories.filter((c) => c.id !== id),
            items: prev.items.map((i) =>
              i.categoryId === id ? { ...i, categoryId: inbox.id } : i,
            ),
          }
        : prev,
    );
    showToast('Category deleted', 'Its items were moved safely to Inbox.');
  };

  const handleUpdateProfile = async (data: {
    displayName?: string;
    avatarUrl?: string | null;
    timezone?: string;
    voiceLanguage?: VoiceLanguage;
    voiceCaptureMode?: VoiceCaptureMode;
    autoSaveVoice?: boolean;
    notificationsEnabled?: boolean;
  }) => {
    if (!authUser) return;
    const profile = await supabaseRepo.updateProfile(authUser.id, data);
    setWorkspace((prev) => (prev ? { ...prev, profile } : prev));
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    loadedUserIdRef.current = null;
    inFlightUserIdRef.current = null;
    setWorkspace(null);
    setAuthUser(null);
    setActiveTab('home');
    setSelectedCategoryId(null);
    setQuickAddOpen(false);
    setEventModalOpen(false);
    setEditingEvent(null);
    setAiOpen(false);
    setAiWeeklyContext(null);
    setHabits([]);
    setHabitLogs([]);
    setRecommendations([]);
    setWeeklyReview(null);
    setEvents([]);
    setEventsTableReady(true);
    resetToHomeHistory();
  };

  // Dedicated Events CRUD handlers
  const handleSaveEvent = useCallback(
    async (input: SaveEventInput, editingId?: string) => {
      const user = authUserRef.current;
      if (!user) return;

      if (editingId) {
        const updated = await eventsRepo.updateEvent(user.id, editingId, input);
        setEvents((prev) =>
          prev
            .map((ev) => (ev.id === updated.id ? updated : ev))
            .sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
        );
        setEventsTableReady(true);
        showToast('Event updated ✓', updated.title);
      } else {
        const created = await eventsRepo.createEvent(user.id, input);
        setEvents((prev) =>
          [...prev, created].sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
        );
        setEventsTableReady(true);
        showToast('Event created ✓', created.title);
      }
    },
    [showToast],
  );

  const handleDeleteEvent = useCallback(
    async (event: KovaEvent) => {
      const user = authUserRef.current;
      if (!user) return;
      setEvents((prev) => prev.filter((ev) => ev.id !== event.id));
      try {
        await eventsRepo.deleteEvent(user.id, event.id);
        showToast('Event deleted', event.title);
      } catch (err: unknown) {
        setEvents((prev) =>
          prev.some((ev) => ev.id === event.id)
            ? prev
            : [...prev, event].sort((a, b) => a.eventDate.localeCompare(b.eventDate)),
        );
        showToast(
          'Could not delete event',
          err instanceof Error ? err.message : 'Please try again.',
        );
      }
    },
    [showToast],
  );

  const handleRequestNotificationsForEvent = useCallback(async () => {
    const res = await requestNotificationPermission();
    if (
      res.ok &&
      authUserRef.current &&
      workspaceRef.current &&
      !workspaceRef.current.profile.notificationsEnabled
    ) {
      try {
        const updatedProfile = await supabaseRepo.updateProfile(authUserRef.current.id, {
          notificationsEnabled: true,
        });
        setWorkspace((prev) => (prev ? { ...prev, profile: updatedProfile } : prev));
      } catch {
        // Non-fatal
      }
    }
    return typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : ('unsupported' as const);
  }, [requestNotificationPermission]);

  // Deterministic Productivity Score (real recorded data only)
  const tzForMetrics = workspace?.profile.timezone || 'Asia/Kolkata';
  const productivityMetrics = useMemo(
    () => computeProductivityMetrics(workspace?.items || [], habits, habitLogs, tzForMetrics),
    [workspace?.items, habits, habitLogs, tzForMetrics],
  );

  const pendingRecommendations = useMemo(
    () => recommendations.filter((r) => r.status === 'pending'),
    [recommendations],
  );

  // Kova AI Chat handler (persistent, paginated, rolling-summary history)
  const handleSendAiMessage = useCallback(
    async (rawText: string) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      await chatHistory.sendMessage(rawText, {
        displayName: ws.profile.displayName,
        timezone: ws.profile.timezone || 'Asia/Kolkata',
        voiceLanguage: ws.profile.voiceLanguage || 'auto',
        categories: ws.categories,
        items: ws.items,
        events: eventsRef.current,
        habits,
        habitLogs,
        productivity: productivityMetrics,
        weeklyReviewContext: aiWeeklyContext || undefined,
      });
    },
    [chatHistory.sendMessage, habits, habitLogs, productivityMetrics, aiWeeklyContext],
  );

  const handleApplyActionProposal = useCallback(
    async (
      messageId: string,
      proposal: AiActionProposalBundle,
      approvedActionIds: string[],
    ) => {
      chatHistory.updateMessageProposalState(messageId, { proposalStatus: 'applying' });
      try {
        const executionOutcome = await aiApi.executeActions({
          proposal,
          approvedActionIds,
        });
        const nextStatus =
          executionOutcome.failedCount > 0 && executionOutcome.succeededCount > 0
            ? 'partial'
            : executionOutcome.failedCount > 0
              ? 'pending'
              : 'applied';

        chatHistory.updateMessageProposalState(messageId, {
          proposalStatus: nextStatus,
          executionOutcome,
        });

        if (executionOutcome.succeededCount > 0) {
          await refreshWorkspaceAfterAiMutation();
          showToast(
            executionOutcome.failedCount > 0 ? 'Partially applied' : 'Changes applied ✓',
            executionOutcome.summary,
          );
          void chatHistory.appendAssistantSummaryNote(
            `Approved changes applied: ${executionOutcome.summary}`,
          );
        } else {
          throw new Error(
            executionOutcome.results[0]?.message ||
              executionOutcome.summary ||
              'Could not apply the requested changes.',
          );
        }
      } catch (err: unknown) {
        chatHistory.updateMessageProposalState(messageId, { proposalStatus: 'pending' });
        throw err;
      }
    },
    [
      chatHistory.updateMessageProposalState,
      chatHistory.appendAssistantSummaryNote,
      refreshWorkspaceAfterAiMutation,
      showToast,
    ],
  );

  const handleCancelActionProposal = useCallback(
    (messageId: string, _proposal: AiActionProposalBundle) => {
      chatHistory.updateMessageProposalState(messageId, { proposalStatus: 'cancelled' });
      showToast('Cancelled', 'No changes were made.');
    },
    [chatHistory.updateMessageProposalState, showToast],
  );

  // Proactive Recommendations handlers
  const handleRefreshRecommendations = useCallback(async () => {
    const ws = workspaceRef.current;
    const user = authUserRef.current;
    if (!ws || !user || recommendationsLoading) return;

    setRecommendationsLoading(true);
    setRecommendationsError(null);
    try {
      const dismissedTitles = recommendations
        .filter((r) => r.status === 'dismissed')
        .map((r) => r.title);
      const { recommendations: generated } = await aiApi.generateRecommendations({
        displayName: ws.profile.displayName,
        timezone: ws.profile.timezone || 'Asia/Kolkata',
        categories: ws.categories,
        items: ws.items,
        habits,
        habitLogs,
        productivity: productivityMetrics,
        dismissedTitles,
      });
      const persisted = await assistantRepo.persistGeneratedRecommendations(
        user.id,
        generated,
        recommendations,
      );
      setRecommendations(persisted);
      showToast(
        generated.length > 0 ? `${generated.length} suggestions ready` : 'Workspace looks clean',
        generated.length > 0
          ? 'Review and approve before any changes apply.'
          : 'No urgent changes needed right now.',
      );
    } catch (err: unknown) {
      setRecommendationsError(
        err instanceof Error ? err.message : 'Could not analyze workspace right now.',
      );
    } finally {
      setRecommendationsLoading(false);
    }
  }, [recommendations, recommendationsLoading, habits, habitLogs, productivityMetrics, showToast]);

  const handleApplyRecommendation = useCallback(
    async (rec: AiRecommendation) => {
      const ws = workspaceRef.current;
      const user = authUserRef.current;
      if (!ws || !user || rec.status !== 'pending') return;

      const result = await assistantRepo.applyRecommendationChanges({
        userId: user.id,
        recommendation: rec,
        categories: ws.categories,
        items: ws.items,
        habits,
      });

      setWorkspace((prev) =>
        prev ? { ...prev, categories: result.categories, items: result.items } : prev,
      );
      setHabits(result.habits);

      const appliedRec: AiRecommendation = {
        ...rec,
        status: 'applied',
        appliedAt: new Date().toISOString(),
      };
      const updatedList = await assistantRepo.updateRecommendationRecord(
        user.id,
        appliedRec,
        recommendations,
      );
      setRecommendations(updatedList);

      if (result.failures.length > 0) {
        showToast('Partially applied', result.failures[0]);
      } else {
        showToast('Applied ✓', rec.title);
      }
    },
    [habits, recommendations, showToast],
  );

  const handleSaveEditedRecommendation = useCallback(
    async (updatedRec: AiRecommendation) => {
      const user = authUserRef.current;
      if (!user) return;
      const next = await assistantRepo.updateRecommendationRecord(
        user.id,
        updatedRec,
        recommendations,
      );
      setRecommendations(next);
      showToast('Edits saved', 'Click Apply when you are ready to run this change.');
    },
    [recommendations, showToast],
  );

  const handleRefineRecommendation = useCallback(
    async (rec: AiRecommendation, instruction: string) => {
      const ws = workspaceRef.current;
      const user = authUserRef.current;
      if (!ws || !user) throw new Error('Workspace not ready.');

      const res = await aiApi.refineRecommendation({
        recommendation: rec,
        instruction,
        timezone: ws.profile.timezone || 'Asia/Kolkata',
        categories: ws.categories,
        items: ws.items,
      });
      const mergedRec: AiRecommendation = {
        ...res.recommendation,
        id: rec.id,
        status: 'pending',
        createdAt: rec.createdAt,
      };
      const next = await assistantRepo.updateRecommendationRecord(
        user.id,
        mergedRec,
        recommendations,
      );
      setRecommendations(next);
      return { recommendation: mergedRec, assistantNote: res.assistantNote };
    },
    [recommendations],
  );

  const handleDismissRecommendation = useCallback(
    async (rec: AiRecommendation) => {
      const user = authUserRef.current;
      if (!user) return;
      const dismissed: AiRecommendation = { ...rec, status: 'dismissed' };
      const next = await assistantRepo.updateRecommendationRecord(
        user.id,
        dismissed,
        recommendations,
      );
      setRecommendations(next);
      showToast('Suggestion dismissed', rec.title);
    },
    [recommendations, showToast],
  );

  // Weekly Review handlers
  const handleGenerateWeeklyReview = useCallback(async () => {
    const ws = workspaceRef.current;
    if (!ws || weeklyReviewLoading) return;
    setWeeklyReviewLoading(true);
    setWeeklyReviewError(null);
    try {
      const { review } = await aiApi.generateWeeklyReview({
        displayName: ws.profile.displayName,
        timezone: ws.profile.timezone || 'Asia/Kolkata',
        categories: ws.categories,
        items: ws.items,
        habits,
        habitLogs,
        productivity: productivityMetrics,
      });
      setWeeklyReview(review);
    } catch (err: unknown) {
      setWeeklyReviewError(
        err instanceof Error ? err.message : 'Could not generate your weekly review right now.',
      );
    } finally {
      setWeeklyReviewLoading(false);
    }
  }, [weeklyReviewLoading, habits, habitLogs, productivityMetrics]);

  const handleAskAboutWeeklyReview = useCallback(
    (review: WeeklyReviewReport) => {
      const summary = [
        `Period: ${review.periodLabel}`,
        `Headline: ${review.headline}`,
        `Accomplished: ${review.accomplished.join('; ') || 'None'}`,
        `Unfinished: ${review.unfinished.join('; ') || 'None'}`,
        `Top categories: ${review.topCategories.map((c) => `${c.name} (${c.count})`).join(', ') || 'None'}`,
        `Trend: ${review.productivityTrend}`,
        `Consistency: ${review.consistencyNote}`,
        `Next week priorities: ${review.nextWeekPriorities.join('; ') || 'None'}`,
      ].join('\n');
      setAiWeeklyContext(summary);
      openAiAssistant('chat');
    },
    [openAiAssistant],
  );

  // Habit CRUD & daily check-in handlers
  const handleCreateHabit = useCallback(
    async (payload: { name: string; targetDaysPerWeek: number; color: string }) => {
      const user = authUserRef.current;
      if (!user) return;
      const created = await assistantRepo.createHabit(user.id, payload);
      setHabits((prev) => [...prev, created]);
      showToast('Habit added ✓', created.name);
    },
    [showToast],
  );

  const handleUpdateHabit = useCallback(
    async (
      habitId: string,
      patch: { name?: string; targetDaysPerWeek?: number; color?: string; active?: boolean },
    ) => {
      const user = authUserRef.current;
      if (!user) return;
      const updated = await assistantRepo.updateHabit(user.id, habitId, patch);
      setHabits((prev) => prev.map((h) => (h.id === updated.id ? updated : h)));
    },
    [],
  );

  const handleDeleteHabit = useCallback(
    async (habitId: string) => {
      const user = authUserRef.current;
      if (!user) return;
      await assistantRepo.deleteHabit(user.id, habitId);
      setHabits((prev) => prev.filter((h) => h.id !== habitId));
      setHabitLogs((prev) => prev.filter((l) => l.habitId !== habitId));
      showToast('Habit removed');
    },
    [showToast],
  );

  const handleToggleHabitToday = useCallback(
    async (habitId: string) => {
      const user = authUserRef.current;
      const ws = workspaceRef.current;
      if (!user || !ws) return;
      const todayYmd = getTodayYmd(ws.profile.timezone || 'Asia/Kolkata');
      const existing = habitLogs.find((l) => l.habitId === habitId && l.loggedDate === todayYmd);
      const tempId = `optimistic-${habitId}-${todayYmd}`;
      if (existing) {
        setHabitLogs((prev) => prev.filter((l) => l.id !== existing.id));
      } else {
        const optimisticLog: HabitLog = {
          id: tempId,
          userId: user.id,
          habitId,
          loggedDate: todayYmd,
          createdAt: new Date().toISOString(),
        };
        setHabitLogs((prev) => [optimisticLog, ...prev]);
      }

      try {
        const res = await assistantRepo.toggleHabitLog(user.id, habitId, todayYmd, existing);
        if (res.added) {
          setHabitLogs((prev) => [res.added!, ...prev.filter((l) => l.id !== tempId && l.id !== res.added!.id)]);
          const habit = habits.find((h) => h.id === habitId);
          if (habit) showToast('Checked in ✓', habit.name);
        } else if (res.removedLogId) {
          setHabitLogs((prev) => prev.filter((l) => l.id !== res.removedLogId));
        }
      } catch (err: unknown) {
        // Rollback optimistic habit log toggle
        if (existing) {
          setHabitLogs((prev) => (prev.some((l) => l.id === existing.id) ? prev : [existing, ...prev]));
        } else {
          setHabitLogs((prev) => prev.filter((l) => l.id !== tempId));
        }
        showToast(
          'Could not update habit',
          err instanceof Error ? err.message : 'Please try again.',
        );
      }
    },
    [habitLogs, habits, showToast],
  );

  const handleOpenVoiceQuickAdd = useCallback(() => openQuickAdd({ voice: true }), [openQuickAdd]);
  const handleOpenDefaultQuickAdd = useCallback(() => openQuickAdd(), [openQuickAdd]);
  const handleOpenLibraryTab = useCallback(() => navigateToTab('library'), [navigateToTab]);
  const handleOpenInsightsTab = useCallback(() => {
    setInsightsSection('productivity');
    navigateToTab('insights');
  }, [navigateToTab]);
  const handleOpenAiRecommendationsTab = useCallback(
    () => openAiAssistant('recommendations'),
    [openAiAssistant],
  );

  const screenFallback = (
    <div className="min-h-screen bg-canvas flex items-center justify-center">
      <div className="space-y-3 text-center">
        <img
          src="/kova-logo.png"
          alt="Kova"
          className="w-11 h-11 rounded-2xl object-cover border border-edge-strong mx-auto animate-pulse"
        />
        <p className="text-xs text-ink-muted">Loading Kova…</p>
      </div>
    </div>
  );

  if (bootLoading) {
    return screenFallback;
  }

  if (!authUser) {
    return (
      <Suspense fallback={screenFallback}>
        <AuthScreen />
      </Suspense>
    );
  }

  if (needsSchemaSetup) {
    return (
      <Suspense fallback={screenFallback}>
        <SchemaSetupScreen
          email={authUser.email || 'Account'}
          onRetry={() => loadWorkspaceForUser(authUser, true)}
          onSignOut={handleSignOut}
        />
      </Suspense>
    );
  }

  if (loadError) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex items-center justify-center px-4">
        <div className="max-w-md w-full rounded-3xl bg-surface border border-edge-strong p-6 text-center space-y-4">
          <p className="text-sm font-medium text-ink">Couldn’t load your workspace</p>
          <p className="text-xs text-rose-500 dark:text-rose-400">{loadError}</p>
          <div className="flex gap-2 justify-center">
            <button
              type="button"
              onClick={() => void loadWorkspaceForUser(authUser, true)}
              className="h-10 px-4 rounded-xl bg-[#8215F5] text-white text-xs font-medium cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="h-10 px-4 rounded-xl bg-elevated text-ink text-xs font-medium cursor-pointer"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const contentSkeleton = (
    <div className="space-y-6 animate-pulse" aria-busy="true" aria-label="Loading view">
      <div className="space-y-2.5">
        <div className="h-3.5 w-32 rounded-full bg-surface" />
        <div className="h-8 w-56 rounded-xl bg-surface" />
      </div>
      <div className="h-14 w-full rounded-2xl bg-surface border border-edge" />
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 space-y-3">
          <div className="h-20 rounded-2xl bg-surface border border-edge" />
          <div className="h-20 rounded-2xl bg-surface border border-edge" />
          <div className="h-20 rounded-2xl bg-surface border border-edge" />
        </div>
        <div className="lg:col-span-5 space-y-3">
          <div className="h-24 rounded-2xl bg-surface border border-edge" />
          <div className="grid grid-cols-2 gap-2.5">
            <div className="h-16 rounded-2xl bg-surface border border-edge" />
            <div className="h-16 rounded-2xl bg-surface border border-edge" />
          </div>
        </div>
      </div>
    </div>
  );

  if (!workspace) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex flex-col lg:pl-60">
        <div className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 pt-8 pb-24">
          {contentSkeleton}
        </div>
      </div>
    );
  }

  const tz = workspace.profile.timezone || 'Asia/Kolkata';

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col lg:pl-60">
      <DesktopSidebar
        activeTab={activeTab}
        displayName={workspace.profile.displayName}
        email={workspace.profile.email}
        avatarUrl={workspace.profile.avatarUrl}
        pendingRecommendationsCount={pendingRecommendations.length}
        onSelectTab={navigateToTab}
        onOpenInsights={handleOpenInsightsTab}
        onOpenSettings={() => navigateToTab('settings')}
        onOpenQuickAdd={handleOpenDefaultQuickAdd}
        onGoHome={() => navigateToTab('home')}
      />

      <TopBar
        activeTab={activeTab}
        avatarUrl={workspace.profile.avatarUrl}
        displayName={workspace.profile.displayName}
        aiOpen={aiOpen}
        pendingRecommendationsCount={pendingRecommendations.length}
        onGoHome={() => navigateToTab('home')}
        onOpenEvents={() => navigateToTab('events')}
        onOpenAiAssistant={() => openAiAssistant('chat')}
        onOpenSettings={() => navigateToTab('settings')}
      />

      <OfflineIndicator />

      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 pt-6 lg:pt-8 pb-32 lg:pb-12">
        <Suspense fallback={contentSkeleton}>
        {activeTab === 'home' && (
          <HomeDashboard
            profile={workspace.profile}
            categories={workspace.categories}
            items={workspace.items}
            productivity={productivityMetrics}
            topRecommendation={pendingRecommendations[0] ?? null}
            pendingRecommendationsCount={pendingRecommendations.length}
            onQuickTextCapture={handleHomeQuickCapture}
            onOpenVoice={handleOpenVoiceQuickAdd}
            onOpenQuickAdd={openQuickAdd}
            onOpenCategory={handleSelectCategory}
            onToggleComplete={handleToggleComplete}
            onToggleFavourite={handleToggleFavourite}
            onEditItem={openEditItem}
            onDeleteItem={handleDeleteItem}
            onSnooze={handleSnooze}
            onOpenLibrary={handleOpenLibraryTab}
            onOpenInsights={handleOpenInsightsTab}
            onOpenAiRecommendations={handleOpenAiRecommendationsTab}
          />
        )}

        {activeTab === 'library' && (
          <LibraryView
            items={workspace.items}
            categories={workspace.categories}
            timezone={tz}
            state={libraryState}
            onChangeState={(patch) => setLibraryState((prev) => ({ ...prev, ...patch }))}
            onToggleComplete={handleToggleComplete}
            onToggleFavourite={handleToggleFavourite}
            onEditItem={openEditItem}
            onDeleteItem={handleDeleteItem}
            onSnooze={handleSnooze}
            onOpenQuickAdd={() => openQuickAdd()}
          />
        )}

        {activeTab === 'events' && (
          <EventsView
            events={events}
            tableReady={eventsTableReady}
            timezone={tz}
            onAddEvent={() => openEventModal(null)}
            onEditEvent={(ev) => openEventModal(ev)}
            onDeleteEvent={handleDeleteEvent}
            onRetryLoad={reloadEvents}
          />
        )}

        {activeTab === 'categories' && (
          <CategoriesView
            categories={workspace.categories}
            items={workspace.items}
            timezone={tz}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={handleSelectCategory}
            onCreateCategory={async (data) => {
              await handleCreateCategory(data);
            }}
            onUpdateCategory={handleUpdateCategory}
            onDeleteCategory={handleDeleteCategory}
            onOpenQuickAddInCategory={(catId) => openQuickAdd({ categoryId: catId })}
            onToggleComplete={handleToggleComplete}
            onToggleFavourite={handleToggleFavourite}
            onEditItem={openEditItem}
            onDeleteItem={handleDeleteItem}
            onSnooze={handleSnooze}
            onOpenEvents={() => navigateToTab('events')}
          />
        )}

        {activeTab === 'favourites' && (
          <FavouritesView
            items={workspace.items}
            categories={workspace.categories}
            timezone={tz}
            onToggleComplete={handleToggleComplete}
            onToggleFavourite={handleToggleFavourite}
            onEditItem={openEditItem}
            onDeleteItem={handleDeleteItem}
            onSnooze={handleSnooze}
          />
        )}

        {activeTab === 'insights' && (
          <InsightsView
            initialSection={insightsSection}
            profile={workspace.profile}
            categories={workspace.categories}
            items={workspace.items}
            habits={habits}
            habitLogs={habitLogs}
            productivity={productivityMetrics}
            recommendations={recommendations}
            recommendationsLoading={recommendationsLoading}
            recommendationsError={recommendationsError}
            weeklyReview={weeklyReview}
            weeklyReviewLoading={weeklyReviewLoading}
            weeklyReviewError={weeklyReviewError}
            cloudTablesReady={cloudTablesReady}
            onRefreshRecommendations={handleRefreshRecommendations}
            onApplyRecommendation={handleApplyRecommendation}
            onSaveEditedRecommendation={handleSaveEditedRecommendation}
            onRefineRecommendation={handleRefineRecommendation}
            onDismissRecommendation={handleDismissRecommendation}
            onGenerateWeeklyReview={handleGenerateWeeklyReview}
            onAskAboutWeeklyReview={handleAskAboutWeeklyReview}
            onOpenAiAssistant={(tab) => openAiAssistant(tab)}
            onCreateHabit={handleCreateHabit}
            onUpdateHabit={handleUpdateHabit}
            onDeleteHabit={handleDeleteHabit}
            onToggleHabitToday={handleToggleHabitToday}
            onNotify={(title, subtitle) => showToast(title, subtitle)}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            profile={workspace.profile}
            onUpdateProfile={handleUpdateProfile}
            onOpenCategories={() => navigateToTab('categories')}
            onExportData={() => {
              supabaseRepo.downloadWorkspaceExport(workspace);
              showToast('Export downloaded', 'Your JSON backup is ready.');
            }}
            onSignOut={handleSignOut}
            onNotify={(title, subtitle) => showToast(title, subtitle)}
          />
        )}
        </Suspense>
      </main>

      <BottomNav
        activeTab={activeTab}
        onSelectTab={navigateToTab}
        onOpenQuickAdd={handleOpenDefaultQuickAdd}
      />

      {quickAddOpen && (
        <Suspense fallback={null}>
          <QuickAddSheet
        open={quickAddOpen}
        editingItem={editingItem}
        autoStartVoice={quickAddVoiceStart}
        defaultCategoryId={quickAddDefaults.categoryId}
        defaultItemType={quickAddDefaults.itemType}
        categories={workspace.categories}
        items={workspace.items}
        profile={workspace.profile}
        onClose={closeQuickAdd}
        onSaveManual={handleSaveManual}
        onVoiceInterpretation={handleVoiceInterpretation}
        onAddExtraReminder={handleAddExtraReminder}
        onDeleteReminder={handleDeleteReminder}
        onDeleteItem={handleDeleteItem}
        onCreateCategory={handleCreateCategory}
          />
        </Suspense>
      )}

      {eventModalOpen && (
        <Suspense fallback={null}>
          <EventFormModal
            open={eventModalOpen}
            editingEvent={editingEvent}
            timezone={tz}
            notificationPermission={notificationPermission}
            onRequestNotifications={handleRequestNotificationsForEvent}
            onClose={closeEventModal}
            onSave={handleSaveEvent}
            onDelete={handleDeleteEvent}
          />
        </Suspense>
      )}

      {aiOpen && (
        <Suspense fallback={null}>
          <AiAssistantModal
            open={aiOpen}
            initialTab={aiInitialTab}
            profile={workspace.profile}
            categories={workspace.categories}
            items={workspace.items}
            events={events}
            conversations={chatHistory.conversations}
            hasMoreConversations={chatHistory.hasMoreConversations}
            conversationsLoading={chatHistory.conversationsLoading}
            loadingMoreConversations={chatHistory.loadingMoreConversations}
            activeConversation={chatHistory.activeConversation}
            messages={chatHistory.messages}
            hasMoreMessages={chatHistory.hasMoreMessages}
            messagesLoading={chatHistory.messagesLoading}
            loadingMoreMessages={chatHistory.loadingMoreMessages}
            chatLoading={chatHistory.sending}
            chatError={chatHistory.error}
            lastFailedPrompt={chatHistory.lastFailedPrompt}
            weeklyReviewContext={aiWeeklyContext}
            recommendations={recommendations}
            recommendationsLoading={recommendationsLoading}
            recommendationsError={recommendationsError}
            onClose={closeAiAssistant}
            onSelectConversation={chatHistory.selectConversation}
            onLoadMoreConversations={chatHistory.loadMoreConversations}
            onLoadOlderMessages={chatHistory.loadOlderMessages}
            onNewChat={chatHistory.startNewChat}
            onRenameConversation={chatHistory.renameConversation}
            onDeleteConversation={chatHistory.deleteConversation}
            onClearAllHistory={chatHistory.clearAllHistory}
            onSendMessage={handleSendAiMessage}
            onApplyActionProposal={handleApplyActionProposal}
            onCancelActionProposal={handleCancelActionProposal}
            onClearWeeklyContext={() => setAiWeeklyContext(null)}
            onRefreshRecommendations={handleRefreshRecommendations}
            onApplyRecommendation={handleApplyRecommendation}
            onSaveEditedRecommendation={handleSaveEditedRecommendation}
            onRefineRecommendation={handleRefineRecommendation}
            onDismissRecommendation={handleDismissRecommendation}
            onOpenInsights={() => {
              setInsightsSection('productivity');
              navigateToTab('insights', { replaceIfModal: true });
            }}
          />
        </Suspense>
      )}

      {/* Sleek confirmation & reminder toast */}
      {toast && (
        <div
          key={toast.id}
          role="status"
          aria-live="polite"
          className="fixed bottom-24 lg:bottom-6 left-1/2 lg:left-[calc(50%+120px)] -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-sm rounded-2xl bg-surface border border-edge-strong shadow-2xl px-4 py-3 flex items-center gap-3"
        >
          {toast.isReminderAlert ? (
            <Bell className="w-4 h-4 text-accent-soft shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-500 dark:text-emerald-400 shrink-0" />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-ink truncate">{toast.title}</p>
            {toast.subtitle && (
              <p className="text-xs text-ink-muted truncate tabular-nums">{toast.subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function findMatchingItem(
  items: Item[],
  targetItemId?: string | null,
  query?: string | null,
): Item | null {
  if (targetItemId) {
    const exact = items.find((i) => i.id === targetItemId);
    if (exact) return exact;
  }
  if (!query) return null;
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const tokens = q.split(/\s+/).filter((t) => t.length > 2);
  let best: { item: Item; score: number } | null = null;
  for (const item of items) {
    const haystack = `${item.title} ${item.description}`.toLowerCase();
    let score = 0;
    if (haystack.includes(q)) score += 10;
    for (const tok of tokens) {
      if (haystack.includes(tok)) score += 2;
    }
    if (item.status === 'pending' && score > 0) score += 1;
    if (score > 0 && (!best || score > best.score)) {
      best = { item, score };
    }
  }
  return best?.item || null;
}
