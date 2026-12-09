import { useCallback, useEffect, useSyncExternalStore } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'kova.theme';
const DARK_THEME_COLOR = '#0B0B0F';
const LIGHT_THEME_COLOR = '#F5F5F9';

interface ThemeSnapshot {
  preference: ThemePreference;
  systemTheme: ResolvedTheme;
  resolvedTheme: ResolvedTheme;
}

const listeners = new Set<() => void>();

function readStoredPreference(): ThemePreference {
  if (typeof window === 'undefined') return 'dark';
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === 'system' || raw === 'light' || raw === 'dark') {
      return raw;
    }
  } catch {
    // Ignore storage read errors in restricted contexts
  }
  return 'dark';
}

function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || !window.matchMedia) return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function computeResolved(pref: ThemePreference, sys: ResolvedTheme): ResolvedTheme {
  return pref === 'system' ? sys : pref;
}

let currentSnapshot: ThemeSnapshot = (() => {
  const preference = readStoredPreference();
  const systemTheme = readSystemTheme();
  return {
    preference,
    systemTheme,
    resolvedTheme: computeResolved(preference, systemTheme),
  };
})();

export function applyThemeToDocument(resolved: ResolvedTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved === 'light');
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
  }
}

function emitChange() {
  for (const listener of listeners) {
    listener();
  }
}

export function setThemePreference(next: ThemePreference): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage write errors
  }
  const systemTheme = readSystemTheme();
  const resolvedTheme = computeResolved(next, systemTheme);
  currentSnapshot = { preference: next, systemTheme, resolvedTheme };
  applyThemeToDocument(resolvedTheme);
  emitChange();
}

export function toggleManualLightDark(): ResolvedTheme {
  const target: ResolvedTheme = currentSnapshot.resolvedTheme === 'dark' ? 'light' : 'dark';
  setThemePreference(target);
  return target;
}

let mediaQueryInitialized = false;

function ensureSystemListener() {
  if (mediaQueryInitialized || typeof window === 'undefined' || !window.matchMedia) return;
  mediaQueryInitialized = true;

  const mq = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    const systemTheme: ResolvedTheme = mq.matches ? 'dark' : 'light';
    const resolvedTheme = computeResolved(currentSnapshot.preference, systemTheme);
    currentSnapshot = {
      preference: currentSnapshot.preference,
      systemTheme,
      resolvedTheme,
    };
    applyThemeToDocument(resolvedTheme);
    emitChange();
  };

  mq.addEventListener('change', onChange);

  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    const preference = readStoredPreference();
    const systemTheme = readSystemTheme();
    const resolvedTheme = computeResolved(preference, systemTheme);
    currentSnapshot = { preference, systemTheme, resolvedTheme };
    applyThemeToDocument(resolvedTheme);
    emitChange();
  });
}

function subscribe(listener: () => void) {
  ensureSystemListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ThemeSnapshot {
  return currentSnapshot;
}

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    applyThemeToDocument(snapshot.resolvedTheme);
  }, [snapshot.resolvedTheme]);

  const setPreference = useCallback((pref: ThemePreference) => {
    setThemePreference(pref);
  }, []);

  const toggleLightDark = useCallback(() => {
    return toggleManualLightDark();
  }, []);

  return {
    preference: snapshot.preference,
    systemTheme: snapshot.systemTheme,
    resolvedTheme: snapshot.resolvedTheme,
    isDark: snapshot.resolvedTheme === 'dark',
    setPreference,
    toggleLightDark,
  };
}
