import { memo } from 'react';
import type { PlayerColor } from '../game/types';

const OUTLINE = 'var(--piece-outline)';

export const RoadPiece = memo(function RoadPiece({ color, ghost }: { color: PlayerColor; ghost?: boolean }) {
  return (
    <g className={ghost ? 'piece-ghost' : undefined}>
      <rect x="-0.33" y="-0.065" width="0.66" height="0.17" rx="0.06" fill="rgba(0,0,0,.25)" />
      <rect x="-0.33" y="-0.09" width="0.66" height="0.17" rx="0.06" fill={`var(--pc-${color})`} stroke={OUTLINE} strokeWidth="0.032" />
      <rect x="-0.29" y="-0.068" width="0.58" height="0.04" rx="0.02" fill="#fff" opacity=".28" />
    </g>
  );
});

export const SettlementPiece = memo(function SettlementPiece({ color, ghost }: { color: PlayerColor; ghost?: boolean }) {
  return (
    <g className={ghost ? 'piece-ghost' : undefined}>
      <ellipse cy="0.17" rx="0.21" ry="0.06" fill="rgba(0,0,0,.28)" />
      <path d="M-0.17 0.16V-0.02L0 -0.19 0.17 -0.02V0.16Z" fill={`var(--pc-${color})`} stroke={OUTLINE} strokeWidth="0.034" strokeLinejoin="round" />
      <path d="M0.0 -0.19 0.17 -0.02V0.16H0.06V0Z" fill="#000" opacity=".14" />
      <path d="M-0.215 0.0 0 -0.215 0.215 0.0" fill="none" stroke={`var(--pc-${color}-ink)`} strokeWidth="0.06" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="-0.045" y="0.05" width="0.09" height="0.11" rx="0.015" fill={OUTLINE} opacity=".7" />
    </g>
  );
});

export const CityPiece = memo(function CityPiece({ color, ghost }: { color: PlayerColor; ghost?: boolean }) {
  return (
    <g className={ghost ? 'piece-ghost' : undefined}>
      <ellipse cy="0.2" rx="0.31" ry="0.07" fill="rgba(0,0,0,.28)" />
      <path
        d="M-0.28 0.19V-0.06L-0.14 -0.23 0 -0.06V-0.02H0.28V0.19Z"
        fill={`var(--pc-${color})`}
        stroke={OUTLINE}
        strokeWidth="0.034"
        strokeLinejoin="round"
      />
      <path d="M0 -0.02H0.28V0.19H0Z" fill="#000" opacity=".13" />
      <path d="M-0.32 -0.03 -0.14 -0.255 0.04 -0.03" fill="none" stroke={`var(--pc-${color}-ink)`} strokeWidth="0.06" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="-0.19" y="0.06" width="0.09" height="0.13" rx="0.015" fill={OUTLINE} opacity=".7" />
      <rect x="0.07" y="0.04" width="0.06" height="0.06" rx="0.01" fill="#fff6d8" opacity=".85" />
      <rect x="0.17" y="0.04" width="0.06" height="0.06" rx="0.01" fill="#fff6d8" opacity=".85" />
    </g>
  );
});

/** The bandit: a hooded wanderer with a lantern glint. */
export const BanditFigure = memo(function BanditFigure() {
  return (
    <g className="bandit-figure">
      <ellipse cy="0.3" rx="0.22" ry="0.065" fill="rgba(0,0,0,.35)" />
      <path d="M-0.2 0.3C-0.2 0.05-0.14-0.08 0-0.08S0.2 0.05 0.2 0.3Z" fill="#2a2631" stroke="#110f15" strokeWidth="0.025" />
      <path d="M0-0.08C0.1-0.08 0.18 0.03 0.19 0.3H0.07C0.07 0.1 0.04-0.02 0-0.08Z" fill="#3f3a49" />
      <circle cy="-0.16" r="0.14" fill="#2a2631" stroke="#110f15" strokeWidth="0.025" />
      <path d="M-0.14-0.15C-0.13-0.29 0.08-0.33 0.13-0.2" fill="none" stroke="#4a4456" strokeWidth="0.03" strokeLinecap="round" />
      <ellipse cx="-0.045" cy="-0.15" rx="0.022" ry="0.016" fill="#ffcc66" />
      <ellipse cx="0.045" cy="-0.15" rx="0.022" ry="0.016" fill="#ffcc66" />
      <circle cx="0.2" cy="0.12" r="0.05" fill="#ffcc66" stroke="#110f15" strokeWidth="0.018" />
    </g>
  );
});
