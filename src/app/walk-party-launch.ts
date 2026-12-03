/** Small, synchronous front-door gate. The 3D multiplayer runtime is imported only on confirmation. */
export type PartyLaunch = {relay: string; fragment: string};
type PartyModule = typeof import('../multiplayer/party');
type LaunchPage = Pick<Window, 'location' | 'history' | 'sessionStorage'>;
type InvitePage = LaunchPage & Pick<Window, 'addEventListener' | 'removeEventListener'>;
const marker = 'nsysuWalkPartyEntry';
const storagePrefix = 'nsysu-walk-party:';

function validFragment(fragment: string): boolean {
  if (fragment === '#mp') return true;
  const match = /^#mp=[0-9a-f]{32}\.([0-9]{1,16})$/.exec(fragment);
  // Expiry is checked by the relay's clock when the user decides to join.
  return !!match && Number.isSafeInteger(Number(match[1]));
}

function historySlot(page: LaunchPage): string | undefined {
  const slot = page.history.state?.[marker];
  return typeof slot === 'string' && /^[0-9a-f-]{36}$/.test(slot) ? slot : undefined;
}

function savedFragment(page: LaunchPage, slot: string | undefined): string | undefined {
  if (!slot) return;
  try { return page.sessionStorage.getItem(storagePrefix + slot) ?? undefined; } catch { return; }
}

/** sessionStorage belongs to the whole tab. A nonsecret per-entry handle limits restoration to this visit. */
export function capturePartyLaunch(relay: string | undefined, page: LaunchPage = window): PartyLaunch | undefined {
  if (!relay?.trim()) return;
  const url = new URL(page.location.href);
  const fragment = url.hash;
  if (!fragment) {
    const saved = savedFragment(page, historySlot(page));
    if (saved && validFragment(saved)) return {relay, fragment: saved};
    return;
  }
  if (!validFragment(fragment)) return;
  const prior = historySlot(page);
  let slot: string | undefined;
  try {
    slot = crypto.randomUUID();
    page.sessionStorage.setItem(storagePrefix + slot, fragment);
    url.hash = '';
    if (fragment !== '#mp') url.searchParams.set('view', 'walk');
    page.history.replaceState({...page.history.state, [marker]: slot}, '', url);
  } catch {
    // Keep the original fragment when storage/history access fails so changing
    // browser or refreshing still preserves the invitation.
    try { if (slot) page.sessionStorage.removeItem(storagePrefix + slot); } catch { /* inaccessible */ }
    return {relay, fragment};
  }
  if (prior) {
    try { page.sessionStorage.removeItem(storagePrefix + prior); } catch { /* inaccessible */ }
  }
  return {relay, fragment};
}

/** On confirmed host admission, replace only this visit's expected room. No secret goes in history.state. */
export function rememberHostedInvite(fragment: string, expectedFragment = '#mp', page: LaunchPage = window): boolean {
  if (fragment === '#mp' || !validFragment(fragment) || !validFragment(expectedFragment)) return false;
  const slot = historySlot(page);
  if (!slot || new URL(page.location.href).hash || savedFragment(page, slot) !== expectedFragment) return false;
  try {
    page.sessionStorage.setItem(storagePrefix + slot, fragment);
    return true;
  } catch { return false; }
}

/** Hash-only navigation does not rerun the entry module. Handle explicit invitations on this document too. */
export function watchPartyInvitations(relay: string | undefined, hooks: {
  current(): PartyLaunch | undefined;
  walkthroughOpen(): boolean;
  presentation(): 'room' | 'confirm' | 'none';
  openFromMap(launch: PartyLaunch): void;
}, page: InvitePage = window): () => void {
  if (!relay?.trim()) return () => {};
  // Hash navigation may give us a new history entry without the original slot.
  let activeSlot = historySlot(page);
  let reloadPending = false;
  const onHashChange = (event: HashChangeEvent) => {
    if (event.newURL && event.newURL !== page.location.href) return;
    const url = new URL(page.location.href), hash = url.hash;
    if (hash === '#mp' || !validFragment(hash)) return;
    const current = hooks.current();
    const saved = savedFragment(page, activeSlot);
    const presentation = hooks.presentation();
    const handled = (reloadPending && saved === hash) || (presentation === 'room' && saved === hash) ||
      (presentation === 'confirm' && current?.fragment === hash);
    if (handled && activeSlot && saved === hash) {
      // The same invite was pasted again. Restore its original slot and scrub
      // the hash without changing rooms or allocating another storage entry.
      url.hash = '';
      url.searchParams.set('view', 'walk');
      try { page.history.replaceState({...page.history.state, [marker]: activeSlot}, '', url); } catch { /* keep original URL */ }
      return;
    }
    const launch = capturePartyLaunch(relay, page);
    if (!launch) return;
    const nextSlot = historySlot(page);
    const canRestore = !new URL(page.location.href).hash && savedFragment(page, nextSlot) === hash;
    if (canRestore) activeSlot = nextSlot;
    if (handled) return;
    if (hooks.walkthroughOpen()) {
      // Reload only after both storage and URL replacement succeeded. If capture
      // failed, the current walk stays usable and the original invite is still in the URL.
      if (canRestore && !reloadPending) {
        reloadPending = true;
        try { page.location.reload(); } catch { reloadPending = false; }
      }
      return;
    }
    hooks.openFromMap(launch);
  };
  page.addEventListener('hashchange', onHashChange);
  return () => page.removeEventListener('hashchange', onHashChange);
}

/** Called as the 3D view exits, before its history entry is replaced. */
export function forgetPartyLaunch(page: LaunchPage = window) {
  const slot = historySlot(page);
  if (slot) {
    try { page.sessionStorage.removeItem(storagePrefix + slot); } catch { /* inaccessible */ }
  }
}

export function partyInviteUrl(launch: PartyLaunch | undefined, href = location.href): string {
  if (!launch || !validFragment(launch.fragment)) return href;
  const url = new URL(href);
  url.searchParams.set('view', 'walk');
  url.hash = launch.fragment;
  return url.href;
}

export function loadConfirmedParty(launch: PartyLaunch | undefined): Promise<PartyModule | undefined>;
export function loadConfirmedParty<T>(launch: PartyLaunch | undefined, importer: () => Promise<T>): Promise<T | undefined>;
export async function loadConfirmedParty<T>(launch: PartyLaunch | undefined, importer?: () => Promise<T>) {
  if (!launch?.relay.trim() || !validFragment(launch.fragment)) return undefined;
  return importer ? importer() : import('../multiplayer/party');
}
