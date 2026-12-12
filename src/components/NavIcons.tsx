export interface NavIconProps {
  active?: boolean;
  className?: string;
}

export function HomeNavIcon({ active = false, className = '' }: NavIconProps) {
  if (active) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
      >
        <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2h-4v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8H5a2 2 0 0 1-2-2Z" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

export function TasksNavIcon({ active = false, className = '' }: NavIconProps) {
  if (active) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm.4 6.4 2 2 3-3-1.1-1.1-1.9 1.9-.9-.9-1.1 1.1Zm7.45-.75a.85.85 0 0 0 0 1.7h2.8a.85.85 0 0 0 0-1.7h-2.8Zm-7.45 6.25 2 2 3-3-1.1-1.1-1.9 1.9-.9-.9-1.1 1.1Zm7.45-.75a.85.85 0 0 0 0 1.7h2.8a.85.85 0 0 0 0-1.7h-2.8Z"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="m7 9.5 1.3 1.3 2.5-2.6" />
      <path d="M13.5 9.5H17" />
      <path d="m7 15 1.3 1.3 2.5-2.6" />
      <path d="M13.5 15H17" />
    </svg>
  );
}

export function EventsNavIcon({ active = false, className = '' }: NavIconProps) {
  if (active) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M7 2.5a.9.9 0 0 1 .9.9V5h8.2V3.4a.9.9 0 1 1 1.8 0V5H19a2.5 2.5 0 0 1 2.5 2.5v11.5A2.5 2.5 0 0 1 19 21.5H5A2.5 2.5 0 0 1 2.5 19V7.5A2.5 2.5 0 0 1 5 5h1.1V3.4A.9.9 0 0 1 7 2.5ZM5 9.6h14V7.5a.7.7 0 0 0-.7-.7H5.7a.7.7 0 0 0-.7.7v2.1Zm3.2 3.2a1.2 1.2 0 1 0 0 2.4h2.6a1.2 1.2 0 1 0 0-2.4H8.2Z"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3" y="4.5" width="18" height="16.5" rx="2.5" />
      <path d="M8 2.8v3.2" />
      <path d="M16 2.8v3.2" />
      <path d="M3 9.5h18" />
      <path d="M8 14h3" />
    </svg>
  );
}

export function CategoriesNavIcon({ active = false, className = '' }: NavIconProps) {
  if (active) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Zm4-10.4a.9.9 0 0 1 .9.9v4a.9.9 0 0 1-1.8 0v-4a.9.9 0 0 1 .9-.9Zm4 0a.9.9 0 0 1 .9.9v2a.9.9 0 0 1-1.8 0v-2a.9.9 0 0 1 .9-.9Zm4 0a.9.9 0 0 1 .9.9v5.6a.9.9 0 0 1-1.8 0v-5.6a.9.9 0 0 1 .9-.9Z"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z" />
      <path d="M8 10v4" />
      <path d="M12 10v2" />
      <path d="M16 10v6" />
    </svg>
  );
}

export function FavouritesNavIcon({ active = false, className = '' }: NavIconProps) {
  if (active) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth={1}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden="true"
      >
        <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z" />
    </svg>
  );
}

export function InsightsNavIcon({ active = false, className = '' }: NavIconProps) {
  if (active) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        className={className}
        aria-hidden="true"
      >
        <path d="M5 13a2 2 0 0 1 2 2v4a2 2 0 0 1-4 0v-4a2 2 0 0 1 2-2Zm7-5a2 2 0 0 1 2 2v9a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2Zm7-5a2 2 0 0 1 2 2v14a2 2 0 0 1-4 0V5a2 2 0 0 1 2-2Z" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <rect x="3.5" y="13" width="3.5" height="7.5" rx="1.2" />
      <rect x="10.25" y="8.5" width="3.5" height="12" rx="1.2" />
      <rect x="17" y="4" width="3.5" height="16.5" rx="1.2" />
    </svg>
  );
}

export function KovaAiIcon({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      {/* Bold geometric 'A' with crisp inner counter */}
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M5.5 10.6H7.9L11.6 21.6H9.3L8.55 19.2H4.85L4.1 21.6H1.8L5.5 10.6ZM6.7 13.0L5.45 17.2H7.95L6.7 13.0Z"
      />
      {/* Bold geometric 'I' */}
      <rect x="12.9" y="10.6" width="2.35" height="11.0" rx="0.25" />
      {/* Large 4-point sparkle above AI */}
      <path d="M13 1.9C13.55 4.25 14.45 5.15 16.8 5.7C14.45 6.25 13.55 7.15 13 9.5C12.45 7.15 11.55 6.25 9.2 5.7C11.55 5.15 12.45 4.25 13 1.9Z" />
      {/* Small 4-point sparkle at top-right */}
      <path d="M18.6 1.0C18.92 2.25 19.35 2.68 20.6 3.0C19.35 3.32 18.92 3.75 18.6 5.0C18.28 3.75 17.85 3.32 16.6 3.0C17.85 2.68 18.28 2.25 18.6 1.0Z" />
      {/* Medium 4-point sparkle to the right */}
      <path d="M19.6 6.0C20.02 7.68 20.62 8.28 22.3 8.7C20.62 9.12 20.02 9.72 19.6 11.4C19.18 9.72 18.58 9.12 16.9 8.7C18.58 8.28 19.18 7.68 19.6 6.0Z" />
    </svg>
  );
}
