import type { CSSProperties } from 'react';

export type GameIconName =
  | 'unlock'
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
  | 'fog';

interface GameIconProps {
  name: GameIconName;
  size?: number;
  className?: string;
  style?: CSSProperties;
}

/**
 * Crisp stroke-based SVG icons for Dark Folk Horror UI controls and badges.
 * Decorative by default (`aria-hidden="true"`) so adjacent text carries semantics.
 */
export function GameIcon({ name, size = 16, className, style }: GameIconProps) {
  const baseProps = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.85,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const,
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
  }
}
