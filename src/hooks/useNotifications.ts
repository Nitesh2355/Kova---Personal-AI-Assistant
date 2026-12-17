import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase.ts';

const VAPID_PUBLIC_KEY = 'BJfq9YmKHMgwKj-626x7blJCywKftRix5TqtJcpfr_ZWQ9hhYteJ9A_gXHsJn4HYovO70tjZeqFKh8gLh16ncgI';
function urlBase64ToUint8Array(value: string): Uint8Array {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((char) => char.charCodeAt(0)));
}

export type NotificationState = 'unsupported' | 'denied' | 'default' | 'granted';

export function useNotifications() {
  const isSupported = typeof window !== 'undefined' && 'Notification' in window;
  const [permission, setPermission] = useState<NotificationState>(() => {
    if (!isSupported) return 'unsupported';
    return Notification.permission;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isSupported) {
      setPermission(Notification.permission);
    }
  }, [isSupported]);

  const requestPermission = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    if (!isSupported) {
      const msg =
        'Browser notifications are not supported on this device. Install Kova as a PWA on a supported browser to receive reminder alerts.';
      setError(msg);
      return { ok: false, message: msg };
    }
    setBusy(true);
    setError(null);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted') {
        return { ok: true, message: 'Reminder notifications enabled on this device.' };
      }
      const msg =
        result === 'denied'
          ? 'Notifications are blocked in your browser settings. Reminders cannot be delivered through system notifications until you allow them.'
          : 'Notification permission was dismissed. Reminders cannot be delivered through system notifications until allowed.';
      setError(msg);
      return { ok: false, message: msg };
    } catch {
      const msg = 'Could not request notification permission in this browser.';
      setError(msg);
      return { ok: false, message: msg };
    } finally {
      setBusy(false);
    }
  }, [isSupported]);

  const showNotification = useCallback(
    async (title: string, body: string, tag?: string): Promise<boolean> => {
      if (!isSupported || Notification.permission !== 'granted') return false;
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg && 'showNotification' in reg) {
            await reg.showNotification(title, {
              body,
              icon: '/pwa-192x192.png',
              badge: '/pwa-192x192.png',
              tag: tag || 'kova-reminder',
            });
            return true;
          }
        }
        new Notification(title, { body, icon: '/pwa-192x192.png', tag });
        return true;
      } catch {
        return false;
      }
    },
    [isSupported],
  );

  const subscribeToBackgroundPush = useCallback(async (userId: string): Promise<{ok:boolean;message:string}> => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      return {ok:false,message:'Background push is not supported by this browser.'};
    }
    try {
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as BufferSource,
        });
      }
      const json = subscription.toJSON();
      const p256dh = json.keys?.p256dh;
      const auth = json.keys?.auth;
      if (!subscription.endpoint || !p256dh || !auth) {
        return {ok:false,message:'The browser did not provide a complete push subscription.'};
      }
      const {error:saveError} = await supabase.from('push_subscriptions').upsert({
        user_id:userId, endpoint:subscription.endpoint, p256dh, auth,
        expiration_time:subscription.expirationTime ? new Date(subscription.expirationTime).toISOString() : null,
        user_agent:navigator.userAgent, last_seen_at:new Date().toISOString(), updated_at:new Date().toISOString(),
      }, {onConflict:'endpoint'});
      if (saveError) throw saveError;
      return {ok:true,message:'Background reminders are connected on this device.'};
    } catch (err) {
      return {ok:false,message:err instanceof Error ? err.message : 'Could not connect background reminders.'};
    }
  }, []);

  return {
    isSupported,
    permission,
    isGranted: permission === 'granted',
    busy,
    error,
    requestPermission,
    showNotification,
    subscribeToBackgroundPush,
  };
}
