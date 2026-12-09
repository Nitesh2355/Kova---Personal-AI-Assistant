import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  Mic,
  Moon,
  RefreshCw,
  Sun,
  User,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useTheme } from '../hooks/useTheme.ts';
import { supabase } from '../lib/supabase.ts';

export function AuthScreen() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [canResend, setCanResend] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  const { isDark, toggleLightDark } = useTheme();

  useEffect(() => {
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const searchParams = new URLSearchParams(window.location.search);
    const errDesc =
      hashParams.get('error_description') ||
      searchParams.get('error_description') ||
      hashParams.get('error') ||
      searchParams.get('error');

    if (errDesc) {
      setError(errDesc.replace(/\+/g, ' '));
      setCanResend(true);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLoading(true);
    try {
      if (mode === 'register') {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            emailRedirectTo: window.location.origin,
            data: {
              display_name: displayName.trim() || email.trim().split('@')[0],
            },
          },
        });
        if (signUpErr) throw signUpErr;
        if (data.user && !data.session) {
          setInfoMessage(
            'Account created. Check your email inbox to confirm your address, then sign in.',
          );
          setCanResend(true);
          setMode('login');
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) throw signInErr;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      setError(msg);
      if (msg.toLowerCase().includes('confirm') || msg.toLowerCase().includes('verified')) {
        setCanResend(true);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Enter your email address above first so we can resend the confirmation link.');
      return;
    }
    setError(null);
    setInfoMessage(null);
    setResending(true);
    try {
      const { error: resendErr } = await supabase.auth.resend({
        type: 'signup',
        email: trimmedEmail,
        options: {
          emailRedirectTo: window.location.origin,
        },
      });
      if (resendErr) throw resendErr;
      setInfoMessage('A fresh verification link has been sent to your email.');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not resend verification email.');
    } finally {
      setResending(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMessage(null);
    setGoogleLoading(true);
    try {
      const { error: oauthErr } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (oauthErr) throw oauthErr;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google sign-in is unavailable.';
      setError(
        msg.toLowerCase().includes('provider')
          ? 'Google sign-in is not enabled in your Supabase Auth Providers yet. Use Email & Password above or enable Google in Supabase Dashboard.'
          : msg,
      );
      setGoogleLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-canvas text-ink flex flex-col items-center justify-center px-4 py-10">
      <button
        type="button"
        onClick={toggleLightDark}
        aria-label={isDark ? 'Switch to Light mode' : 'Switch to Dark mode'}
        title={isDark ? 'Switch to Light mode' : 'Switch to Dark mode'}
        className="absolute top-4 right-4 h-10 px-3 rounded-xl bg-surface hover:bg-elevated border border-edge-strong text-xs font-medium text-ink-soft inline-flex items-center gap-1.5 transition-colors cursor-pointer"
      >
        {isDark ? (
          <>
            <Sun className="w-4 h-4 text-amber-400" />
            <span>Light</span>
          </>
        ) : (
          <>
            <Moon className="w-4 h-4 text-accent-soft" />
            <span>Dark</span>
          </>
        )}
      </button>

      <div className="w-full max-w-[400px]">
        {/* Brand mark */}
        <div className="text-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-surface border border-edge-strong mx-auto flex items-center justify-center mb-4">
            <Mic className="w-5 h-5 text-accent-soft" />
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-ink">Kova</h1>
          <p className="mt-1.5 text-sm text-ink-muted">Open. Capture. Save. Done.</p>
        </div>

        {/* Auth card */}
        <div className="rounded-3xl bg-surface border border-edge p-6">
          <div className="grid grid-cols-2 p-1 rounded-xl bg-canvas border border-edge mb-5">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`h-9 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                mode === 'login' ? 'bg-elevated text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError(null);
              }}
              className={`h-9 rounded-lg text-sm font-medium transition-colors cursor-pointer ${
                mode === 'register' ? 'bg-elevated text-ink' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-medium text-ink-muted mb-1.5">Name</label>
                <div className="relative">
                  <User className="w-4 h-4 text-ink-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    autoComplete="name"
                    className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-canvas border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1.5">Email</label>
              <div className="relative">
                <Mail className="w-4 h-4 text-ink-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-canvas border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-ink-muted mb-1.5">Password</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-ink-faint absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 6 characters"
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  className="w-full h-11 pl-10 pr-3.5 rounded-xl bg-canvas border border-edge-strong text-sm text-ink placeholder:text-ink-faint focus:outline-none focus:border-[#8215F5]"
                />
              </div>
            </div>

            {infoMessage && (
              <div className="flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl px-3 py-2.5">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{infoMessage}</span>
              </div>
            )}

            {error && (
              <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/25 rounded-xl px-3 py-2">
                {error}
              </p>
            )}

            {canResend && (
              <button
                type="button"
                onClick={() => void handleResendVerification()}
                disabled={resending}
                className="w-full h-9 rounded-xl bg-tint hover:bg-tint-hover border border-edge-strong text-xs font-medium text-accent-soft flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
              >
                {resending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Resend verification email</span>
              </button>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full h-11 mt-1 rounded-xl bg-[#8215F5] hover:bg-[#9333FA] disabled:opacity-60 text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <span>{mode === 'register' ? 'Create account' : 'Sign in'}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <div className="relative my-5 flex items-center justify-center">
            <div className="border-t border-edge w-full" />
            <span className="bg-surface px-3 text-xs text-ink-faint whitespace-nowrap">or</span>
            <div className="border-t border-edge w-full" />
          </div>

          <button
            type="button"
            onClick={() => void handleGoogleSignIn()}
            disabled={googleLoading}
            className="w-full h-11 rounded-xl bg-elevated hover:bg-elevated-hover border border-edge-strong text-sm font-medium text-ink flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
          >
            {googleLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#EA4335"
                    d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.2 0-5.9-2.7-5.9-6s2.7-6 5.9-6c1.8 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.5 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
                  />
                </svg>
                <span>Continue with Google</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
