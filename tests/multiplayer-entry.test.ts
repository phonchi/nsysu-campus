import {existsSync, readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {capturePartyLaunch, forgetPartyLaunch, loadConfirmedParty, partyInviteUrl, rememberHostedInvite, watchPartyInvitations} from '../src/app/walk-party-launch';
import {showInAppBrowserNotice} from '../src/walk/in-app-browser';

const relay = 'ws://127.0.0.1:8790';
const map = 'https://example.org/nsysu-campus/';
const fragment = '#mp=' + 'be'.repeat(16) + '.1796000000000';
type Page = Parameters<typeof capturePartyLaunch>[1];

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return {promise, resolve};
}

function page(href: string, storage = new Map<string, string>()) {
  const actions: string[] = [];
  const location = {href, get search() { return new URL(this.href).search; }, reload() { actions.push('reload'); }};
  const history = {
    state: null as unknown,
    replaceState(state: unknown, _unused: string, url: URL) {
      actions.push('replace');
      this.state = state;
      location.href = url.href;
    },
  };
  const sessionStorage = {
    setItem(key: string, value: string) { actions.push('store'); storage.set(key, value); },
    getItem(key: string) { return storage.get(key) ?? null; },
    removeItem(key: string) { storage.delete(key); },
  };
  const events = new EventTarget();
  const window = Object.assign(events, {location, history, sessionStorage});
  function paste(hash: string) {
    const url = new URL(location.href);
    url.hash = hash;
    location.href = url.href;
    history.state = null; // A new same-document entry need not carry the previous marker.
    events.dispatchEvent(Object.assign(new Event('hashchange'), {newURL: url.href}));
  }
  return {location, history, sessionStorage, storage, actions, paste, window,
    api: window as unknown as NonNullable<Page> & Pick<Window, 'addEventListener' | 'removeEventListener'>};
}

