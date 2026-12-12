import type { EventLink } from './types.ts';

const MAX_URL_LENGTH = 1000;
const MAX_LABEL_LENGTH = 80;
const MAX_EVENT_LINKS = 10;

export interface SafeUrlValidationResult {
  valid: boolean;
  url: string | null;
  error?: string;
}

/**
 * Validates and normalizes an external link URL for events/items.
 * Strictly allows only http:// and https:// URLs to prevent script/data URL injection.
 */
export function validateSafeHttpUrl(raw: string): SafeUrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, url: null, error: 'URL is required.' };
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return { valid: false, url: null, error: 'URL is too long.' };
  }
  if (/[\s<>"{}|\\^`]/.test(trimmed)) {
    return { valid: false, url: null, error: 'URL cannot contain spaces or invalid characters.' };
  }

  // Explicitly block dangerous schemes before attempting auto-https prefix
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    if (!/^https?:\/\//i.test(trimmed)) {
      return {
        valid: false,
        url: null,
        error: 'Only http:// and https:// links are allowed.',
      };
    }
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        valid: false,
        url: null,
        error: 'Only http:// and https:// links are allowed.',
      };
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return {
        valid: false,
        url: null,
        error: 'Enter a valid website address (for example, https://example.com).',
      };
    }
    return { valid: true, url: parsed.toString() };
  } catch {
    return {
      valid: false,
      url: null,
      error: 'Enter a valid website address (for example, https://example.com).',
    };
  }
}

export function deriveLinkLabel(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '').slice(0, MAX_LABEL_LENGTH) || 'Link';
  } catch {
    return 'Link';
  }
}

/**
 * Sanitizes an untrusted array of event links (e.g. from AI proposals, API bodies, or DB JSONB).
 * Drops invalid or unsafe links and caps total entries.
 */
export function sanitizeEventLinks(raw: unknown): EventLink[] {
  if (!Array.isArray(raw)) return [];
  const out: EventLink[] = [];
  const seenUrls = new Set<string>();

  for (const entry of raw.slice(0, MAX_EVENT_LINKS)) {
    if (typeof entry === 'string') {
      const check = validateSafeHttpUrl(entry);
      if (check.valid && check.url && !seenUrls.has(check.url)) {
        seenUrls.add(check.url);
        out.push({ label: deriveLinkLabel(check.url), url: check.url });
      }
      continue;
    }

    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawUrl = typeof obj.url === 'string' ? obj.url : '';
    const check = validateSafeHttpUrl(rawUrl);
    if (!check.valid || !check.url || seenUrls.has(check.url)) continue;

    seenUrls.add(check.url);
    const rawLabel =
      typeof obj.label === 'string' ? obj.label.replace(/[\r\n]+/g, ' ').trim() : '';
    out.push({
      label: rawLabel.slice(0, MAX_LABEL_LENGTH) || deriveLinkLabel(check.url),
      url: check.url,
    });
  }

  return out;
}

/**
 * Builds a safe Google Maps search/navigation link for an event location.
 */
export function buildMapsNavigationUrl(location: string): string | null {
  const cleaned = location.trim();
  if (!cleaned) return null;
  // If user directly pasted an http(s) maps link, validate and allow it
  if (/^https?:\/\//i.test(cleaned)) {
    const check = validateSafeHttpUrl(cleaned);
    return check.valid ? check.url : null;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(cleaned)}`;
}
