-- =============================================================================
-- Kova Migration: Persistent Events Section & AI Action Execution Idempotency
-- Safe, non-destructive, idempotent migration (run in Supabase SQL Editor).
-- =============================================================================

-- 13. Events (dedicated persistent section with timezone-aware reminders & safe links)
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

-- 14. AI Action Executions (idempotency guard against duplicate/replayed approvals)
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
