import type { CSSProperties } from 'react';

export type GameIconName =
  | 'unlock'
  | 'lock'
  | 'target'
  | 'wind'
  | 'crown'
  | 'candle'
  | 'moon'
  | 'wolf'
  | 'shield'
  | 'sun'
  | 'scroll'
  | 'volumeOn'
  | 'volumeOff'
  | 'link'
  | 'chart'
  | 'bolt'
  | 'flask'
  | 'skull'
  | 'alert'
  | 'fog'
  | 'play'
  | 'pause'
  | 'clock'
  | 'eye'
  | 'check'
  | 'close'
  | 'edit'
  | 'expand'
  | 'megaphone'
  | 'scale'
  | 'trophy'
  | 'dice'
  | 'swords'
  | 'crystal'
  | 'heart'
  | 'music'
  | 'mask'
  | 'mic'
  | 'micOff'
  | 'github';

interface GameIconProps {
  name: GameIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

/**
 * Crisp stroke-based SVG icons for Dark Folk Horror UI controls and badges.
 * Decorative by default (`aria-hidden="true"`) unless `title` is provided.
 */
export function GameIcon({ name, size = 16, className, style, title }: GameIconProps) {
  const baseProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    ...(title ? { role: 'img' as const, 'aria-label': title } : { 'aria-hidden': true as const }),
    className,
    style: {
      display: 'inline-block',
      verticalAlign: '-0.18em',
      flexShrink: 0,
      ...style,
    },
  };

