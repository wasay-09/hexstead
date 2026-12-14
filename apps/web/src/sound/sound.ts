// The live sound player: one AudioContext, created/resumed on the first user
// gesture (browser autoplay rules), a master volume, and a limiter.
//
// Rules:
// - Nothing is queued while the context is locked: a sound that can't play now is dropped.
// - Nothing plays while the tab is hidden, nor for a moment after it comes back, so a
//   backlog of events fast-forwarding on return doesn't blast a pile of sounds.
// - Sounds scheduled ahead (staggered card plucks) are cancelled on fast-forward.
import { useSyncExternalStore } from 'react';
import { storage } from '../lib/storage';
import { render, type SoundId, type SoundOpts } from './synth';

export type { SoundId, SoundOpts } from './synth';

interface Voice {
  out: GainNode;
  start: number;
  end: number;
}

interface Settings {
  volume: number;
  muted: boolean;
}

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let voices: Voice[] = [];
let settings: Settings = { volume: storage.soundVolume(), muted: storage.soundMuted() };
let lastVisibleAt = 0;
/** When a gesture last asked the context to resume (resume() is async). */
let gestureAt = -1e9;
const listeners = new Set<() => void>();

const MAX_VOICES = 48;
const RETURN_QUIET_MS = 700;

type LogEntry = { id: SoundId; at: number; delay: number; gain: number; resource?: string; played: boolean; why?: string };
declare global {
  interface Window {
    __soundLog?: LogEntry[];
  }
}
function log(e: LogEntry) {
  if (!import.meta.env.DEV) return;
  const l = (window.__soundLog ??= []);
  l.push(e);
  if (l.length > 300) l.splice(0, l.length - 300);
}

function masterLevel() {
  // perceptual-ish curve: the slider's middle is a comfortable level
  return settings.muted ? 0 : Math.pow(settings.volume, 1.6) * 0.9;
}

function build(): AudioContext | null {
  if (ctx) return ctx;
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC({ latencyHint: 'interactive' });
  } catch {
    return null;
  }
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -12;
  limiter.knee.value = 8;
  limiter.ratio.value = 6;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.15;
  // take the edge off the very top so nothing sounds digital
  const warm = ctx.createBiquadFilter();
  warm.type = 'lowpass';
  warm.frequency.value = 9000;
  master = ctx.createGain();
  master.gain.value = masterLevel();
  master.connect(warm).connect(limiter).connect(ctx.destination);
  return ctx;
}

/** Create/resume the context. Must run inside a user gesture the first time. */
function unlock() {
  gestureAt = performance.now();
  const c = build();
  if (c && c.state !== 'running') void c.resume().catch(() => {});
}

let installed = false;
/** Wire the gesture + visibility listeners once (call at app start). */
export function installSound() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const onGesture = () => {
    unlock();
    if (ctx?.state === 'running') {
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      window.removeEventListener('touchend', onGesture, true);
    }
  };
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
  window.addEventListener('touchend', onGesture, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      lastVisibleAt = performance.now();
      // mobile Safari suspends the context in the background
      if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {});
    } else {
      cancelPending(true);
    }
  });
}

function prune(now: number) {
  if (voices.length < 16) return;
  voices = voices.filter((v) => {
    if (v.end + 0.6 < now) {
      v.out.disconnect();
      return false;
    }
    return true;
  });
}

/** Drop sounds scheduled for the future (fast-forward). `all` also silences what is playing. */
export function cancelPending(all = false) {
  if (!ctx) return;
  const now = ctx.currentTime;
  voices = voices.filter((v) => {
    if (all || v.start > now + 0.01) {
      try {
        v.out.gain.cancelScheduledValues(now);
        v.out.gain.setValueAtTime(0, now);
        v.out.disconnect();
      } catch {
        /* already gone */
      }
      return false;
    }
    return true;
  });
}

export const sound = {
  /**
   * Play `id` now, or `delay` ms from now (scheduled on the audio clock, so staggered
   * plucks stay tight). `gain` scales this one sound (e.g. quieter for other players).
   */
  play(id: SoundId, o: SoundOpts & { delay?: number; gain?: number } = {}) {
    const delay = Math.max(0, o.delay ?? 0);
    const gain = o.gain ?? 1;
    const base = { id, at: Math.round(performance.now()), delay, gain, resource: o.resource };
    if (settings.muted || settings.volume <= 0) return log({ ...base, played: false, why: 'muted' });
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return log({ ...base, played: false, why: 'hidden' });
    if (performance.now() - lastVisibleAt < RETURN_QUIET_MS && lastVisibleAt > 0) return log({ ...base, played: false, why: 'returning' });
    // a sound asked for by the very gesture that unlocks us is fine: it starts on resume
    const starting = ctx?.state === 'suspended' && performance.now() - gestureAt < 400;
    if (!ctx || !master || (ctx.state !== 'running' && !starting)) return log({ ...base, played: false, why: 'locked' });
    const now = ctx.currentTime;
    prune(now);
    if (voices.length >= MAX_VOICES) return log({ ...base, played: false, why: 'busy' });
    const t = now + 0.005 + delay / 1000;
    const out = ctx.createGain();
    out.gain.value = gain;
    out.connect(master);
    try {
      const end = render(ctx, out, t, id, o);
      voices.push({ out, start: t, end });
      log({ ...base, played: true });
    } catch (err) {
      out.disconnect();
      log({ ...base, played: false, why: String(err) });
    }
  },
  cancelPending,
  get settings(): Settings {
    return settings;
  },
  setVolume(v: number) {
    const volume = Math.min(1, Math.max(0, v));
    settings = { ...settings, volume, muted: volume === 0 ? settings.muted : false };
    storage.setSoundVolume(volume);
    storage.setSoundMuted(settings.muted);
    apply();
  },
  setMuted(m: boolean) {
    settings = { ...settings, muted: m };
    storage.setSoundMuted(m);
    if (m) cancelPending(true);
    apply();
  },
  /** True once the browser lets us play (after the first tap/click/key). */
  ready: () => ctx?.state === 'running',
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

function apply() {
  if (master && ctx) master.gain.setTargetAtTime(masterLevel(), ctx.currentTime, 0.03);
  listeners.forEach((l) => l());
}

export function useSoundSettings(): Settings {
  return useSyncExternalStore(
    sound.subscribe,
    () => settings,
    () => settings,
  );
}
