import type { NavTab } from './navigationItems.ts';

export type KovaModalId =
  | 'quick-add'
  | 'category-modal'
  | 'ios-install'
  | 'ai-assistant'
  | 'event-modal';

export interface KovaHistoryState {
  __kova: true;
  sessionId: string;
  depth: number;
  tab: NavTab;
  categoryId: string | null;
  modal: KovaModalId | null;
}

const SESSION_ID = `kova-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function isKovaState(state: unknown): state is KovaHistoryState {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Partial<KovaHistoryState>;
  return candidate.__kova === true && candidate.sessionId === SESSION_ID;
}

export function getCurrentKovaState(): KovaHistoryState | null {
  if (typeof window === 'undefined') return null;
  return isKovaState(window.history.state) ? window.history.state : null;
}

export function initKovaRootHistory(): KovaHistoryState {
  const existing = getCurrentKovaState();
  if (existing) return existing;

  const rootState: KovaHistoryState = {
    __kova: true,
    sessionId: SESSION_ID,
    depth: 0,
    tab: 'home',
    categoryId: null,
    modal: null,
  };

  if (typeof window !== 'undefined') {
    window.history.replaceState(rootState, '');
  }
  return rootState;
}

export function pushKovaState(next: {
  tab: NavTab;
  categoryId: string | null;
  modal: KovaModalId | null;
}): KovaHistoryState {
  const current = getCurrentKovaState() ?? initKovaRootHistory();
  const state: KovaHistoryState = {
    __kova: true,
    sessionId: SESSION_ID,
    depth: current.depth + 1,
    tab: next.tab,
    categoryId: next.categoryId,
    modal: next.modal,
  };

  if (typeof window !== 'undefined') {
    window.history.pushState(state, '');
  }
  return state;
}

export function replaceKovaState(next: {
  tab: NavTab;
  categoryId: string | null;
  modal: KovaModalId | null;
}): KovaHistoryState {
  const current = getCurrentKovaState() ?? initKovaRootHistory();
  const state: KovaHistoryState = {
    __kova: true,
    sessionId: SESSION_ID,
    depth: current.depth,
    tab: next.tab,
    categoryId: next.categoryId,
    modal: next.modal,
  };

  if (typeof window !== 'undefined') {
    window.history.replaceState(state, '');
  }
  return state;
}

export function pushModalHistory(modal: KovaModalId): KovaHistoryState {
  const current = getCurrentKovaState() ?? initKovaRootHistory();
  return pushKovaState({
    tab: current.tab,
    categoryId: current.categoryId,
    modal,
  });
}

export function popModalHistoryIfActive(modal: KovaModalId): boolean {
  const current = getCurrentKovaState();
  if (current && current.modal === modal && current.depth > 0) {
    window.history.back();
    return true;
  }
  return false;
}

export function resetToHomeHistory(): void {
  const current = getCurrentKovaState();
  if (current && current.depth > 0) {
    window.history.go(-current.depth);
    return;
  }
  replaceKovaState({ tab: 'home', categoryId: null, modal: null });
}
