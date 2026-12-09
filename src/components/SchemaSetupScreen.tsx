import { Check, Copy, Database, Loader2, LogOut, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import schemaSql from '../../supabase/schema.sql?raw';

interface SchemaSetupScreenProps {
  email: string;
  onRetry: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function SchemaSetupScreen({ email, onRetry, onSignOut }: SchemaSetupScreenProps) {
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(schemaSql);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const handleCheck = async () => {
    setChecking(true);
    try {
      await onRetry();
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-2xl rounded-3xl bg-surface border border-edge-strong p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-[#8215F5]/15 text-accent-soft flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-display text-xl font-semibold text-ink">
                Initialize your Supabase tables
              </h1>
              <p className="text-xs text-ink-muted">
                Signed in as {email} · One-time setup
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="h-9 px-3 rounded-xl bg-tint hover:bg-tint-hover text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>

        <p className="text-sm text-ink-soft leading-relaxed">
          Your Supabase connection is working, and the tables (
          <code className="text-accent-soft">profiles</code>,{' '}
          <code className="text-accent-soft">categories</code>,{' '}
          <code className="text-accent-soft">items</code>,{' '}
          <code className="text-accent-soft">reminders</code>) just need to be created once in your
          Supabase SQL Editor.
        </p>

        <ol className="text-xs text-ink-muted space-y-1.5 list-decimal list-inside">
          <li>Copy the SQL schema below.</li>
          <li>
            Open your Supabase Dashboard → <strong className="text-ink">SQL Editor</strong> → paste
            and click <strong className="text-ink">Run</strong>.
          </li>
          <li>
            Return here and click <strong className="text-ink">Check &amp; Enter Kova</strong>.
          </li>
        </ol>

        <div className="relative">
          <pre className="max-h-60 overflow-auto rounded-2xl bg-canvas border border-edge p-4 text-[11px] leading-relaxed text-ink-soft font-mono">
            {schemaSql}
          </pre>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="absolute top-3 right-3 h-8 px-3 rounded-lg bg-elevated hover:bg-elevated-hover border border-edge-strong text-xs font-medium text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copied ? 'Copied SQL' : 'Copy SQL'}
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 pt-1">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="w-full sm:flex-1 h-11 rounded-xl bg-elevated hover:bg-elevated-hover border border-edge-strong text-sm font-medium text-ink inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {copied ? (
              <Check className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
            ) : (
              <Copy className="w-4 h-4" />
            )}
            {copied ? 'Copied to clipboard' : 'Copy SQL Schema'}
          </button>
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleCheck()}
            className="w-full sm:flex-1 h-11 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-60 text-white text-sm font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            {checking ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" />
            )}
            <span>Check &amp; Enter Kova</span>
          </button>
        </div>
      </div>
    </div>
  );
}
