-- Kova Personal AI Assistant - Supabase PostgreSQL Schema
-- Run this once in your Supabase Dashboard → SQL Editor.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Profiles
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT 'Personal',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  voice_language TEXT NOT NULL DEFAULT 'auto' CHECK (voice_language IN ('auto', 'en', 'hi', 'hinglish')),
  voice_capture_mode TEXT NOT NULL DEFAULT 'auto' CHECK (voice_capture_mode IN ('auto', 'browser', 'gemini_audio')),
  auto_save_voice BOOLEAN NOT NULL DEFAULT TRUE,
  notifications_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Categories
CREATE TABLE IF NOT EXISTS public.categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'folder',
  color TEXT NOT NULL DEFAULT '#8215F5',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_system_inbox BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, name)
);

CREATE INDEX IF NOT EXISTS idx_categories_user_id ON public.categories(user_id);

-- 3. Items (Tasks, Ideas, Notes, Reminders)
CREATE TABLE IF NOT EXISTS public.items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  item_type TEXT NOT NULL DEFAULT 'task' CHECK (item_type IN ('task', 'idea', 'note', 'reminder')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  is_favourite BOOLEAN NOT NULL DEFAULT FALSE,
  due_at TIMESTAMPTZ,
  has_explicit_time BOOLEAN NOT NULL DEFAULT FALSE,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_items_user_status_due ON public.items(user_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_items_user_category ON public.items(user_id, category_id);
CREATE INDEX IF NOT EXISTS idx_items_user_favourite ON public.items(user_id, is_favourite) WHERE is_favourite = TRUE;

-- 4. Reminders
CREATE TABLE IF NOT EXISTS public.reminders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_id UUID NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  scheduled_at TIMESTAMPTZ NOT NULL,
  recurrence TEXT NOT NULL DEFAULT 'none' CHECK (recurrence IN ('none', 'daily', 'weekly', 'monthly', 'custom')),
  recurrence_interval_days INTEGER,
  delivery_status TEXT NOT NULL DEFAULT 'scheduled' CHECK (delivery_status IN ('scheduled', 'delivered', 'snoozed', 'failed')),
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  snoozed_until TIMESTAMPTZ,
  last_delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_reminders_due_scan ON public.reminders(user_id, completed, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_reminders_item_id ON public.reminders(item_id);

-- Automatic updated_at trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_categories_updated_at ON public.categories;
CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON public.categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_items_updated_at ON public.items;
CREATE TRIGGER trg_items_updated_at BEFORE UPDATE ON public.items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_reminders_updated_at ON public.reminders;
CREATE TRIGGER trg_reminders_updated_at BEFORE UPDATE ON public.reminders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Row Level Security (strict per-user isolation)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own profile" ON public.profiles;
CREATE POLICY "Users manage own profile" ON public.profiles
  FOR ALL USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users manage own categories" ON public.categories;
CREATE POLICY "Users manage own categories" ON public.categories
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own items" ON public.items;
CREATE POLICY "Users manage own items" ON public.items
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own reminders" ON public.reminders;
CREATE POLICY "Users manage own reminders" ON public.reminders
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 5. Optional Personal Growth Habits
CREATE TABLE IF NOT EXISTS public.habits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_days_per_week INTEGER NOT NULL DEFAULT 5 CHECK (target_days_per_week BETWEEN 1 AND 7),
  color TEXT NOT NULL DEFAULT '#8215F5',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_habits_user_id ON public.habits(user_id);

-- 6. Habit Check-in Logs (one per habit per local date)
CREATE TABLE IF NOT EXISTS public.habit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  habit_id UUID NOT NULL REFERENCES public.habits(id) ON DELETE CASCADE,
  logged_date DATE NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (habit_id, logged_date)
);

CREATE INDEX IF NOT EXISTS idx_habit_logs_user_date ON public.habit_logs(user_id, logged_date DESC);

-- 7. Proactive AI Recommendation History (audit trail of pending/applied/dismissed suggestions)
CREATE TABLE IF NOT EXISTS public.ai_recommendations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('category', 'task', 'organization', 'productivity', 'growth')),
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  expected_benefit TEXT NOT NULL DEFAULT '',
  proposed_changes JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_destructive BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
  applied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_recommendations_user_status ON public.ai_recommendations(user_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_habits_updated_at ON public.habits;
CREATE TRIGGER trg_habits_updated_at BEFORE UPDATE ON public.habits
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_ai_recommendations_updated_at ON public.ai_recommendations;
CREATE TRIGGER trg_ai_recommendations_updated_at BEFORE UPDATE ON public.ai_recommendations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.habits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.habit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_recommendations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own habits" ON public.habits;
CREATE POLICY "Users manage own habits" ON public.habits
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own habit logs" ON public.habit_logs;
CREATE POLICY "Users manage own habit logs" ON public.habit_logs
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own ai recommendations" ON public.ai_recommendations;
CREATE POLICY "Users manage own ai recommendations" ON public.ai_recommendations
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- 8. Persistent AI Chat Conversations
CREATE TABLE IF NOT EXISTS public.ai_conversations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'New chat',
  summary TEXT NOT NULL DEFAULT '',
  summary_message_count INTEGER NOT NULL DEFAULT 0 CHECK (summary_message_count >= 0),
  message_count INTEGER NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_conversations_user_recent
  ON public.ai_conversations(user_id, last_message_at DESC);

-- 9. Persistent AI Chat Messages (lightweight text records with keyset pagination & dedup)
CREATE TABLE IF NOT EXISTS public.ai_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.ai_conversations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  client_message_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ai_messages_conv_created
  ON public.ai_messages(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_messages_user_conv
  ON public.ai_messages(user_id, conversation_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ai_messages_dedup
  ON public.ai_messages(conversation_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_ai_conversations_updated_at ON public.ai_conversations;
CREATE TRIGGER trg_ai_conversations_updated_at BEFORE UPDATE ON public.ai_conversations
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.ai_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ai conversations" ON public.ai_conversations;
CREATE POLICY "Users manage own ai conversations" ON public.ai_conversations
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own ai messages" ON public.ai_messages;
CREATE POLICY "Users manage own ai messages" ON public.ai_messages
  FOR ALL
  USING (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.ai_conversations c
      WHERE c.id = conversation_id
        AND c.user_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = user_id
    AND EXISTS (
      SELECT 1
      FROM public.ai_conversations c
      WHERE c.id = conversation_id
        AND c.user_id = auth.uid()
    )
  );

-- =========================================================================
-- MULTI-PROVIDER AI & ENCRYPTED API KEY MANAGER
-- =========================================================================

-- 10. Encrypted User AI Provider Keys (AES-256-GCM; never plaintext)
CREATE TABLE IF NOT EXISTS public.ai_provider_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom')),
  base_url TEXT,
  default_model TEXT,
  label TEXT NOT NULL,
  masked_key TEXT NOT NULL,
  encrypted_key TEXT NOT NULL,
  iv TEXT NOT NULL,
  auth_tag TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'connected'
    CHECK (status IN (
      'connected',
      'temporarily_unavailable',
      'invalid',
      'quota_exceeded',
      'rate_limited',
      'model_error',
      'error',
      'disabled'
    )),
  last_tested_at TIMESTAMPTZ,
  last_test_valid BOOLEAN,
  last_test_message TEXT,
  last_used_at TIMESTAMPTZ,
  last_error TEXT,
  last_error_at TIMESTAMPTZ,
  last_error_category TEXT,
  cooldown_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Idempotent upgrade for existing installations (preserves all existing encrypted keys)
ALTER TABLE public.ai_provider_keys
  ADD COLUMN IF NOT EXISTS base_url TEXT,
  ADD COLUMN IF NOT EXISTS default_model TEXT,
  ADD COLUMN IF NOT EXISTS last_test_valid BOOLEAN,
  ADD COLUMN IF NOT EXISTS last_test_message TEXT,
  ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error_category TEXT,
  ADD COLUMN IF NOT EXISTS cooldown_until TIMESTAMPTZ;

ALTER TABLE public.ai_provider_keys
  DROP CONSTRAINT IF EXISTS ai_provider_keys_provider_check;

ALTER TABLE public.ai_provider_keys
  ADD CONSTRAINT ai_provider_keys_provider_check
  CHECK (provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom'));

ALTER TABLE public.ai_provider_keys
  DROP CONSTRAINT IF EXISTS ai_provider_keys_status_check;

ALTER TABLE public.ai_provider_keys
  ADD CONSTRAINT ai_provider_keys_status_check CHECK (
    status IN (
      'connected',
      'temporarily_unavailable',
      'invalid',
      'quota_exceeded',
      'rate_limited',
      'model_error',
      'error',
      'disabled'
    )
  );

CREATE INDEX IF NOT EXISTS idx_ai_provider_keys_user_provider
  ON public.ai_provider_keys(user_id, provider, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_provider_keys_user_custom
  ON public.ai_provider_keys(user_id, provider, created_at DESC)
  WHERE provider = 'custom';

-- 11. Per-User AI Routing, Default Model & Fallback Chain Settings
CREATE TABLE IF NOT EXISTS public.ai_provider_settings (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  primary_provider TEXT NOT NULL DEFAULT 'gemini'
    CHECK (primary_provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom')),
  primary_key_id UUID REFERENCES public.ai_provider_keys(id) ON DELETE SET NULL,
  primary_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
  fallback_chain JSONB NOT NULL DEFAULT '[]'::jsonb,
  voice_provider TEXT NOT NULL DEFAULT 'gemini'
    CHECK (voice_provider IN ('gemini', 'openai')),
  voice_key_id UUID REFERENCES public.ai_provider_keys(id) ON DELETE SET NULL,
  voice_model TEXT NOT NULL DEFAULT 'gemini-3.5-transcribe',
  allow_legacy_fallback BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Per-User AI Provider Usage & Cost Aggregates
CREATE TABLE IF NOT EXISTS public.ai_usage_stats (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom')),
  model TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  success_count INTEGER NOT NULL DEFAULT 0 CHECK (success_count >= 0),
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  input_tokens BIGINT NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
  output_tokens BIGINT NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  token_reported_requests INTEGER NOT NULL DEFAULT 0 CHECK (token_reported_requests >= 0),
  estimated_cost_usd NUMERIC(12, 6),
  last_success_at TIMESTAMPTZ,
  last_error TEXT,
  last_error_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, provider, model)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_stats_user_recent
  ON public.ai_usage_stats(user_id, updated_at DESC);

DROP TRIGGER IF EXISTS trg_ai_provider_keys_updated_at ON public.ai_provider_keys;
CREATE TRIGGER trg_ai_provider_keys_updated_at BEFORE UPDATE ON public.ai_provider_keys
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_ai_provider_settings_updated_at ON public.ai_provider_settings;
CREATE TRIGGER trg_ai_provider_settings_updated_at BEFORE UPDATE ON public.ai_provider_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_ai_usage_stats_updated_at ON public.ai_usage_stats;
CREATE TRIGGER trg_ai_usage_stats_updated_at BEFORE UPDATE ON public.ai_usage_stats
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.ai_provider_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_provider_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage_stats ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ai provider keys" ON public.ai_provider_keys;
CREATE POLICY "Users manage own ai provider keys" ON public.ai_provider_keys
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own ai provider settings" ON public.ai_provider_settings;
CREATE POLICY "Users manage own ai provider settings" ON public.ai_provider_settings
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users manage own ai usage stats" ON public.ai_usage_stats;
CREATE POLICY "Users manage own ai usage stats" ON public.ai_usage_stats
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- =============================================================================
-- 13. Events (dedicated persistent section with reminders & safe links)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
  location TEXT NOT NULL DEFAULT '' CHECK (char_length(location) <= 240),
  event_date DATE NOT NULL,
  event_time TIME NULL,
  reminder_at TIMESTAMPTZ NULL,
  reminder_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  reminder_preset TEXT NOT NULL DEFAULT 'none'
    CHECK (reminder_preset IN ('none', 'at_time', '5m', '15m', '30m', '1h', '1d', 'custom')),
  reminder_delivered_at TIMESTAMPTZ NULL,
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  links JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(links) = 'array'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_user_date
  ON public.events (user_id, event_date ASC, event_time ASC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_events_user_reminder
  ON public.events (user_id, reminder_enabled, reminder_at)
  WHERE reminder_enabled = TRUE AND reminder_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_events_updated_at ON public.events;
CREATE TRIGGER trg_events_updated_at BEFORE UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own events" ON public.events;
CREATE POLICY "Users manage own events" ON public.events
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

-- =============================================================================
-- 14. AI Action Executions (idempotency guard for approved AI actions)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.ai_action_executions (
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  proposal_id TEXT NOT NULL CHECK (char_length(trim(proposal_id)) BETWEEN 8 AND 120),
  action_count INTEGER NOT NULL DEFAULT 0 CHECK (action_count >= 0),
  outcome JSONB NOT NULL DEFAULT '{}'::jsonb,
  executed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, proposal_id)
);

CREATE INDEX IF NOT EXISTS idx_ai_action_executions_user_time
  ON public.ai_action_executions (user_id, executed_at DESC);

ALTER TABLE public.ai_action_executions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users manage own ai action executions" ON public.ai_action_executions;
CREATE POLICY "Users manage own ai action executions" ON public.ai_action_executions
  FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);