  switch (name) {
    case 'unlock':
      return (
        <svg {...baseProps}>
          <rect x="3" y="11" width="18" height="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 9.9-1" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...baseProps}>
          <rect x="3" y="11" width="18" height="11" rx="2" />
          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
        </svg>
      );
    case 'target':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      );
    case 'wind':
      return (
        <svg {...baseProps}>
          <path d="M9.6 4.6A2 2 0 1 1 11 8H2M17.7 7.7A2.5 2.5 0 1 1 19 12H2M12.6 19.4A2 2 0 1 0 14 16H2" />
        </svg>
      );
    case 'crown':
      return (
        <svg {...baseProps}>
          <path d="M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18z" />
        </svg>
      );
    case 'candle':
      return (
        <svg {...baseProps}>
          <path d="M12 2c1.2 1.6 2 2.8 2 4a2 2 0 1 1-4 0c0-1.2.8-2.4 2-4z" />
          <rect x="9" y="10" width="6" height="12" rx="1" />
        </svg>
      );
    case 'moon':
      return (
        <svg {...baseProps}>
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      );
    case 'wolf':
      return (
        <svg {...baseProps}>
          <path d="M4 10l2-6 4 3h4l4-3 2 6-3 8-5 3-5-3-3-8z" />
          <path d="M9 12h.01M15 12h.01" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...baseProps}>
          <path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6l7-3z" />
        </svg>
      );
    case 'sun':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      );
    case 'scroll':
      return (
        <svg {...baseProps}>
          <path d="M8 21h10a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12" />
          <path d="M4 17a2 2 0 1 0 4 0v4M9 8h6M9 12h6" />
        </svg>
      );
    case 'volumeOn':
      return (
        <svg {...baseProps}>
          <path d="M11 5L6 9H2v6h4l5 4V5z" />
          <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" />
        </svg>
      );
    case 'volumeOff':
      return (
        <svg {...baseProps}>
          <path d="M11 5L6 9H2v6h4l5 4V5z" />
          <path d="M22 9l-6 6M16 9l6 6" />
        </svg>
      );
    case 'link':
      return (
        <svg {...baseProps}>
          <path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2" />
          <path d="M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2" />
        </svg>
      );
    case 'chart':
      return (
        <svg {...baseProps}>
          <path d="M3 20h18M7 16v-4M12 16V8M17 16V4" />
        </svg>
      );
    case 'bolt':
      return (
        <svg {...baseProps}>
          <path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z" />
        </svg>
      );
    case 'flask':
      return (
        <svg {...baseProps}>
          <path d="M9 3h6M10 3v5l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" />
        </svg>
      );
    case 'skull':
      return (
        <svg {...baseProps}>
          <path d="M12 3a7 7 0 0 0-7 7c0 2.4 1.2 4.5 3 5.7V19h8v-3.3c1.8-1.2 3-3.3 3-5.7a7 7 0 0 0-7-7z" />
          <path d="M9 11h.01M15 11h.01M10 19v-2M14 19v-2" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...baseProps}>
          <path d="M12 3L2 20h20L12 3z" />
          <path d="M12 9v5M12 17h.01" />
        </svg>
      );
    case 'fog':
      return (
        <svg {...baseProps}>
          <path d="M4 10h16M2 14h14M6 18h16" />
        </svg>
      );
    case 'play':
      return (
        <svg {...baseProps}>
          <polygon points="6 4 20 12 6 20 6 4" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...baseProps}>
          <rect x="6" y="4" width="4" height="16" rx="1" />
          <rect x="14" y="4" width="4" height="16" rx="1" />
        </svg>
      );
    case 'clock':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" />
        </svg>
      );
    case 'eye':
      return (
        <svg {...baseProps}>
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      );
    case 'check':
      return (
        <svg {...baseProps}>
          <path d="M5 12l5 5L20 7" />
        </svg>
      );
    case 'close':
      return (
        <svg {...baseProps}>
          <path d="M18 6L6 18M6 6l12 12" />
        </svg>
      );
    case 'edit':
      return (
        <svg {...baseProps}>
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
        </svg>
      );
    case 'expand':
      return (
        <svg {...baseProps}>
          <path d="M8 3H4v4M16 3h4v4M8 21H4v-4M16 21h4v-4" />
        </svg>
      );
    case 'megaphone':
      return (
        <svg {...baseProps}>
          <path d="M3 11v2a1 1 0 0 0 1 1h3l8 4V6l-8 4H4a1 1 0 0 0-1 1z" />
          <path d="M19 9a5 5 0 0 1 0 6" />
        </svg>
      );
    case 'scale':
      return (
        <svg {...baseProps}>
          <path d="M12 3v18M5 7h14M7 7l-3 7h6l-3-7zM17 7l-3 7h6l-3-7zM8 21h8" />
        </svg>
      );
    case 'trophy':
      return (
        <svg {...baseProps}>
          <path d="M6 4h12v5a6 6 0 0 1-12 0V4z" />
          <path d="M6 6H3v2a3 3 0 0 0 3 3M18 6h3v2a3 3 0 0 1-3 3M12 15v6M8 21h8" />
        </svg>
      );
    case 'dice':
      return (
        <svg {...baseProps}>
          <rect x="4" y="4" width="16" height="16" rx="2.5" />
          <path d="M9 9h.01M15 9h.01M12 12h.01M9 15h.01M15 15h.01" />
        </svg>
      );
    case 'swords':
      return (
        <svg {...baseProps}>
          <path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2" />
          <path d="M9.5 17.5L21 6V3h-3L6.5 14.5M11 19l-6-6M8 16l-4 4M5 21l-2-2" />
        </svg>
      );
    case 'crystal':
      return (
        <svg {...baseProps}>
          <circle cx="12" cy="10" r="6" />
          <path d="M7 19h10M9 16l-1 3M15 16l1 3" />
        </svg>
      );
    case 'heart':
      return (
        <svg {...baseProps}>
          <path d="M12 20s-7-4.5-9-8.5A5 5 0 0 1 12 6.5a5 5 0 0 1 9 5c-2 4-9 8.5-9 8.5z" />
        </svg>
      );
    case 'music':
      return (
        <svg {...baseProps}>
          <path d="M9 18V5l10-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="16" cy="16" r="3" />
        </svg>
      );
    case 'mask':
      return (
        <svg {...baseProps}>
          <path d="M4 5c4-1 12-1 16 0v5c0 5-3.5 9-8 10-4.5-1-8-5-8-10V5z" />
          <path d="M8.5 10h2M13.5 10h2M9.5 15a4 4 0 0 0 5 0" />
        </svg>
      );
    case 'mic':
      return (
        <svg {...baseProps}>
          <rect x="9" y="2" width="6" height="11" rx="3" />
          <path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" />
        </svg>
      );
    case 'micOff':
      return (
        <svg {...baseProps}>
          <path d="M9 9v1a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6" />
          <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23M12 19v3M8 22h8M2 2l20 20" />
        </svg>
      );
    case 'github':
      return (
        <svg {...baseProps}>
          <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
          <path d="M9 18c-4.51 2-5-2-7-2" />
        </svg>
      );
  }
}
