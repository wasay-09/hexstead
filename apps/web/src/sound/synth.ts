// Every Hexstead sound, synthesised with the Web Audio API: no files, no licences.
// Each recipe draws into any BaseAudioContext, so the same code plays live and
// renders offline (for the /design preview and for tests).
//
// The palette aims for wood, cards and soft mallets: filtered-noise transients,
// sine bodies with fast pitch drops, and marimba-like partials. Nothing square.
import type { Resource } from '../game/types';

export type SoundId =
  | 'dice'
  | 'gain'
  | 'build-road'
  | 'build-settlement'
  | 'build-city'
  | 'place'
  | 'dev-buy'
  | 'dev-play'
  | 'bandit'
  | 'steal'
  | 'your-turn'
  | 'game-start'
  | 'trade-offer'
  | 'trade-done'
  | 'discard'
  | 'tick'
  | 'chat'
  | 'award'
  | 'win'
  | 'lose'
  | 'click';

export interface SoundOpts {
  /** For `gain`: which resource (sets the pitch). */
  resource?: Resource;
  /** For `tick`: the final second sounds higher. */
  urgent?: boolean;
}

/** Pentatonic, so any mix of payouts sounds consonant. */
export const RESOURCE_PITCH: Record<Resource, number> = {
  lumber: 392.0, // G4
  brick: 440.0, // A4
  wool: 523.25, // C5
  grain: 587.33, // D5
  ore: 659.25, // E5
};

type Ctx = BaseAudioContext;
const noiseBuffers = new WeakMap<Ctx, AudioBuffer>();
function noiseBuffer(c: Ctx): AudioBuffer {
  let b = noiseBuffers.get(c);
  if (!b) {
    b = c.createBuffer(1, Math.floor(c.sampleRate * 1.5), c.sampleRate);
    const d = b.getChannelData(0);
    // a fixed LCG keeps offline renders reproducible
    let s = 0x2f6b1d;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      d[i] = (s / 0xffffffff) * 2 - 1;
    }
    noiseBuffers.set(c, b);
  }
  return b;
}

const SILENT = 0.0001;

/** Attack/decay envelope on a GainNode. Returns when it is silent. */
function envelope(g: GainNode, t: number, peak: number, attack: number, decay: number): number {
  g.gain.setValueAtTime(SILENT, t);
  g.gain.linearRampToValueAtTime(Math.max(peak, SILENT * 2), t + attack);
  g.gain.exponentialRampToValueAtTime(SILENT, t + attack + decay);
  return t + attack + decay;
}

interface ToneSpec {
  freq: number;
  /** Glide to this frequency over `glide` seconds (pitch drops make things feel physical). */
  freqEnd?: number;
  glide?: number;
  type?: OscillatorType;
  gain: number;
  attack?: number;
  decay: number;
  detune?: number;
}
function tone(c: Ctx, out: AudioNode, t: number, s: ToneSpec): number {
  const o = c.createOscillator();
  o.type = s.type ?? 'sine';
  o.frequency.setValueAtTime(s.freq, t);
  if (s.freqEnd) o.frequency.exponentialRampToValueAtTime(s.freqEnd, t + (s.glide ?? s.decay));
  if (s.detune) o.detune.value = s.detune;
  const g = c.createGain();
  const end = envelope(g, t, s.gain, s.attack ?? 0.003, s.decay);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(end + 0.02);
  return end;
}

interface NoiseSpec {
  gain: number;
  attack?: number;
  decay: number;
  type: BiquadFilterType;
  freq: number;
  freqEnd?: number;
  q?: number;
  /** Seconds into the noise buffer, so repeated bursts aren't identical. */
  offset?: number;
}
function noise(c: Ctx, out: AudioNode, t: number, s: NoiseSpec): number {
  const src = c.createBufferSource();
  src.buffer = noiseBuffer(c);
  const f = c.createBiquadFilter();
  f.type = s.type;
  f.frequency.setValueAtTime(s.freq, t);
  const attack = s.attack ?? 0.002;
  if (s.freqEnd) f.frequency.exponentialRampToValueAtTime(s.freqEnd, t + attack + s.decay);
  f.Q.value = s.q ?? 0.8;
  const g = c.createGain();
  const end = envelope(g, t, s.gain, attack, s.decay);
  src.connect(f).connect(g).connect(out);
  src.start(t, (s.offset ?? Math.random()) % 1.2);
  src.stop(end + 0.02);
  return end;
}

// ── instruments ──

