const K = { name: 'hexstead.name', token: 'hexstead.token', theme: 'hexstead.theme', volume: 'hexstead.soundVolume', muted: 'hexstead.soundMuted' } as const;

function get(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function put(k: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {
    /* private mode */
  }
}

export const storage = {
  name: () => get(K.name) ?? '',
  setName: (n: string) => put(K.name, n.trim().slice(0, 24)),
  token: () => get(K.token),
  setToken: (t: string) => put(K.token, t),
  theme: () => (get(K.theme) as 'light' | 'dark' | null) ?? null,
  setTheme: (t: 'light' | 'dark' | null) => {
    put(K.theme, t);
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  },
  /** Sound volume 0..1 (default 0.7). */
  soundVolume: () => {
    const v = Number(get(K.volume));
    return get(K.volume) !== null && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.7;
  },
  setSoundVolume: (v: number) => put(K.volume, String(Math.round(v * 100) / 100)),
  soundMuted: () => get(K.muted) === '1',
  setSoundMuted: (m: boolean) => put(K.muted, m ? '1' : null),
};
