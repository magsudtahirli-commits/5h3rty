import React from 'react';

interface IconProps {
  className?: string;
}

const baseProps = {
  viewBox: '0 0 28 28',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.35,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

export const TvCrosshairIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M14 4v7M14 17v7M4 14h7M17 14h7" />
  </svg>
);

export const TvTrendlineIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M8.6 19.4L19.4 8.6" />
    <circle cx="7" cy="21" r="2.2" />
    <circle cx="21" cy="7" r="2.2" />
  </svg>
);

export const TvFibIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M5 7h18" />
    <path d="M5 12h11.5M21 12h2" />
    <path d="M5 17h3.5M13 17h10" />
    <path d="M5 22h18" />
    <circle cx="18.7" cy="12" r="2.1" />
    <circle cx="10.7" cy="17" r="2.1" />
  </svg>
);

export const TvPatternIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M7.2 18.6l3.9-9.1M13 9.3l3.6 7.5M18.6 16.5l2.7-7.7" />
    <path d="M8.3 20l11.9-10.2" opacity="0.55" />
    <circle cx="6.2" cy="20.6" r="2" />
    <circle cx="12" cy="7.5" r="2" />
    <circle cx="17.5" cy="18.6" r="2" />
    <circle cx="22" cy="6.8" r="2" />
  </svg>
);

export const TvPredictionIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M5 8h18" />
    <path d="M5 15h10.5M19.5 15H23" />
    <path d="M5 21h18" />
    <path d="M8 8v13" />
    <circle cx="17.5" cy="15" r="2" />
  </svg>
);

export const TvBrushIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M19.7 6.3a2.2 2.2 0 0 1 3.1 3.1L14.2 18l-3.1-3.1 8.6-8.6Z" />
    <path d="M11.1 14.9c-2.5.4-4 2-4.6 4.7-.3 1.2-.8 2-1.5 2.4 2.4.5 5.1-.1 6.7-1.7 1.1-1.1 1.6-2.4 1.5-4.3" />
  </svg>
);

export const TvTextIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M7.5 9V7h13v2" />
    <path d="M14 7v14" />
    <path d="M11 21h6" />
  </svg>
);

export const TvMeasureIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <rect x="3.5" y="10.2" width="21" height="7.6" rx="1" transform="rotate(-45 14 14)" />
    <path d="M10.2 13.6l1.7 1.7M12.9 10.9l1.2 1.2M15.6 8.2l1.7 1.7M7.5 16.3l1.2 1.2" />
  </svg>
);

export const TvZoomInIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <circle cx="12.5" cy="12.5" r="6.5" />
    <path d="M17.3 17.3L22.5 22.5" />
    <path d="M12.5 9.8v5.4M9.8 12.5h5.4" />
  </svg>
);

export const TvMagnetIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M7.5 7v8a6.5 6.5 0 0 0 13 0V7" />
    <path d="M7.5 10.5h3.6M16.9 10.5h3.6" />
    <path d="M11.1 7v8a2.9 2.9 0 0 0 5.8 0V7" />
    <path d="M7.5 7h3.6M16.9 7h3.6" />
  </svg>
);

export const TvStayDrawingIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M16.8 6.2l4 4L9.7 21.3H5.7v-4L16.8 6.2Z" />
    <path d="M14.3 8.7l4 4" />
    <rect x="17.5" y="18.2" width="5.5" height="4.3" rx="0.9" />
    <path d="M18.8 18.2v-1.3a1.45 1.45 0 0 1 2.9 0v1.3" />
  </svg>
);

export const TvLockIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <rect x="6.5" y="12.5" width="15" height="10" rx="1.6" />
    <path d="M9.5 12.5V9.2a4.5 4.5 0 0 1 9 0v3.3" />
    <circle cx="14" cy="17.5" r="1.2" />
  </svg>
);

export const TvUnlockIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <rect x="6.5" y="12.5" width="15" height="10" rx="1.6" />
    <path d="M9.5 12.5V9.2a4.5 4.5 0 0 1 8.5-2" />
    <circle cx="14" cy="17.5" r="1.2" />
  </svg>
);

export const TvEyeIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M3.5 14s3.8-6.5 10.5-6.5S24.5 14 24.5 14s-3.8 6.5-10.5 6.5S3.5 14 3.5 14Z" />
    <circle cx="14" cy="14" r="3.1" />
  </svg>
);

export const TvEyeOffIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M3.5 14s3.8-6.5 10.5-6.5c1.8 0 3.4.5 4.8 1.2M24.5 14s-3.8 6.5-10.5 6.5c-1.8 0-3.4-.5-4.8-1.2" />
    <path d="M5 5l18 18" />
  </svg>
);

export const TvEraserIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M10.5 21.5H22" />
    <path d="M6.4 16.2l9.2-9.2a2 2 0 0 1 2.8 0l3.6 3.6a2 2 0 0 1 0 2.8l-8.1 8.1H9.1l-2.7-2.5a2 2 0 0 1 0-2.8Z" />
    <path d="M11 11.6l5.4 5.4" />
  </svg>
);

export const TvTrashIcon: React.FC<IconProps> = ({ className = 'w-6 h-6' }) => (
  <svg {...baseProps} className={className}>
    <path d="M6.5 8.5h15" />
    <path d="M10.5 8.5V6.6a1.1 1.1 0 0 1 1.1-1.1h4.8a1.1 1.1 0 0 1 1.1 1.1v1.9" />
    <path d="M8.5 8.5l1 12.6a1.4 1.4 0 0 0 1.4 1.4h6.2a1.4 1.4 0 0 0 1.4-1.4l1-12.6" />
    <path d="M12.2 12v7M15.8 12v7" />
  </svg>
);