/** A small hardwood knock (dice, ticks, clicks). */
function wood(c: Ctx, out: AudioNode, t: number, f: number, g: number, decay = 0.07): number {
  tone(c, out, t, { freq: f, freqEnd: f * 0.9, gain: g, decay, attack: 0.0015 });
  tone(c, out, t, { freq: f * 2.71, gain: g * 0.28, decay: decay * 0.35, attack: 0.001 });
  noise(c, out, t, { type: 'bandpass', freq: f * 2.4, q: 1.4, gain: g * 0.7, decay: 0.016 });
  return t + decay;
}

/** A heavier wooden piece set down on the board. `weight` 0..1. */
function thock(c: Ctx, out: AudioNode, t: number, weight: number, g = 1): number {
  const body = 210 - weight * 90; // heavier → lower
  tone(c, out, t, { freq: body, freqEnd: body * 0.55, glide: 0.12, gain: 0.75 * g, decay: 0.12 + weight * 0.16, attack: 0.002 });
  tone(c, out, t, { freq: body * 2.3, freqEnd: body * 2.0, glide: 0.05, gain: 0.25 * g, decay: 0.06 + weight * 0.04 });
  noise(c, out, t, { type: 'lowpass', freq: 1400 - weight * 500, q: 0.7, gain: 0.55 * g, decay: 0.03 + weight * 0.03 });
  return wood(c, out, t + 0.002, 620 - weight * 180, 0.22 * g, 0.05);
}

/** Soft-mallet marimba note. */
function mallet(c: Ctx, out: AudioNode, t: number, f: number, g: number, decay = 0.55): number {
  const end = tone(c, out, t, { freq: f, gain: g, decay, attack: 0.004 });
  tone(c, out, t, { freq: f * 3.93, gain: g * 0.22, decay: decay * 0.16, attack: 0.002 });
  tone(c, out, t, { freq: f * 9.6, gain: g * 0.05, decay: 0.025, attack: 0.001 });
  noise(c, out, t, { type: 'lowpass', freq: 1800, gain: g * 0.18, decay: 0.012 });
  return end;
}

/** A small bell / chime: sine plus a couple of inharmonic partials. */
function bell(c: Ctx, out: AudioNode, t: number, f: number, g: number, decay = 1.1): number {
  const end = tone(c, out, t, { freq: f, gain: g, decay, attack: 0.004 });
  tone(c, out, t, { freq: f * 2.0, gain: g * 0.28, decay: decay * 0.55, attack: 0.003, detune: 3 });
  tone(c, out, t, { freq: f * 3.01, gain: g * 0.1, decay: decay * 0.3, attack: 0.002 });
  return end;
}

/** A card leaving a stack: a quick papery snap. */
function flick(c: Ctx, out: AudioNode, t: number, g: number): number {
  noise(c, out, t, { type: 'highpass', freq: 2600, q: 0.6, gain: 0.5 * g, decay: 0.03 });
  return noise(c, out, t + 0.008, { type: 'bandpass', freq: 1500, freqEnd: 4200, q: 1.2, gain: 0.28 * g, attack: 0.02, decay: 0.09 });
}

/** Air moving: a filtered-noise sweep. */
function swish(c: Ctx, out: AudioNode, t: number, from: number, to: number, dur: number, g: number): number {
  return noise(c, out, t, { type: 'bandpass', freq: from, freqEnd: to, q: 1.6, gain: g, attack: dur * 0.45, decay: dur * 0.55 });
}

/** A little metal coin tink. */
function tink(c: Ctx, out: AudioNode, t: number, f: number, g: number): number {
  tone(c, out, t, { freq: f, gain: g, decay: 0.16, attack: 0.001 });
  tone(c, out, t, { freq: f * 2.76, gain: g * 0.4, decay: 0.07, attack: 0.001 });
  return noise(c, out, t, { type: 'highpass', freq: 5000, gain: g * 0.3, decay: 0.01 });
}

/** A soft sustained chord pad (warm triangles through a lowpass). */
function pad(c: Ctx, out: AudioNode, t: number, freqs: number[], g: number, attack: number, decay: number): number {
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1400;
  lp.connect(out);
  let end = t;
  freqs.forEach((f, i) => {
    end = Math.max(end, tone(c, lp, t, { freq: f, type: 'triangle', gain: g, attack, decay, detune: i % 2 ? 4 : -4 }));
  });
  return end;
}

// note helpers
const N = { C4: 261.63, D4: 293.66, E4: 329.63, F4: 349.23, G4: 392.0, A4: 440.0, B4: 493.88, C5: 523.25, D5: 587.33, E5: 659.25, F5: 698.46, G5: 783.99, A5: 880.0, C6: 1046.5, D6: 1174.66, E6: 1318.51, G6: 1567.98 };

