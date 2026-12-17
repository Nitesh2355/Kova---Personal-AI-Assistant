import {
  AlertTriangle,
  Bell,
  Camera,
  Check,
  Download,
  FolderKanban,
  Globe,
  Loader2,
  LogOut,
  Mic,
  Monitor,
  Moon,
  Palette,
  Send,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNotifications } from '../hooks/useNotifications.ts';
import { useTheme, type ThemePreference } from '../hooks/useTheme.ts';
import { COMMON_TIMEZONES } from '../lib/helpers.ts';
import type { Profile, VoiceCaptureMode, VoiceLanguage } from '../shared/types.ts';
import { AiProviderSettingsSection } from './AiProviderSettingsSection.tsx';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface SettingsViewProps {
  profile: Profile;
  onUpdateProfile: (data: {
    displayName?: string;
    avatarUrl?: string | null;
    timezone?: string;
    voiceLanguage?: VoiceLanguage;
    voiceCaptureMode?: VoiceCaptureMode;
    autoSaveVoice?: boolean;
    notificationsEnabled?: boolean;
  }) => Promise<void>;
  onOpenCategories: () => void;
  onExportData: () => void;
  onSignOut: () => Promise<void>;
  onNotify: (title: string, subtitle?: string) => void;
}

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  description: string;
  icon: typeof Sun;
}> = [
  { id: 'system', label: 'System', description: 'Follow device', icon: Monitor },
  { id: 'light', label: 'Light', description: 'Always light', icon: Sun },
  { id: 'dark', label: 'Dark', description: 'Always dark', icon: Moon },
];

