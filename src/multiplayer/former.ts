import type { FormerMember } from './session.ts';

/** Who this tab was in a room, for coming back to it: after leaving, and over a reload. It is written to the tab's own
 * storage only while the page goes away and is taken out when the next one starts, so that a duplicated tab, which gets
 * a copy of that storage, does not take the place of the first one. */
const KEY = 'nsysu-party-former-v1';
let last: FormerMember | undefined;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const read = (raw: string | null): FormerMember | undefined => {
  try {
    const v = JSON.parse(raw ?? 'null') as Partial<FormerMember> | null;
    return v && typeof v.key === 'string' && typeof v.token === 'string' && /^[a-f0-9]{32}$/.test(v.token) && count(v.epoch) && count(v.eventSeq) ? { key: v.key, token: v.token, epoch: v.epoch, eventSeq: v.eventSeq } : undefined;
  } catch { return undefined; }
};
export function takeFormer(key: string): FormerMember | undefined {
  let stored: FormerMember | undefined;
  try { stored = read(sessionStorage.getItem(KEY)); sessionStorage.removeItem(KEY); } catch { /* no storage: a new member */ }
  const former = [last, stored].find(f => f?.key === key); last = undefined;
  return former;
}
export function keepFormer(former?: FormerMember) { last = former; }
/** Follows the page of a running session. Returns the remover. */
export function keepOverReload(identity: () => FormerMember | undefined) {
  if (typeof window === 'undefined') return () => {}; // tests without a page
  const hide = () => { const f = identity(); try { if (f) sessionStorage.setItem(KEY, JSON.stringify(f)); } catch { /* a new member after the reload */ } };
  const show = () => { try { sessionStorage.removeItem(KEY); } catch { /* nothing was kept */ } };
  window.addEventListener('pagehide', hide); window.addEventListener('pageshow', show);
  return () => { window.removeEventListener('pagehide', hide); window.removeEventListener('pageshow', show); };
}