/** Draw sound `id` into `out` starting at context time `t`. Returns the end time. */
export function render(c: Ctx, out: AudioNode, t: number, id: SoundId, opts: SoundOpts = {}): number {
  const r = (a: number, b: number) => a + Math.random() * (b - a);
  switch (id) {
    case 'dice': {
      // shaken in the hand, then two dice hit the table, bounce, and settle.
      // Matches the tray: each die lands at ~45% and ~84% of 820 ms (second die +70 ms).
      wood(c, out, t, r(1900, 2200), 0.12, 0.03);
      wood(c, out, t + 0.05, r(1700, 2000), 0.1, 0.03);
      let end = t;
      for (const [d, f] of [
        [0, r(1050, 1250)],
        [0.07, r(1300, 1500)],
      ] as const) {
        end = Math.max(end, wood(c, out, t + d + 0.37, f, 0.55, 0.08));
        wood(c, out, t + d + 0.55, f * 1.04, 0.3, 0.06);
        wood(c, out, t + d + 0.69, f * 0.98, 0.18, 0.05);
        end = Math.max(end, wood(c, out, t + d + 0.76, f * 1.02, 0.08, 0.04));
      }
      // the settle: a low soft rub as both come to rest
      noise(c, out, t + 0.8, { type: 'lowpass', freq: 700, gain: 0.12, attack: 0.02, decay: 0.12 });
      return Math.max(end, tone(c, out, t + 0.82, { freq: 140, freqEnd: 100, gain: 0.18, decay: 0.12 }));
    }
    case 'gain':
      return mallet(c, out, t, RESOURCE_PITCH[opts.resource ?? 'grain'], 0.42, 0.6);
    case 'build-road':
      return thock(c, out, t, 0.05, 0.75);
    case 'build-settlement':
      return thock(c, out, t, 0.45, 0.95);
    case 'build-city':
      thock(c, out, t, 1, 0.85);
      // the upper storey settles a beat later
      return thock(c, out, t + 0.09, 0.6, 0.55);
    case 'place':
      thock(c, out, t, 0.45, 0.85);
      return mallet(c, out, t + 0.06, N.G5, 0.18, 0.7);
    case 'dev-buy':
      flick(c, out, t, 1);
      return flick(c, out, t + 0.11, 0.45);
    case 'dev-play': {
      swish(c, out, t, 600, 2400, 0.2, 0.18);
      let end = t;
      [N.E5, N.G5, N.C6, N.E6, N.G6].forEach((f, i) => {
        end = Math.max(end, bell(c, out, t + 0.06 + i * 0.055, f, 0.11 - i * 0.012, 1.1));
      });
      noise(c, out, t + 0.05, { type: 'highpass', freq: 7000, gain: 0.05, attack: 0.18, decay: 0.6 });
      return end;
    }
    case 'bandit':
      tone(c, out, t, { freq: 82, freqEnd: 44, glide: 0.3, gain: 0.8, decay: 0.45, attack: 0.003 });
      noise(c, out, t, { type: 'lowpass', freq: 380, gain: 0.6, decay: 0.12 });
      wood(c, out, t + 0.004, 300, 0.2, 0.06);
      // a dark, quiet afterglow
      return pad(c, out, t + 0.02, [110, 130.81], 0.06, 0.04, 0.9);
    case 'steal':
      swish(c, out, t, 900, 3600, 0.24, 0.5);
      return flick(c, out, t + 0.2, 0.5);
    case 'your-turn':
      bell(c, out, t, N.E5, 0.26, 1.2);
      return bell(c, out, t + 0.17, N.A5, 0.24, 1.4);
    case 'game-start': {
      const notes = [N.G4, N.C5, N.E5, N.G5];
      notes.forEach((f, i) => mallet(c, out, t + i * 0.12, f, 0.3, i === notes.length - 1 ? 1.0 : 0.45));
      return pad(c, out, t + 0.36, [N.C4, N.E4, N.G4], 0.07, 0.05, 1.3);
    }
    case 'trade-offer':
      bell(c, out, t, N.C6, 0.16, 0.7);
      return bell(c, out, t + 0.07, N.G5, 0.08, 0.6);
    case 'trade-done':
      swish(c, out, t, 1200, 3000, 0.16, 0.2);
      flick(c, out, t + 0.05, 0.35);
      tink(c, out, t + 0.12, r(2600, 2900), 0.12);
      tink(c, out, t + 0.19, r(3200, 3500), 0.1);
      flick(c, out, t + 0.22, 0.25);
      return tink(c, out, t + 0.27, r(2900, 3100), 0.09) + 0.15;
    case 'discard':
      swish(c, out, t, 3200, 900, 0.2, 0.4);
      flick(c, out, t + 0.04, 0.45);
      return flick(c, out, t + 0.13, 0.3);
    case 'tick':
      return wood(c, out, t, opts.urgent ? 1900 : 1450, opts.urgent ? 0.45 : 0.3, 0.05);
    case 'chat':
      wood(c, out, t, 2300, 0.1, 0.03);
      return bell(c, out, t + 0.01, N.G6, 0.035, 0.25);
    case 'award':
      bell(c, out, t, N.G5, 0.18, 0.9);
      bell(c, out, t + 0.12, N.D6, 0.16, 1.1);
      return noise(c, out, t + 0.1, { type: 'highpass', freq: 6500, gain: 0.04, attack: 0.1, decay: 0.5 });
    case 'win': {
      const seq: [number, number][] = [
        [0, N.C5],
        [0.11, N.E5],
        [0.22, N.G5],
        [0.36, N.C6],
      ];
      seq.forEach(([d, f], i) => mallet(c, out, t + d, f, 0.32, i === 3 ? 1.2 : 0.5));
      bell(c, out, t + 0.36, N.C6, 0.12, 1.6);
      bell(c, out, t + 0.62, N.E6, 0.08, 1.3);
      bell(c, out, t + 0.74, N.G6, 0.07, 1.3);
      return pad(c, out, t + 0.34, [N.C4, N.E4, N.G4, N.C5], 0.075, 0.06, 1.9);
    }
    case 'lose':
      // a plagal, unhurried resolve: F → C, quiet
      mallet(c, out, t, N.A4, 0.24, 0.7);
      mallet(c, out, t + 0.22, N.F4, 0.22, 0.8);
      pad(c, out, t, [N.F4, N.A4], 0.04, 0.08, 0.7);
      mallet(c, out, t + 0.5, N.E4, 0.2, 1.1);
      mallet(c, out, t + 0.5, N.C5, 0.14, 1.1);
      return pad(c, out, t + 0.48, [N.C4, N.E4, N.G4], 0.06, 0.1, 1.5);
    case 'click':
      return wood(c, out, t, 1800, 0.1, 0.025);
  }
}