// Walk only runtime static import/export edges. Dynamic imports, import type and type-only
// named imports do not load JavaScript into the ordinary single-player entry.
function staticSources(...entry: string[]) {
  const root = fileURLToPath(new URL('../src/', import.meta.url));
  const seen = new Set<string>(), queue = entry.map(path => resolve(root, path));
  const declarations = /^\s*(?:import(?!\s*\()\s+(?!type\b)(?:([^;"'`]+?)\s+from\s*)?|export\s+(?!type\b)(\*[^;"'`]*|\{[^}]*\})\s+from\s*)['"]([^'"]+)['"]/gm;
  while (queue.length) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, imp, exp, spec] of readFileSync(file, 'utf8').matchAll(declarations)) {
      const bindings = (imp ?? exp ?? '').trim();
      if (bindings.startsWith('{') && bindings.endsWith('}') &&
          bindings.slice(1,-1).split(',').filter(s => s.trim()).every(s => /^type\s/.test(s.trim()))) continue;
      if (!spec.startsWith('.')) continue;
      const target = resolve(dirname(file), spec);
      const child = [target, target + '.ts', resolve(target, 'index.ts')].find(p => p.endsWith('.ts') && existsSync(p));
      if (child) queue.push(child);
    }
  }
  return [...seen];
}

afterEach(() => vi.unstubAllGlobals());

describe('hidden walk party launch', () => {
  it('stores first, removes the secret from an incoming map URL and scopes refresh to that history entry', () => {
    const entry = page(map + '?quality=C' + fragment);
    entry.history.state = {scrollX: 12};
    const launch = capturePartyLaunch(relay, entry.api);
    expect(launch).toEqual({relay, fragment});
    expect(entry.actions).toEqual(['store', 'replace']);
    expect(new URL(entry.location.href).hash).toBe('');
    expect(new URL(entry.location.href).searchParams.get('view')).toBe('walk');
    expect(entry.history.state).toMatchObject({scrollX: 12});
    expect(JSON.stringify(entry.history.state)).not.toContain('be'.repeat(16));
    expect(capturePartyLaunch(relay, entry.api)).toEqual(launch);
    expect(partyInviteUrl(launch, entry.location.href)).toBe(map + '?quality=C&view=walk' + fragment);

    const nextVisit = page(entry.location.href, entry.storage);
    expect(capturePartyLaunch(relay, nextVisit.api)).toBeUndefined();
    forgetPartyLaunch(entry.api);
    expect(capturePartyLaunch(relay, entry.api)).toBeUndefined();
  });

  it('can opt in at the map with #mp and refresh without starting a room', () => {
    const entry = page(map + '#mp');
    const launch = capturePartyLaunch(relay, entry.api);
    expect(launch).toEqual({relay, fragment: '#mp'});
    expect(new URL(entry.location.href).searchParams.has('view')).toBe(false);
    expect(capturePartyLaunch(relay, entry.api)).toEqual(launch);
  });

  it('updates only the expected host slot after each successful create and restores the latest invite on refresh', () => {
    const entry = page(map + '?view=walk#mp');
    capturePartyLaunch(relay, entry.api);
    const [slot] = entry.storage.keys();
    const clean = entry.location.href, state = entry.history.state;
    const second = fragment.replace('be', 'cf');
    expect(rememberHostedInvite(fragment, '#mp', entry.api)).toBe(true);
    expect(capturePartyLaunch(relay, entry.api)).toEqual({relay, fragment});
    expect(rememberHostedInvite(second, fragment, entry.api)).toBe(true);
    expect(rememberHostedInvite(fragment, '#mp', entry.api)).toBe(false);
    expect(rememberHostedInvite(fragment, fragment, entry.api)).toBe(false);
    expect(rememberHostedInvite('#mp', second, entry.api)).toBe(false);
    expect([...entry.storage.entries()]).toEqual([[slot, second]]);
    expect(entry.location.href).toBe(clean);
    expect(entry.history.state).toBe(state);
    expect(capturePartyLaunch(relay, entry.api)?.fragment).toBe(second);
    entry.location.href += fragment; // a new invite is pending its hashchange
    expect(rememberHostedInvite(fragment, second, entry.api)).toBe(false);
    expect(entry.storage.get(slot)).toBe(second);
    expect(rememberHostedInvite(fragment, '#mp', page(clean, entry.storage).api)).toBe(false);
  });

  it('handles an actual hashchange in 3D: persist, scrub, then reload only once for the new invite', () => {
    const entry = page(map + '?view=walk#mp');
    const current = capturePartyLaunch(relay, entry.api);
    const openFromMap = vi.fn();
    const stop = watchPartyInvitations(relay, {current: () => current, walkthroughOpen: () => true, presentation: () => 'none', openFromMap}, entry.api);
    entry.actions.length = 0;
    entry.paste('#mp=broken');
    entry.paste('#mp');
    expect(entry.actions).toEqual([]);
    entry.paste(fragment);
    expect(entry.actions).toEqual(['store', 'replace', 'reload']);
    expect(capturePartyLaunch(relay, entry.api)).toEqual({relay, fragment});
    entry.paste(fragment);
    expect(entry.actions).toEqual(['store', 'replace', 'reload', 'replace']);
    expect(openFromMap).not.toHaveBeenCalled();
    expect(new URL(entry.location.href).hash).toBe('');
    stop();
    entry.paste(fragment.replace('be', 'fa'));
    expect(entry.actions).toHaveLength(4);
  });

  it('keeps the walk when the same hosted invite is pasted, or when storage/history prevents a safe reload', () => {
    const entry = page(map + '?view=walk#mp');
    const current = capturePartyLaunch(relay, entry.api);
    const stop = watchPartyInvitations(relay, {current: () => current, walkthroughOpen: () => true, presentation: () => 'room', openFromMap: vi.fn()}, entry.api);
    rememberHostedInvite(fragment, '#mp', entry.api);
    entry.actions.length = 0;
    entry.paste(fragment);
    expect(entry.actions).toEqual(['replace']);
    const other = fragment.replace('be', 'ac');
    const original = entry.sessionStorage.setItem;
    entry.sessionStorage.setItem = () => { throw new Error('storage denied'); };
    entry.paste(other);
    expect(new URL(entry.location.href).hash).toBe(other);
    expect(entry.actions).toEqual(['replace']);
    entry.sessionStorage.setItem = original;
    entry.history.replaceState = () => { throw new Error('history denied'); };
    entry.paste(other);
    expect(entry.actions).toEqual(['replace', 'store']);
    expect(entry.storage.size).toBe(1); // the failed capture discarded its unscoped secret
    stop();
  });

  it.each(['guest', 'host'])('lets a %s explicitly re-open the same invite after cancel or leave', role => {
    const entry = page(map + '?view=walk' + (role === 'host' ? '#mp' : fragment));
    const current = capturePartyLaunch(relay, entry.api);
    let state: 'room' | 'confirm' | 'none' = role === 'host' ? 'room' : 'confirm';
    const stop = watchPartyInvitations(relay, {
      current: () => current, walkthroughOpen: () => true, presentation: () => state, openFromMap: vi.fn(),
    }, entry.api);
    if (role === 'host') expect(rememberHostedInvite(fragment, '#mp', entry.api)).toBe(true);
    entry.actions.length = 0;
    entry.paste(fragment);
    expect(entry.actions).toEqual(['replace']);
    state = 'none';
    entry.paste(fragment);
    expect(entry.actions).toEqual(['replace', 'store', 'replace', 'reload']);
    expect(capturePartyLaunch(relay, entry.api)?.fragment).toBe(fragment);
    stop();
  });

  it('uses the latest map invite during delayed startup and chunk loading without starting a second walkthrough', async () => {
    const entry = page(map);
    const mounted = gate(), finishMap = gate();
    const importing = gate(), finishImport = gate(), entered = gate();
    const openWalkthrough = vi.fn((_opts: unknown) => { entered.resolve(); });
    vi.resetModules();
    vi.stubEnv('VITE_MP_RELAY_URL', relay);
    vi.stubGlobal('window', entry.window);
    vi.stubGlobal('location', entry.location);
    vi.stubGlobal('history', entry.history);
    vi.stubGlobal('document', {
      querySelector: (s: string) => s === '#app' ? {} : null,
      createElement: () => ({getContext: () => ({})}),
    });
    vi.doMock('../src/map/campus-map', () => ({mountCampusMap: async () => {
      mounted.resolve();
      await finishMap.promise;
      return {refresh() {}};
    }}));
    vi.doMock('../src/walk/runtime', async () => {
      importing.resolve();
      await finishImport.promise;
      return {openWalkthrough};
    });
    try {
      const boot = import('../src/app/entry');
      await mounted.promise;
      entry.paste(fragment);
      expect(new URL(entry.location.href).hash).toBe('');
      finishMap.resolve();
      await boot;
      await importing.promise;
      const latest = fragment.replace('be', 'aa');
      entry.paste(latest);
      finishImport.resolve();
      await entered.promise;
      expect(openWalkthrough).toHaveBeenCalledTimes(1);
      expect(openWalkthrough).toHaveBeenCalledWith(expect.objectContaining({party: {relay, fragment: latest}}));
      expect(entry.actions).not.toContain('reload');
    } finally {
      finishMap.resolve();
      finishImport.resolve();
      vi.doUnmock('../src/map/campus-map');
      vi.doUnmock('../src/walk/runtime');
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it('retains a usable invite when storage is blocked and ignores invalid flags or disabled builds', () => {
    const blocked = page(map + fragment);
    blocked.sessionStorage.setItem = () => { throw new Error('storage denied'); };
    expect(capturePartyLaunch(relay, blocked.api)).toEqual({relay, fragment});
    expect(blocked.location.href).toBe(map + fragment);
    expect(blocked.history.state).toBeNull();
    expect(partyInviteUrl({relay, fragment}, blocked.location.href)).toBe(map + '?view=walk' + fragment);
    for (const hash of ['', '#map', '#mptest', '#mp=123456']) {
      const plain = page(map + hash);
      expect(capturePartyLaunch(relay, plain.api)).toBeUndefined();
      expect(plain.actions).toEqual([]);
    }
    expect(capturePartyLaunch('', page(map + '#mp').api)).toBeUndefined();
  });

  it('imports on confirmation only when both the relay and an opt-in flag exist', async () => {
    const importer = vi.fn(async () => ({party: true}));
    const flagged = capturePartyLaunch(relay, page(map + fragment).api);
    expect(importer).not.toHaveBeenCalled();
    for (const launch of [undefined, {relay: '', fragment}, {relay, fragment: ''}, {relay, fragment: '#mp-no'}]) {
      expect(await loadConfirmedParty(launch, importer)).toBeUndefined();
    }
    expect(importer).not.toHaveBeenCalled();
    expect(await loadConfirmedParty(flagged, importer)).toEqual({party: true});
    expect(importer).toHaveBeenCalledTimes(1);
  });

  it('keeps multiplayer modules out of the static app and walkthrough import graphs', () => {
    const paths = staticSources('app/entry.ts', 'walk/runtime.ts');
    expect(paths.some(path => path.endsWith('/app/walk-party-launch.ts'))).toBe(true);
    expect(paths.some(path => path.endsWith('/walk/avatar.ts'))).toBe(true);
    expect(paths.filter(path => path.includes('/multiplayer/'))).toEqual([]);
  });

  it('copies the reconstructed invitation when moving from LINE to an external browser', async () => {
    let click!: (event: unknown) => void;
    const button = {textContent: '', dataset: {webview: 'copy'}, closest() { return this; }};
    const notice = {
      setAttribute() {},
      addEventListener(_type: string, handler: typeof click) { click = handler; },
      querySelector() { return button; },
    };
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('document', {createElement: () => notice});
    vi.stubGlobal('navigator', {clipboard: {writeText}});
    vi.stubGlobal('sessionStorage', {getItem: () => null});
    showInAppBrowserNotice({append() {}} as unknown as HTMLElement, 'Line/14.0', () => partyInviteUrl({relay, fragment}, map));
    click({target: button});
    await Promise.resolve();
    expect(writeText).toHaveBeenCalledWith(map + '?view=walk' + fragment);
    expect(button.textContent).toBe('已複製');
  });
});
