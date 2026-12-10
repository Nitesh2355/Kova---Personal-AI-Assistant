import { Download, Share, WifiOff, X } from 'lucide-react';
import { useState } from 'react';
import { useModalBackHandler } from '../hooks/useModalBackHandler.ts';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useModalBackHandler(showIOSGuide, 'ios-install', () => setShowIOSGuide(false));

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-2 rounded-xl bg-[#8215F5]/15 hover:bg-[#8215F5]/25 border border-[#8215F5]/35 text-accent-soft font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'h-10 px-3 text-xs' : 'h-10 px-4 text-sm'
        }`}
      >
        <Download className="w-4 h-4" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center gap-2 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-ink font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'h-10 px-3 text-xs' : 'h-10 px-4 text-sm'
          }`}
        >
          <Share className="w-3.5 h-3.5 text-accent-soft" />
          <span>Install</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-2xl bg-surface border border-edge-strong p-5 shadow-2xl">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-ink">
                  Install Kova on iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-ink-soft list-decimal list-inside">
                <li>
                  Tap the <span className="text-ink font-medium">Share</span> icon in Safari.
                </li>
                <li>
                  Scroll down and select{' '}
                  <span className="text-ink font-medium">Add to Home Screen</span>.
                </li>
                <li>Open Kova from your Home Screen to enable push reminders.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full h-10 rounded-xl bg-[#8215F5] text-white text-sm font-medium cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed top-16 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl bg-amber-500/15 border border-amber-500/35 backdrop-blur-md px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-200">
      <WifiOff className="w-3.5 h-3.5" />
      <span>Offline mode - changes will need a connection to sync</span>
    </div>
  );
}