/** For the gallery and tests: every sound with a description of when it plays. */
export const SOUND_CATALOG: { id: SoundId; label: string; when: string; opts?: SoundOpts }[] = [
  { id: 'dice', label: 'Dice', when: 'Any roll, timed to the tumbling dice' },
  { id: 'gain', label: 'Card in (timber)', when: 'Each resource card that lands in your hand', opts: { resource: 'lumber' } },
  { id: 'gain', label: 'Card in (brick)', when: 'Pitch follows the resource', opts: { resource: 'brick' } },
  { id: 'gain', label: 'Card in (wool)', when: 'Pitch follows the resource', opts: { resource: 'wool' } },
  { id: 'gain', label: 'Card in (grain)', when: 'Pitch follows the resource', opts: { resource: 'grain' } },
  { id: 'gain', label: 'Card in (ore)', when: 'Pitch follows the resource', opts: { resource: 'ore' } },
  { id: 'place', label: 'Setup placement', when: 'A homestead placed during setup' },
  { id: 'build-road', label: 'Road', when: 'A road drops onto the board' },
  { id: 'build-settlement', label: 'Homestead', when: 'A homestead drops onto the board' },
  { id: 'build-city', label: 'City', when: 'A homestead becomes a city' },
  { id: 'dev-buy', label: 'Buy dev card', when: 'A card leaves the deck' },
  { id: 'dev-play', label: 'Play dev card', when: 'A dev card flips to the centre' },
  { id: 'bandit', label: 'Bandit', when: 'The bandit lands on a tile' },
  { id: 'steal', label: 'Steal', when: 'A card is stolen (louder if it involves you)' },
  { id: 'discard', label: 'Discard', when: 'Cards go back to the bank on a seven' },
  { id: 'trade-offer', label: 'Offer received', when: 'Someone offers you a trade' },
  { id: 'trade-done', label: 'Trade done', when: 'A trade or bank trade you made completes' },
  { id: 'award', label: 'Award', when: 'Longest road or largest patrol changes hands' },
  { id: 'your-turn', label: 'Your turn', when: 'Your turn or build break starts' },
  { id: 'game-start', label: 'Game start', when: 'The island is laid out' },
  { id: 'tick', label: 'Timer tick', when: 'Last 5 seconds of your timer' },
  { id: 'tick', label: 'Timer last tick', when: 'Final second of your timer', opts: { urgent: true } },
  { id: 'chat', label: 'Chat', when: 'Someone else sends a chat message' },
  { id: 'win', label: 'Win', when: 'You win' },
  { id: 'lose', label: 'Lose', when: 'Someone else wins' },
  { id: 'click', label: 'Click', when: 'Sound settings (very subtle)' },
];
