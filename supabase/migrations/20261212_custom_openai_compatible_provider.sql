-- Kova: support user-configured OpenAI-compatible API providers.
-- Safe to run on an existing project; preserves existing encrypted keys and routing.

ALTER TABLE public.ai_provider_keys
  ADD COLUMN IF NOT EXISTS base_url TEXT,
  ADD COLUMN IF NOT EXISTS default_model TEXT;

ALTER TABLE public.ai_provider_keys
  DROP CONSTRAINT IF EXISTS ai_provider_keys_provider_check;
ALTER TABLE public.ai_provider_keys
  ADD CONSTRAINT ai_provider_keys_provider_check
  CHECK (provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom'));

ALTER TABLE public.ai_provider_settings
  DROP CONSTRAINT IF EXISTS ai_provider_settings_primary_provider_check;
ALTER TABLE public.ai_provider_settings
  ADD CONSTRAINT ai_provider_settings_primary_provider_check
  CHECK (primary_provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom'));

ALTER TABLE public.ai_provider_settings
  DROP CONSTRAINT IF EXISTS ai_provider_settings_voice_provider_check;
ALTER TABLE public.ai_provider_settings
  ADD CONSTRAINT ai_provider_settings_voice_provider_check
  CHECK (voice_provider IN ('gemini', 'openai'));

ALTER TABLE public.ai_usage_stats
  DROP CONSTRAINT IF EXISTS ai_usage_stats_provider_check;
ALTER TABLE public.ai_usage_stats
  ADD CONSTRAINT ai_usage_stats_provider_check
  CHECK (provider IN ('gemini', 'openai', 'openrouter', 'anthropic', 'deepseek', 'custom'));

CREATE INDEX IF NOT EXISTS idx_ai_provider_keys_user_custom
  ON public.ai_provider_keys(user_id, provider, created_at DESC)
  WHERE provider = 'custom';
