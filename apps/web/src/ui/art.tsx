// Hexstead's own illustration set: simple geometric glyphs, drawn for this game.
import type { CSSProperties, ReactNode } from 'react';
import type { DevCard, PlayerColor, Resource } from '../game/types';
import { RESOURCE_LABEL, DEV_LABEL } from '../game/labels';

/** Glyph paths in a 24×24 box. `cut` is the colour used for carved detail lines. */
export function ResourceGlyph({ resource, color = 'currentColor', cut = 'transparent', glint = true }: { resource: Resource; color?: string; cut?: string; glint?: boolean }) {
  switch (resource) {
    case 'brick':
      return (
        <g fill={color}>
          <rect x="2.5" y="13" width="9" height="6" rx="1.2" />
          <rect x="12.5" y="13" width="9" height="6" rx="1.2" />
          <rect x="7.5" y="6" width="9" height="6" rx="1.2" />
          <path d="M4.5 15.2h5M14.5 15.2h5M9.5 8.2h5" stroke={cut} strokeWidth="1" strokeLinecap="round" opacity=".55" />
        </g>
      );
    case 'lumber':
      return (
        <g fill={color}>
          <path d="M12 2.5 17.6 10h-3l4.4 6.2H13.2V21h-2.4v-4.8H5l4.4-6.2h-3Z" />
        </g>
      );
    case 'wool':
      return (
        <g>
          <path
            fill={color}
            d="M7.2 17.5c-2.3 0-4-1.6-4-3.6 0-1.6 1-2.9 2.5-3.4C6 8.6 7.6 7.2 9.6 7.2c.9 0 1.7.3 2.3.7.7-1 1.9-1.6 3.2-1.6 2.2 0 4 1.7 4.1 3.9 1.3.6 2.1 1.8 2.1 3.2 0 2.2-1.8 4-4.1 4Z"
          />
          <rect x="7.6" y="17" width="1.9" height="3.6" rx=".9" fill={color} />
          <rect x="14.6" y="17" width="1.9" height="3.6" rx=".9" fill={color} />
          <circle cx="18.6" cy="10.8" r="1" fill={cut} />
        </g>
      );
    case 'grain':
      // a tied sheaf: three wheat ears fanned over a flared bundle of stems
      return (
        <g>
          {[-34, 34, 0].map((a) => (
            <g key={a} transform={`translate(12 13.9) rotate(${a}) scale(${a ? 0.9 : 1})`}>
              <path d="M0 .5v-5" stroke={color} strokeWidth="1.7" strokeLinecap="round" />
              <WheatEar color={color} cut={cut} front={a === 0} />
            </g>
          ))}
          <path fill={color} d="M10.1 15.3h3.8l2.9 5.6c.3.6-.1 1.1-.7 1.1H7.9c-.6 0-1-.5-.7-1.1Z" />
          <path d="M11.1 16.6 9.9 20.7M12 16.6v4.1M12.9 16.6l1.2 4.1" stroke={cut} strokeWidth=".75" strokeLinecap="round" opacity=".55" />
          <rect x="9.2" y="13.1" width="5.6" height="2.5" rx="1.2" fill={color} stroke={cut} strokeWidth=".85" />
        </g>
      );
    case 'ore':
      // a heap of faceted ore chunks, glinting
      return (
        <g strokeLinejoin="round">
          <path fill={color} d="M2.8 17 4.2 10.4 8.9 7.6 12.6 10.6 11.8 17.6Z" />
          <path fill={cut} opacity=".4" d="M8.9 7.6 12.6 10.6 11.8 17.6 8.4 12.6Z" />
          <path fill={color} d="M12.4 13.6 13.1 6.4 17.2 3.6 21.2 6.9 21.1 14.2Z" />
          <path fill={cut} opacity=".4" d="M17.2 3.6 21.2 6.9 21.1 14.2 17.5 9.6Z" />
          <path fill={color} stroke={cut} strokeWidth="1" d="M5.2 20.8 6.2 14.6 11.9 11.2 18.1 13 19.6 19 13.8 21.8Z" />
          <path fill={cut} opacity=".2" d="M6.2 14.6 11.4 16.4 13.8 21.8 5.2 20.8Z" />
          <path fill={cut} opacity=".45" d="M18.1 13 19.6 19 13.8 21.8 11.4 16.4Z" />
          <path fill={color} d="M15.7 15.4l1.2-1.2 1.2 1.2-1.2 1.2ZM14.7 18.9l.8-.8.8.8-.8.8Z" />
          {glint && <path fill={color} d="M4.6 1.9 5.4 4.1 7.6 4.9 5.4 5.7 4.6 7.9 3.8 5.7 1.6 4.9 3.8 4.1Z" />}
        </g>
      );
  }
}