async function compressAvatarImage(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const targetSize = 192;
    const cropSize = Math.min(img.naturalWidth, img.naturalHeight);
    const sx = Math.max(0, (img.naturalWidth - cropSize) / 2);
    const sy = Math.max(0, (img.naturalHeight - cropSize) / 2);

    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Image processing is unavailable in this browser.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, cropSize, cropSize, 0, 0, targetSize, targetSize);

    const webp = canvas.toDataURL('image/webp', 0.84);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }
    return canvas.toDataURL('image/jpeg', 0.84);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function SettingsView({
  profile,
  onUpdateProfile,
  onOpenCategories,
  onExportData,
  onSignOut,
  onNotify,
}: SettingsViewProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [savingName, setSavingName] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDisplayName(profile.displayName);
  }, [profile.displayName]);

  const notifications = useNotifications();
  const { preference, resolvedTheme, systemTheme, setPreference } = useTheme();

  const handleSaveProfileName = async (e: FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    setSavingName(true);
    try {
      await onUpdateProfile({ displayName: displayName.trim() });
      onNotify('Profile updated');
    } finally {
      setSavingName(false);
    }
  };

  const handleAvatarFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      onNotify('Invalid file', 'Please choose an image file (PNG, JPG, or WebP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotify('Image too large', 'Please pick an image under 10 MB.');
      return;
    }

    setSavingAvatar(true);
    try {
      const dataUrl = await compressAvatarImage(file);
      await onUpdateProfile({ avatarUrl: dataUrl });
      onNotify('Profile photo updated');
    } catch (err) {
      onNotify(
        'Could not update photo',
        err instanceof Error ? err.message : 'Please try another image.',
      );
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (!profile.avatarUrl) return;
    setSavingAvatar(true);
    try {
      await onUpdateProfile({ avatarUrl: null });
      onNotify('Profile photo removed');
    } catch (err) {
      onNotify(
        'Could not remove photo',
        err instanceof Error ? err.message : 'Please try again.',
      );
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleToggleNotifications = async () => {
    if (profile.notificationsEnabled && notifications.isGranted) {
      await onUpdateProfile({ notificationsEnabled: false });
      onNotify('Reminder notifications turned off');
      return;
    }

    if (!notifications.isGranted) {
      const res = await notifications.requestPermission();
      if (!res.ok) {
        onNotify('Notifications unavailable', res.message);
        return;
      }
    }
    const push = await notifications.subscribeToBackgroundPush(profile.id);
    if (!push.ok) {
      onNotify('Background reminders not connected', push.message);
      return;
    }
    await onUpdateProfile({ notificationsEnabled: true });
    onNotify('Background reminders enabled', push.message);
  };

  const handleTestNotification = async () => {
    const shown = await notifications.showNotification(
      'Kova Reminders Active',
      'Reminder alerts are ready on this device.',
      'kova-test',
    );
    if (shown) {
      onNotify('Test notification sent');
    } else {
      onNotify('Notifications not active', 'Allow browser notifications first.');
    }
  };

  const handleSelectTheme = (next: ThemePreference) => {
    setPreference(next);
    if (next === 'system') {
      onNotify('Theme set to System', `Following your device (${systemTheme} mode).`);
    } else {
      onNotify(next === 'dark' ? 'Dark mode enabled' : 'Light mode enabled');
    }
  };

  const activeNotifications = profile.notificationsEnabled && notifications.isGranted;

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Settings</h1>
        <p className="mt-1 text-xs text-ink-muted">
          Tailor your appearance, voice assistant, timezone, reminders, and account.
        </p>
      </div>

      {/* 1. Appearance (System / Light / Dark) */}
      <section className="rounded-2xl bg-surface border border-edge p-5 space-y-4">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
          <Palette className="w-4 h-4 text-accent-soft" />
          <h2>Appearance</h2>
        </div>

        {/* 3-way Theme Mode Selector: System / Light / Dark */}
        <div
          role="radiogroup"
          aria-label="Theme mode"
          className="grid grid-cols-3 gap-2 p-1.5 rounded-2xl bg-canvas border border-edge"
        >
          {THEME_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = preference === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => handleSelectTheme(opt.id)}
                className={`flex flex-col sm:flex-row items-center justify-center gap-1.5 sm:gap-2 py-2.5 px-2.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#8215F5] text-white'
                    : 'text-ink-muted hover:text-ink hover:bg-tint'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <div className="text-center sm:text-left">
                  <span className="block leading-tight">{opt.label}</span>
                  <span
                    className={`hidden sm:block text-[10px] leading-tight mt-0.5 ${
                      active ? 'text-white/80' : 'text-ink-faint'
                    }`}
                  >
                    {opt.description}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        <p className="text-xs text-ink-muted">
          {preference === 'system'
            ? `Following your device setting - currently showing ${resolvedTheme === 'dark' ? 'Dark' : 'Light'} mode.`
            : `Manually set to ${resolvedTheme === 'dark' ? 'Dark' : 'Light'} mode.`}
        </p>
      </section>

      {/* 2. Profile */}
      <section className="rounded-2xl bg-surface border border-edge p-5 space-y-4">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
          <User className="w-4 h-4 text-accent-soft" />
          <h2>Profile</h2>
        </div>

        {/* Profile photo uploader */}
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={savingAvatar}
            onClick={() => fileInputRef.current?.click()}
            aria-label={profile.avatarUrl ? 'Change profile photo' : 'Add profile photo'}
            className="relative w-16 h-16 rounded-full bg-canvas border border-edge-strong flex items-center justify-center shrink-0 group cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#8215F5]/60 disabled:opacity-60"
          >
            <span className="w-full h-full rounded-full overflow-hidden flex items-center justify-center">
              {profile.avatarUrl ? (
                <img
                  src={profile.avatarUrl}
                  alt={profile.displayName || 'Profile'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-7 h-7 text-ink-muted group-hover:text-ink transition-colors" />
              )}
            </span>
            <span className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full bg-[#8215F5] text-white border-2 border-surface flex items-center justify-center shadow-sm">
              {savingAvatar ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Camera className="w-3 h-3" />
              )}
            </span>
          </button>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handleAvatarFileChange(e)}
            className="hidden"
          />

          <div className="min-w-0 space-y-1.5">
            <p className="text-sm font-medium text-ink">Profile photo</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={savingAvatar}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-3.5 rounded-xl bg-elevated hover:bg-elevated-hover border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Camera className="w-3.5 h-3.5 text-accent-soft" />
                {profile.avatarUrl ? 'Change photo' : 'Add photo'}
              </button>
              {profile.avatarUrl && (
                <button
                  type="button"
                  disabled={savingAvatar}
                  onClick={() => void handleRemoveAvatar()}
                  className="h-9 px-3 rounded-xl bg-canvas hover:bg-rose-500/10 border border-edge text-xs font-medium text-ink-muted hover:text-rose-500 dark:hover:text-rose-400 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>

        <form onSubmit={handleSaveProfileName} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Your name"
            className="w-full sm:flex-1 h-11 px-3.5 rounded-xl bg-canvas border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
          />
          <button
            type="submit"
            disabled={savingName || displayName.trim() === profile.displayName}
            className="w-full sm:w-auto h-11 px-5 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-45 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
          >
            {savingName ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            Save
          </button>
        </form>

        <p className="text-xs text-ink-muted">
          Signed in as <span className="text-ink-soft font-medium">{profile.email}</span>
        </p>
      </section>

      {/* 3. Multi-Provider AI & Secure API Key Manager */}
      <AiProviderSettingsSection onNotify={onNotify} />

      {/* 4. Voice Assistant Preferences */}
      <section className="rounded-2xl bg-surface border border-edge p-5 space-y-4">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
          <Mic className="w-4 h-4 text-accent-soft" />
          <h2>Voice Assistant</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1.5">
              Voice language
            </label>
            <select
              value={profile.voiceLanguage}
              onChange={(e) =>
                void onUpdateProfile({ voiceLanguage: e.target.value as VoiceLanguage })
              }
              className="w-full h-10 px-3 rounded-xl bg-canvas border border-edge-strong text-sm text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
            >
              <option value="auto">English, Hindi &amp; Hinglish (Auto)</option>
              <option value="hinglish">Hinglish (Priority)</option>
              <option value="hi">Hindi (हिन्दी)</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-muted mb-1.5">
              Speech recognition provider
            </label>
            <select
              value={profile.voiceCaptureMode}
              onChange={(e) =>
                void onUpdateProfile({ voiceCaptureMode: e.target.value as VoiceCaptureMode })
              }
              className="w-full h-10 px-3 rounded-xl bg-canvas border border-edge-strong text-sm text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
            >
              <option value="auto">Auto (Browser Live + Gemini fallback)</option>
              <option value="gemini_audio">Gemini Multilingual Audio</option>
              <option value="browser">Browser Speech Recognition</option>
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 pt-2 border-t border-edge">
          <div>
            <p className="text-sm font-medium text-ink-soft">Auto-save clear voice commands</p>
            <p className="text-xs text-ink-muted">
              Save immediately without confirmation when Kova understands your command confidently.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={profile.autoSaveVoice}
            onClick={() => void onUpdateProfile({ autoSaveVoice: !profile.autoSaveVoice })}
            className={`w-12 h-7 rounded-full p-1 transition-colors shrink-0 cursor-pointer ${
              profile.autoSaveVoice ? 'bg-[#8215F5]' : 'bg-edge-strong'
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
                profile.autoSaveVoice ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </section>

      {/* 4. Timezone */}
      <section className="rounded-2xl bg-surface border border-edge p-5 space-y-3">
        <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
          <Globe className="w-4 h-4 text-accent-soft" />
          <h2>Timezone</h2>
        </div>
        <select
          value={profile.timezone}
          onChange={(e) => void onUpdateProfile({ timezone: e.target.value })}
          className="w-full h-10 px-3 rounded-xl bg-canvas border border-edge-strong text-sm text-ink focus:outline-none focus:border-[#8215F5] cursor-pointer"
        >
          {COMMON_TIMEZONES.map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
        <p className="text-xs text-ink-muted">
          Used to interpret spoken dates and times like “kal subah 10 baje” or “tomorrow at 11 AM”.
        </p>
      </section>

      {/* 5. Notifications & PWA */}
      <section className="rounded-2xl bg-surface border border-edge p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 text-sm font-semibold text-ink">
            <Bell className="w-4 h-4 text-accent-soft" />
            <h2>Notifications &amp; PWA</h2>
          </div>
          <PWAInstallButton />
        </div>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-ink-soft">Reminder notifications</p>
            <p className="text-xs text-ink-muted">
              {activeNotifications
                ? 'Active on this device.'
                : 'Allow browser and PWA notifications for scheduled reminders.'}
            </p>
          </div>
          <button
            type="button"
            disabled={notifications.busy || !notifications.isSupported}
            onClick={() => void handleToggleNotifications()}
            className={`h-9 px-4 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeNotifications
                ? 'bg-elevated hover:bg-elevated-hover text-ink border border-edge'
                : 'bg-[#8215F5] hover:bg-[#9333FA] text-white disabled:opacity-40'
            }`}
          >
            {notifications.busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : activeNotifications ? (
              'Disable'
            ) : (
              'Enable'
            )}
          </button>
        </div>

        {!activeNotifications && (
          <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-800 dark:text-amber-200/90">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500 dark:text-amber-400" />
            <p className="leading-relaxed">
              {notifications.permission === 'denied'
                ? 'Browser notifications are currently blocked. Reminders cannot be delivered through push or system notifications until you allow notifications in browser settings.'
                : notifications.permission === 'unsupported'
                  ? 'System notifications are not available in this browser context. Install Kova as a PWA on a supported device for reminder alerts.'
                  : 'Notifications are currently disabled. Reminders cannot be delivered through system notifications while turned off.'}
            </p>
          </div>
        )}

        {notifications.error && (
          <p className="text-xs text-rose-500 dark:text-rose-400">{notifications.error}</p>
        )}

        {activeNotifications && (
          <button
            type="button"
            onClick={() => void handleTestNotification()}
            className="h-9 px-3.5 rounded-xl bg-canvas hover:bg-elevated border border-edge-strong text-xs font-medium text-ink-soft inline-flex items-center gap-2 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5 text-accent-soft" />
            Send test notification
          </button>
        )}
      </section>

      {/* 6. Categories, Export & Sign Out */}
      <section className="rounded-2xl bg-surface border border-edge divide-y divide-edge">
        <button
          type="button"
          onClick={onOpenCategories}
          className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-tint transition-colors cursor-pointer rounded-t-2xl"
        >
          <div className="flex items-center gap-3">
            <FolderKanban className="w-4 h-4 text-accent-soft" />
            <div>
              <p className="text-sm font-medium text-ink">Manage categories</p>
              <p className="text-xs text-ink-muted">Edit default areas or add custom categories</p>
            </div>
          </div>
          <span className="text-xs font-medium text-accent-soft">Open</span>
        </button>

        <button
          type="button"
          onClick={onExportData}
          className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-tint transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3">
            <Download className="w-4 h-4 text-accent-soft" />
            <div>
              <p className="text-sm font-medium text-ink">Export all data</p>
              <p className="text-xs text-ink-muted">
                Download your tasks, ideas, notes, categories, and reminders as JSON
              </p>
            </div>
          </div>
          <span className="text-xs font-medium text-accent-soft">Download</span>
        </button>

        <button
          type="button"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            await onSignOut();
            setSigningOut(false);
          }}
          className="w-full px-5 py-4 flex items-center justify-between text-left hover:bg-rose-500/[0.06] transition-colors cursor-pointer rounded-b-2xl"
        >
          <div className="flex items-center gap-3">
            <LogOut className="w-4 h-4 text-rose-500 dark:text-rose-400" />
            <div>
              <p className="text-sm font-medium text-rose-600 dark:text-rose-400">Sign out</p>
              <p className="text-xs text-ink-muted">End your Supabase session on this device</p>
            </div>
          </div>
        </button>
      </section>

      <footer className="pt-2 pb-1 text-center">
        <p className="text-xs text-ink-muted">Crafted with ❤️ by Nitesh</p>
      </footer>
    </div>
  );
}
