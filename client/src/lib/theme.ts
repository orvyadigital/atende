export type Theme = 'system' | 'light' | 'dark'
export const getTheme = (): Theme => { try { return (localStorage.getItem('atende.theme') as Theme) ?? 'system' } catch { return 'system' } }
const apply = (t: Theme) => { document.documentElement.dataset.theme = t === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : t }
export function setTheme(t: Theme) { try { localStorage.setItem('atende.theme', t) } catch { /* armazenamento indisponível */ } apply(t) }
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => apply(getTheme()))
/** Preferências de layout por navegador. */
export const pref = { get: (k: string, d: string) => { try { return localStorage.getItem(`atende.${k}`) ?? d } catch { return d } }, set: (k: string, v: string) => { try { localStorage.setItem(`atende.${k}`, v) } catch { /* idem */ } } }
