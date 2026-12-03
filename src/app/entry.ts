import './app.css';
import { mountCampusMap } from '../map/campus-map';
import { capturePartyLaunch, forgetPartyLaunch, watchPartyInvitations, type PartyLaunch } from './walk-party-launch';

/** Landing: the interactive campus map. `?view=walk` (optionally `&target=<id>`, `&story=1`) opens the 3D walk on top. */
const base = import.meta.env.BASE_URL;
const app = document.querySelector<HTMLElement>('#app')!;
const relay = import.meta.env.VITE_MP_RELAY_URL;
let party = capturePartyLaunch(relay);
let mapReady = false, openingWalk = false;

export interface WalkOptions { target?: string; story?: boolean; overview?: boolean; party?: PartyLaunch }

function hasWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') ?? c.getContext('webgl')); } catch { return false; }
}

async function enter3d(opts: WalkOptions, push = true) {
  if (openingWalk || document.querySelector('.walkthrough')) return;
  if (!hasWebGL()) {
    const note = document.createElement('p'); note.className = 'no-webgl'; note.setAttribute('role', 'status');
    note.textContent = '這個瀏覽器無法啟動 3D（WebGL 不可用），請改用地圖瀏覽建築資訊。';
    document.body.append(note); setTimeout(() => note.remove(), 6000); return;
  }
  if (push) {
    const url = new URL(location.href); url.searchParams.set('view', 'walk');
    for (const [k, v] of Object.entries({ target: opts.target, story: opts.story ? '1' : undefined, overview: opts.overview ? '1' : undefined }))
      v ? url.searchParams.set(k, v) : url.searchParams.delete(k);
    history.pushState(party ? history.state : null, '', url);
  }
  openingWalk = true;
  try {
    const { openWalkthrough } = await import('../walk/runtime');
    // A hash-only invitation may arrive while this chunk is being fetched.
    await openWalkthrough({...opts, party});
  } finally { openingWalk = false; }
}

function openFromUrl() {
  const params = new URLSearchParams(location.search);
  void enter3d({target: params.get('target') ?? undefined, story: params.get('story') === '1', overview: params.get('overview') === '1'}, false);
}

// Register before the map's asynchronous startup so a pasted invite cannot fall between the two entry paths.
watchPartyInvitations(relay, {
  current: () => party,
  walkthroughOpen: () => !!document.querySelector('.walkthrough'),
  presentation() {
    if (document.querySelector('.walk-party-room')) return 'room';
    const form = document.querySelector('.walk-party-confirm:not([hidden])');
    return form && !form.closest('[hidden]') ? 'confirm' : 'none';
  },
  openFromMap(launch) {
    party = launch;
    if (mapReady) openFromUrl();
  },
});
const map = await mountCampusMap(app, base, { enter3d: o => void enter3d(o) });
mapReady = true;
window.addEventListener('walkthrough-exit', () => {
  map.refresh();
  const url = new URL(location.href);
  if (party) {
    if (url.hash === party.fragment) url.hash = '';
    forgetPartyLaunch();
    party = undefined;
  }
  for (const k of ['view', 'target', 'story', 'overview']) url.searchParams.delete(k);
  history.replaceState(null, '', url);
});
const params = new URLSearchParams(location.search);
if (params.get('view') === 'walk' || (party && party.fragment !== '#mp')) openFromUrl();
