const K = { name: 'hexstead.name', token: 'hexstead.token', theme: 'hexstead.theme' } as const;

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
};