/** One ear of wheat, pointing up from (0,0): paired kernels, a tip and a spine. */
function WheatEar({ color, cut, front }: { color: string; cut: string; front?: boolean }) {
  const k = 'M0-2C1.45-1.1 1.45 1.1 0 2-1.45 1.1-1.45-1.1 0-2Z';
  return (
    // the front ear gets a hairline so it separates from the two behind it
    <g fill={color} stroke={front ? cut : 'none'} strokeWidth=".55" paintOrder="stroke">
      {[-5.1, -7.4, -9.7].map((y) => (
        <g key={y}>
          <path d={k} transform={`translate(-1.3 ${y}) rotate(-24)`} />
          <path d={k} transform={`translate(1.3 ${y}) rotate(24)`} />
        </g>
      ))}
      <path d={k} transform="translate(0 -11.6) scale(.95 1)" />
      <path d="M0-4.6v-6.2" stroke={cut} strokeWidth=".7" strokeLinecap="round" opacity=".5" />
    </g>
  );
}

const RES_BG: Record<Resource, string> = {
  brick: 'var(--t-brick)',
  lumber: 'var(--t-lumber)',
  wool: 'var(--t-wool)',
  grain: 'var(--t-grain)',
  ore: 'var(--t-ore)',
};
const RES_INK: Record<Resource, string> = {
  brick: 'var(--t-brick-ink)',
  lumber: 'var(--t-lumber-ink)',
  wool: 'var(--t-wool-ink)',
  grain: 'var(--t-grain-ink)',
  ore: 'var(--t-ore-ink)',
};
export const resBg = (r: Resource) => RES_BG[r];
export const resInk = (r: Resource) => RES_INK[r];

/** Small square token: terrain colour + cream glyph. Inline in text, chips, log. */
export function ResIcon({ resource, size = 18, title }: { resource: Resource; size?: number; title?: string | false }) {
  const label = title === false ? undefined : (title ?? RESOURCE_LABEL[resource]);
  return (
    <svg
      className="res-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ display: 'inline-block', verticalAlign: '-0.2em', flex: 'none' }}
    >
      <rect width="24" height="24" rx="6.5" fill={RES_BG[resource]} />
      <g transform="translate(3.6 3.6) scale(.7)">
        <ResourceGlyph resource={resource} color="#fffaf0" cut={RES_INK[resource]} />
      </g>
    </svg>
  );
}

/** A resource card face (used in the hand, flights, dialogs). */
export function ResCardArt({ resource, className, style }: { resource: Resource; className?: string; style?: CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 60 84" aria-hidden="true">
      <rect x="0.5" y="0.5" width="59" height="83" rx="9" fill={RES_BG[resource]} />
      <rect x="4" y="4" width="52" height="76" rx="6.5" fill="none" stroke="#fffaf0" strokeOpacity=".45" strokeWidth="1.2" />
      <circle cx="30" cy="38" r="17" fill={RES_INK[resource]} opacity=".55" />
      <g transform="translate(16 24) scale(1.17)">
        <ResourceGlyph resource={resource} color="#fffaf0" cut={RES_INK[resource]} />
      </g>
      <path d="M8 70h44" stroke="#fffaf0" strokeOpacity=".35" strokeWidth="1.2" strokeDasharray="2 3" />
    </svg>
  );
}

/** The card back: shared by resource flights (hidden) and the dev deck. */
export function CardBack({ kind = 'res', className, style }: { kind?: 'res' | 'dev'; className?: string; style?: CSSProperties }) {
  const bg = kind === 'dev' ? '#2c2440' : '#24414b';
  const line = kind === 'dev' ? '#c7a3ff' : '#a9e0dc';
  return (
    <svg className={className} style={style} viewBox="0 0 60 84" aria-hidden="true">
      <rect x="0.5" y="0.5" width="59" height="83" rx="9" fill={bg} />
      <rect x="4" y="4" width="52" height="76" rx="6.5" fill="none" stroke={line} strokeOpacity=".4" />
      <g transform="translate(30 42)" fill="none" stroke={line} strokeOpacity=".7" strokeWidth="1.5">
        <path d="M0-14 12.1-7v14L0 14-12.1 7v-14Z" />
        <path d="M0-7 6-3.5v7L0 7-6 3.5v-7Z" fill={line} fillOpacity=".25" />
      </g>
    </svg>
  );
}

const DEV_TONES: Record<DevCard, { bg: string; ink: string }> = {
  knight: { bg: '#5b3f8f', ink: '#e6d7ff' },
  victoryPoint: { bg: '#b07a1c', ink: '#fff1cc' },
  roadBuilding: { bg: '#2f6a5e', ink: '#d5f5ea' },
  yearOfPlenty: { bg: '#8b5a1f', ink: '#ffe9c4' },
  monopoly: { bg: '#8a3448', ink: '#ffdbe2' },
};
export const devTone = (c: DevCard) => DEV_TONES[c];

