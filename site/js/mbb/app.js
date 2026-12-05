// Men's basketball app: loads data/mbb, owns state, runs the worker and live mode. Same lookup
// interface as the football app so the shared components (teamLink, gameLine...) work for both.
import { prepare, homeWinProb, expectedMargin } from '../../engine/mbb/sim.js';
import { parseEvent, scoreboardUrl } from '../../engine/mbb/espn.js';
import { renderHome } from './views/home.js';
import { renderGameDay } from './views/gameday.js';
import { renderBubble } from './views/bubble.js';
import { renderPac12 } from './views/pac12.js';
import { renderWhatIf } from './views/whatif.js';
import { renderModel } from './views/model.js';
import { renderTeam } from './views/team.js';

import { PAC12, SEED } from './const.js';

export { PAC12, SEED };
const LIVE_N = 4000; // browser re-sims; shown as a shift on the published odds

export const MBB_ROUTES = [
  { path: 'odds', label: 'Odds', icon: 'M4 18h3v-6H4v6Zm6.5 0h3V6h-3v12ZM17 18h3v-9h-3v9Z', render: renderHome },
  { path: 'gameday', label: 'Game Day', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 3 2.5 2-1 3h-3l-1-3L12 6Z', render: renderGameDay },
  { path: 'bubble', label: 'The Bubble', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm-3 6a2 2 0 1 1 0 .01', render: renderBubble },
  { path: 'whatif', label: 'What-If', icon: 'M9 9a3 3 0 1 1 4.2 2.75c-.8.37-1.2.9-1.2 1.75V14M12 18h.01', render: renderWhatIf },
  { path: 'pac12', label: 'Pac-12', icon: 'M4 20h16M6 20V10m4 10V6m4 14v-8m4 8V8', render: renderPac12 },
  { path: 'model', label: 'How it works', icon: 'M12 3v3m0 12v3M3 12h3m12 0h3M6.3 6.3l2.1 2.1m7.2 7.2 2.1 2.1m0-11.4-2.1 2.1m-7.2 7.2-2.1 2.1', render: renderModel, secondary: true },
];
export const MBB_TEAM_ROUTE = { path: 'team', render: renderTeam };


class MbbApp {
  constructor() {
    this.sport = 'mbb';
    this.listeners = new Set();
    this.worker = null;
    this.reqId = 0;
    this.pending = new Map();
    this.live = { active: false, checkedAt: null, changed: false, running: false, error: null };
    this.loaded = null;
  }

  load() {
    if (!this.loaded) this.loaded = this._load();
    return this.loaded;
  }

  async _load() {
    const get = (f) => fetch(`data/mbb/${f}?v=${Date.now() >> 16}`).then((r) => (r.ok ? r.json() : null));
    const [snap, history, seasons] = await Promise.all([get('snapshot.json'), get('history.json'), get('history-seasons.json')]);
    if (!snap) throw new Error('No basketball data yet');
    this.snap = snap;
    this.history = history || [];
    this.seasons = seasons || [];
    this.input = snap.input;
    this.baseInput = snap.input;
    this.inputKey = 'base';
    this.ctx = prepare(this.input);
    this.sum = snap.baseline;
    this.liveShift = null;
    const L = snap.leverage;
    this.levBase = L.base;
    this.lev = new Map([...L.later, ...L.near, ...L.focus].map((g) => [g.id, g]));
    this.levCond = new Map(L.conditional.map((g) => [g.id, g]));
    this.gameMeta = snap.gamesMeta;
    this.nowRows = new Map(snap.now.map((r) => [r.id, r]));
  }

  // ---- lookups ----
  teamHref(id) {
    return `#/mbb/team/${id}`;
  }
  T(id) {
    if (id === 'FCS') return { id: 'FCS', abbr: 'Non-D-I', name: 'Non-D-I opponent', location: 'Non-D-I opponent', color: '777777' };
    return this.snap.teams[id] || { id, abbr: '?', name: 'Unknown', location: 'Unknown', color: '777777' };
  }
  confName(id) {
    return this.snap.conferences[id]?.short || this.snap.conferences[id]?.name || '';
  }
  get focus() {
    return this.snap.focus;
  }
  gi(id) {
    return this.ctx.gIndex.get(id);
  }
  game(id) {
    const gi = this.gi(id);
    return gi == null ? null : this.ctx.games[gi];
  }
  side(gameId, which) {
    const g = this.game(gameId);
    const meta = this.gameMeta[gameId];
    const id = which === 'home' ? g.home : g.away;
    if (id === 'FCS') {
      const m = which === 'home' ? meta?.h : meta?.a;
      return { id: 'FCS', espnId: m?.id || null, abbr: m?.abbr || 'Non-D-I', name: m?.name || 'Non-D-I opponent', location: m?.name || 'Non-D-I opponent', color: m?.color || '777777', fcs: true };
    }
    return this.T(id);
  }
  homeProb(gameId) {
    const gi = this.gi(gameId);
    return gi == null ? null : homeWinProb(this.ctx, gi);
  }
  margin(gameId) {
    const gi = this.gi(gameId);
    return gi == null ? null : expectedMargin(this.ctx, gi);
  }
  teamGames(teamId) {
    return this.ctx.games.filter((g) => g.home === teamId || g.away === teamId).sort((a, b) => (a.date < b.date ? -1 : 1));
  }
  odds(id) {
    return this.sum.teams[id] || {};
  }
  // Weekly replay points plus the latest live run as "Now".
  get chartHistory() {
    const weekly = this.history.filter((x) => x.replay);
    const live = this.history.filter((x) => !x.replay);
    const now = live[live.length - 1];
    return now ? [...weekly, now] : weekly;
  }

  // Leverage numbers come from their own paired sample; shift them onto the headline odds so
  // every figure on the page agrees (the swing between outcomes is unchanged).
  anchored(x) {
    return Math.max(0, Math.min(1, this.sum.focus.make + (x - this.levBase)));
  }

  // ---- worker ----
  ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e) => {
      const { id, progress } = e.data;
      const p = this.pending.get(id);
      if (!p) return;
      if (progress != null) {
        p.onProgress?.(progress);
        return;
      }
      this.pending.delete(id);
      if (e.data.ok) p.resolve(e.data);
      else p.reject(new Error(e.data.error));
    };
    return this.worker;
  }
  call(type, payload, onProgress, { base = false } = {}) {
    const id = ++this.reqId;
    const w = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, onProgress });
      w.postMessage({ id, type, input: base ? this.baseInput : this.input, key: base ? 'base' : this.inputKey, ...payload });
    });
  }
  async sim(opts, { base = false } = {}) {
    const r = await this.call('run', { opts }, null, { base });
    return r.summary;
  }
  async leverage(gameIds, opts, onProgress) {
    const r = await this.call('leverage', { gameIds, opts }, onProgress);
    return r.leverage;
  }

  // ---- events ----
  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit(what) {
    for (const fn of this.listeners) fn(what);
  }

  // ---- live mode: today's scoreboard straight from ESPN ----
  async checkLive({ force = false } = {}) {
    if (this.live.running) return;
    this.live.running = true;
    try {
      // ESPN keys scoreboards by US Eastern day; late games spill past midnight Eastern
      const et = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d).replace(/-/g, '');
      const now = new Date();
      const days = [et(now)];
      if (now.getUTCHours() < 10) days.unshift(et(new Date(now - 86400e3)));
      const pages = await Promise.all(days.map((d) => fetch(scoreboardUrl(d), { cache: 'no-store' }).then((r) => r.json())));
      let changed = false;
      let scores = false;
      let anyLive = false;
      const games = this.input.games.map((g) => ({ ...g }));
      const byId = new Map(games.map((g) => [g.id, g]));
      for (const data of pages)
        for (const e of data.events || []) {
          const p = parseEvent(e);
          if (!p) continue;
          const g = byId.get(p.id);
          if (!g) continue;
          if (p.status === 'in') anyLive = true;
          const meta = this.gameMeta[p.id] || (this.gameMeta[p.id] = {});
          meta.status = p.statusText;
          if (p.oddsText && p.status === 'pre') meta.odds = p.oddsText;
          if (p.status === 'canceled') continue;
          if (g.status !== p.status || g.hs !== p.hs || g.as !== p.as || (p.status === 'in' && g.frac !== p.frac)) {
            if (g.status !== p.status || p.status === 'in' || p.status === 'post') {
              changed = true;
              scores = true;
            }
            g.status = p.status;
            g.hs = p.hs;
            g.as = p.as;
            g.frac = p.frac;
            if (p.status === 'post') g.spread = null;
          }
          if (p.status === 'pre' && p.spread != null && g.spread !== p.spread) {
            if (g.spread == null || Math.abs(g.spread - p.spread) >= 1.5) changed = true;
            g.spread = p.spread;
          }
        }
      this.live.checkedAt = new Date().toISOString();
      this.live.active = anyLive;
      if (changed || force) {
        this.input = { ...this.input, games };
        this.inputKey = `live-${Date.now()}`;
        this.ctx = prepare(this.input);
        this.live.changed = scores ? 'scores' : 'lines';
        this.emit('live-games');
        // a paired pair of smaller runs (same seed, published vs. live games); the difference
        // is shifted onto the published odds
        if (!this.liveBase) this.liveBase = await this.sim({ n: LIVE_N, seed: SEED }, { base: true });
        const cur = await this.sim({ n: LIVE_N, seed: SEED });
        this.sum = shiftSummary(this.snap.baseline, this.liveBase, cur);
        this.emit('live-odds');
      } else this.emit('live-checked');
      this.live.error = null;
    } catch (err) {
      this.live.error = String(err.message || err);
      this.emit('live-checked');
    } finally {
      this.live.running = false;
    }
  }

  startLivePolling() {
    if (this.polling) return;
    this.polling = true;
    const tick = async () => {
      await this.checkLive();
      const soon = this.input.games.some((g) => g.status === 'pre' && Date.parse(g.date) - Date.now() < 20 * 60e3 && Date.parse(g.date) > Date.now() - 4 * 3600e3);
      const delay = this.live.active ? 60e3 : soon ? 120e3 : 15 * 60e3;
      this.liveTimer = setTimeout(tick, delay);
    };
    tick();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(this.liveTimer);
        tick();
      }
    });
  }
}

// head + (x - base), clamped, for every probability in a summary
export function shiftSummary(head, base, x) {
  const sh = (a, b, c) => Math.max(0, Math.min(1, a + (c - b)));
  const teams = {};
  for (const [id, v] of Object.entries(head.teams)) {
    const b = base.teams[id] || v;
    const c = x.teams[id] || b;
    teams[id] = { ...v, make: sh(v.make, b.make, c.make), auto: sh(v.auto, b.auto, c.auto), atLarge: sh(v.atLarge, b.atLarge, c.atLarge), opening: sh(v.opening, b.opening, c.opening), w: v.w + (c.w - b.w), l: v.l + (c.l - b.l) };
  }
  const f = head.focus;
  const fb = base.focus;
  const fx = x.focus;
  return {
    ...head,
    teams,
    focus: { ...f, make: sh(f.make, fb.make, fx.make), auto: sh(f.auto, fb.auto, fx.auto), atLarge: sh(f.atLarge, fb.atLarge, fx.atLarge), opening: sh(f.opening, fb.opening, fx.opening) },
  };
}

export const mbbApp = new MbbApp();