export function DevGlyph({ card, color }: { card: DevCard; color: string }) {
  switch (card) {
    case 'knight': // a ranger's lantern-topped staff + shield
      return (
        <g fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M12 3.5 19 6v5.4c0 4.4-3 7.6-7 9.1-4-1.5-7-4.7-7-9.1V6Z" />
          <path d="M12 8v8M8.6 11.5h6.8" />
        </g>
      );
    case 'victoryPoint': // a little lighthouse landmark
      return (
        <g fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M9.5 21 10.6 9h2.8l1.1 12M8 21h8M9.8 9h4.4l-.6-3h-3.2Z" />
          <path d="M12 3v3M5 5.5l2 1.2M19 5.5l-2 1.2" />
        </g>
      );
    case 'roadBuilding': // a trail with a flag
      return (
        <g fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M5 20c3-2 2-5 6-6.5s5-3.5 4-6" strokeDasharray="2.4 2.6" />
          <path d="M15 3v8M15 3.5h5l-1.5 2 1.5 2h-5" />
        </g>
      );
    case 'yearOfPlenty': // a basket with two sprouts
      return (
        <g fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M4 12h16l-2 8H6Z" />
          <path d="M9 12c0-3-2-5-4-5 0 2 1.5 5 4 5M15 12c0-3 2-5 4-5 0 2-1.5 5-4 5M12 12V5" />
        </g>
      );
    case 'monopoly': // a market stall awning
      return (
        <g fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">
          <path d="M4 9 6 4h12l2 5M4 9c0 1.4 1.1 2.5 2.7 2.5S9.3 10.4 9.3 9c0 1.4 1.2 2.5 2.7 2.5s2.7-1.1 2.7-2.5c0 1.4 1.1 2.5 2.6 2.5S20 10.4 20 9M5.5 11.5V20h13v-8.5" />
          <path d="M10 20v-5h4v5" />
        </g>
      );
  }
}

export function DevCardArt({ card, className, style, showTitle = true }: { card: DevCard; className?: string; style?: CSSProperties; showTitle?: boolean }) {
  const t = DEV_TONES[card];
  return (
    <svg className={className} style={style} viewBox="0 0 60 84" aria-hidden="true">
      <rect x="0.5" y="0.5" width="59" height="83" rx="9" fill={t.bg} />
      <rect x="4" y="4" width="52" height="76" rx="6.5" fill="none" stroke={t.ink} strokeOpacity=".45" />
      <g transform={`translate(15 ${showTitle ? 16 : 27}) scale(1.25)`}>
        <DevGlyph card={card} color={t.ink} />
      </g>
      {showTitle && (
        <text x="30" y="66" textAnchor="middle" fill={t.ink} fontFamily="var(--font-ui)" fontWeight="800" fontSize="7.2" letterSpacing=".02em">
          {DEV_LABEL[card].length > 11 ? DEV_LABEL[card].split(' ').slice(-1)[0] : DEV_LABEL[card]}
        </text>
      )}
    </svg>
  );
}

/** Player piece glyphs for the UI (not the board). */
export function SettlementGlyph({ color, ink, size = 20 }: { color: string; ink: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 20V11l7-6.5 7 6.5v9Z" fill={color} stroke={ink} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M3.5 11.8 12 4l8.5 7.8" fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
export function CityGlyph({ color, ink, size = 20 }: { color: string; ink: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 21V10.5L7.5 5l5 5.5V13h9v8Z" fill={color} stroke={ink} strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M7.5 21v-4" stroke={ink} strokeWidth="1.6" />
    </svg>
  );
}
export function RoadGlyph({ color, ink, size = 20 }: { color: string; ink: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="3" y="9" width="18" height="6" rx="2" transform="rotate(-30 12 12)" fill={color} stroke={ink} strokeWidth="1.6" />
    </svg>
  );
}

export function Logo({ size = 40, withWord = false, className }: { size?: number; withWord?: boolean; className?: string }) {
  return (
    <span className={`logo ${className ?? ''}`} style={{ display: 'inline-flex', alignItems: 'center', gap: size * 0.28 }}>
      <LogoMark size={size} />
      {withWord && (
        <span className="display logo__word" style={{ fontSize: size * 0.72, fontWeight: 680, lineHeight: 1 }}>
          Hexstead
        </span>
      )}
    </span>
  );
}

export function LogoMark({ size = 40 }: { size?: number }): ReactNode {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="Hexstead">
      <path d="M32 3.5 56.7 17.8v28.4L32 60.5 7.3 46.2V17.8Z" fill="#eea53c" />
      <path d="M32 3.5 56.7 17.8v28.4L32 60.5Z" fill="#d98d24" />
      <path d="M32 11 50.2 21.5v21L32 53 13.8 42.5v-21Z" fill="#1f3640" />
      <path d="M13.8 36.5c6-2.6 10.5-1.3 15 .8s9.6 3.4 21.4-.8v6L32 53 13.8 42.5Z" fill="#3f7b56" />
      <path d="M23 38V29.5l9-8 9 8V38" fill="#f6eddb" />
      <path d="M20.5 30.5 32 20.2l11.5 10.3" fill="none" stroke="#eea53c" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="29.6" y="31.5" width="4.8" height="6.5" rx="1" fill="#1f3640" />
    </svg>
  );
}

export function ResLabel({ resource }: { resource: Resource }) {
  return (
    <span className="res-label">
      <ResIcon resource={resource} size={16} title={false} />
      {RESOURCE_LABEL[resource]}
    </span>
  );
}

export type { PlayerColor };
