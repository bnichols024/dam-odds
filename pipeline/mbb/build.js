// Build the live men's basketball snapshot: ESPN data -> ratings -> sims -> site/data/mbb/*.json
//   SIMS=20000 LEV_SIMS=3000 node pipeline/mbb/build.js
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSeason, isConfGame, isConfTourney, finishedGames, fit, ranks, bubbleRef, resumes } from './season.js';
import { polls, bpi } from './espn.js';
import { prepare, run, summarize, leverage, conditional } from '../../site/engine/mbb/sim.js';
import { resumeSummary, scoreVector } from '../../site/engine/mbb/resume.js';
import { mulberry32, gumbel } from '../../site/engine/math.js';
import { liveFraction } from '../../site/engine/mbb/espn.js';
import { SEASON, FOCUS, PAC12, START, SELECTION_SUNDAY, FIELD, OPENING_ROUND, INELIGIBLE, PAC12_BRACKET, TOURNEY_SIZE, CONF_SHORT } from './config.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '..', 'site', 'data', 'mbb');
const N_BASE = Number(process.env.SIMS || 20000);
const N_LEV = Number(process.env.LEV_SIMS || 3000);
const N_REPLAY = Number(process.env.REPLAY_SIMS || 5000);
const MAX_AGE = Number(process.env.MAX_AGE_MS ?? 5 * 60 * 1000);
const CAND_RANK = 150; // teams rated in the top 150 get full résumés in the sim (at-large range)

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const dayOfSeason = (iso) => (Date.parse(iso) - Date.UTC(SEASON - 1, 10, 1)) / 86400e3;
// Pacific calendar day of an ISO time, 'YYYY-MM-DD'
const pacificDay = (iso) => new Date(Date.parse(iso) - 8 * 3600e3).toISOString().slice(0, 10);

function sdTeamAt(model, iso) {
  const tab = model.params.sdTeamByDay;
  const d = dayOfSeason(iso);
  if (d <= tab[0].day) return tab[0].sd + (tab[0].day - d) * 0.02; // a bit wider before the first checkpoint
  for (let k = 1; k < tab.length; k++) {
    if (d <= tab[k].day) {
      const f = (d - tab[k - 1].day) / (tab[k].day - tab[k - 1].day);
      return tab[k - 1].sd + f * (tab[k].sd - tab[k - 1].sd);
    }
  }
  return tab[tab.length - 1].sd;
}

/** Engine input as of a moment (asOf = null for now). */
function buildInput({ S, model, prior, asOf = null }) {
  const { d1 } = S;
  const cutoff = asOf || '9999';
  // a game "after" the cutoff is unplayed as far as this view knows
  const view = S.games.map((g) => (g.date >= cutoff && g.status !== 'canceled' ? { ...g, status: 'pre', hs: null, as: null, spread: null } : g));
  const finished = finishedGames(view, d1);
  const priorMap = {};
  for (const id of d1.keys()) priorMap[id] = model.params.priorRegress * (prior.rating[id] ?? -6);
  const f = fit(finished, d1, { prior: priorMap, priorWeight: model.params.priorGames });
  const rk = ranks(f.rating, d1);

  // regular-season games (conference tournaments are simulated from brackets)
  const games = [];
  for (const g of view) {
    if (g.seasonType !== 2 || isConfTourney(g, d1) || !g.home || !g.away) continue;
    if (!d1.has(g.home) && !d1.has(g.away)) continue;
    if (g.date > `${SELECTION_SUNDAY.slice(0, 4)}-${SELECTION_SUNDAY.slice(4, 6)}-${SELECTION_SUNDAY.slice(6)}`) continue;
    games.push({
      id: g.id,
      date: g.date,
      home: d1.has(g.home) ? g.home : 'FCS',
      away: d1.has(g.away) ? g.away : 'FCS',
      neutral: g.neutral,
      conf: isConfGame(g, d1),
      status: g.status,
      hs: g.hs,
      as: g.as,
      frac: liveFraction(g),
      spread: g.status !== 'post' ? g.spread : null,
    });
  }
  const results = new Map();
  for (const g of view) {
    if (!isConfTourney(g, d1) || g.status !== 'post') continue;
    const c = d1.get(g.home);
    if (!results.has(c)) results.set(c, []);
    results.get(c).push({ a: g.home, b: g.away, margin: g.hs - g.as });
  }
  const teams = [...d1.keys()].map((id) => ({
    id,
    conf: d1.get(id),
    rating: +(f.rating[id] ?? -8).toFixed(3),
    eligible: !INELIGIBLE[id],
    cand: (rk[id] ?? 999) <= CAND_RANK,
  }));
  teams.push({ id: 'FCS', conf: null, rating: +f.rating.FCS.toFixed(3), eligible: false, cand: false });
  const conferences = S.confs.map((c) => ({
    id: c.id,
    short: c.short,
    teams: c.teams,
    size: TOURNEY_SIZE[c.id] || null,
    bracket: c.id === PAC12 ? PAC12_BRACKET.games : null,
    results: results.get(c.id) || [],
  }));
  const autos = S.confs.length;
  return {
    f,
    rk,
    finished,
    input: {
      season: SEASON,
      focus: FOCUS,
      asOf,
      params: {
        sdGame: model.params.sdGame,
        sdTeam: +sdTeamAt(model, asOf || new Date().toISOString()).toFixed(3),
        hfa: +f.hfa.toFixed(3),
        marginCap: model.params.marginCap,
        updateLambda: 2,
        bubbleRank: model.params.bubbleRank,
      },
      teams,
      games,
      conferences,
      selection: { weights: model.selection.weights, mean: model.selection.mean, std: model.selection.std },
      K: FIELD - autos,
      opening: OPENING_ROUND,
    },
  };
}

/** "If the season ended today": current résumés, conference leaders as auto bids, top K at-large. */
function currentOrder(S, B, model) {
  const { d1 } = S;
  const bub = bubbleRef(B.f.rating, d1, B.f.hfa, model.params.sdGame);
  const R = resumes(B.finished, d1, B.f.rating, B.rk, bub);
  // conference leaders: best conference win %, then rating
  const leaders = new Set();
  for (const c of S.confs) {
    let best = null;
    let bp = -1;
    for (const id of c.teams) {
      if (INELIGIBLE[id]) continue;
      const a = R.get(id)?.acc;
      const cg = B.finished.filter((g) => isConfGame(g, d1) && (g.home === id || g.away === id));
      const w = cg.filter((g) => (g.home === id ? g.hs > g.as : g.as > g.hs)).length;
      const p = cg.length ? w / cg.length : 0.5;
      const key = p + (B.f.rating[id] ?? 0) / 1000;
      if (a && key > bp) {
        bp = key;
        best = id;
      }
    }
    if (best) leaders.add(best);
  }
  const rows = [...R]
    .filter(([id, r]) => !INELIGIBLE[id] && r.rank <= CAND_RANK)
    .map(([id, r]) => ({ id, r, score: scoreVector(r.vec, model.selection), leader: leaders.has(id) }));
  rows.sort((a, b) => b.score - a.score);
  const K = FIELD - S.confs.length;
  // P(in) with committee noise only (no more games): Gumbel over the at-large pool
  const pool = rows.filter((x) => !x.leader);
  const rng = mulberry32(5);
  const cnt = new Float64Array(pool.length);
  const ix = pool.map((_, i) => i);
  const s = new Float64Array(pool.length);
  for (let it = 0; it < 4000; it++) {
    for (let i = 0; i < pool.length; i++) s[i] = pool[i].score + gumbel(rng());
    ix.sort((a, b) => s[b] - s[a]);
    for (let j = 0; j < K; j++) cnt[ix[j]]++;
  }
  const pToday = new Map(pool.map((x, i) => [x.id, cnt[i] / 4000]));
  let alRank = 0;
  return rows.slice(0, 110).map((x) => {
    const inAL = !x.leader ? ++alRank : null;
    return {
      id: x.id,
      score: +x.score.toFixed(3),
      leader: x.leader,
      alRank: inAL,
      pToday: x.leader ? 1 : +(pToday.get(x.id) ?? 0).toFixed(3),
      ratingRank: x.r.rank,
      ...resumeSummary(x.r.acc),
      q1w: x.r.acc.q[1],
    };
  });
}

async function main() {
  const t0 = Date.now();
  const model = JSON.parse(await readFile(join(OUT, 'model.json'), 'utf8'));
  const prior = JSON.parse(await readFile(join(OUT, 'prior.json'), 'utf8'));
  let history = [];
  try {
    history = JSON.parse(await readFile(join(OUT, 'history.json'), 'utf8'));
  } catch {
    /* first run */
  }

  log('fetching ESPN');
  const S = await loadSeason(SEASON, { from: START, to: SELECTION_SUNDAY, maxAgeMs: MAX_AGE });
  const [pollsNow, bpiNow] = await Promise.all([polls({ maxAgeMs: MAX_AGE }).catch(() => ({})), bpi({ maxAgeMs: MAX_AGE }).catch(() => ({}))]);
  const done = S.games.filter((g) => g.status === 'post').length;
  log('games', S.games.length, 'final', done, 'd1', S.d1.size, 'conferences', S.confs.length);

  // ---- now ----
  const B = buildInput({ S, model, prior });
  const ctx = prepare(B.input);
  log('engine games', ctx.G, 'candidates', ctx.cands.length, 'K', ctx.K, 'sdTeam', B.input.params.sdTeam, 'hfa', B.input.params.hfa);
  let t = Date.now();
  const res = run(ctx, { n: N_BASE, seed: 20261204, track: true });
  log(`baseline ${N_BASE} sims in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  const baseline = summarize(ctx, res);
  const F = baseline.focus;
  log(`OSU make ${(F.make * 100).toFixed(1)}% (auto ${(F.auto * 100).toFixed(1)}%, at-large ${(F.atLarge * 100).toFixed(1)}%), opening round ${(F.opening * 100).toFixed(1)}%`);

  // ---- leverage ----
  const nowIso = new Date().toISOString();
  const today = pacificDay(nowIso);
  const gameDays = [0, 1, 2].map((k) => pacificDay(new Date(Date.parse(nowIso) + k * 86400e3).toISOString()));
  const condRows = res.trace.tracked.map((gi) => {
    const id = ctx.games[gi].id;
    const h = conditional(ctx, res, { [id]: 'home' });
    const a = conditional(ctx, res, { [id]: 'away' });
    return { id, gi, day: pacificDay(ctx.games[gi].date), swing: h.make - a.make };
  });
  const isFocusOrConf = (g) => g.home === FOCUS || g.away === FOCUS || (S.d1.get(g.home) === PAC12 && S.d1.get(g.away) === PAC12);
  const open = (g) => g.status !== 'post' && g.status !== 'canceled';
  // OSU's remaining schedule: every game, paired
  const focusIds = ctx.games.filter((g) => open(g) && (g.home === FOCUS || g.away === FOCUS)).map((g) => g.id);
  t = Date.now();
  const levFocus = leverage(ctx, focusIds, { n: N_LEV, seed: 4242 });
  log(`OSU games: ${focusIds.length} in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  // Game Day: next three days, top games by conditional swing + every Pac-12 game
  const near = condRows.filter((r) => gameDays.includes(r.day));
  const nearIds = [
    ...new Set([
      ...near
        .sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing))
        .slice(0, 24)
        .map((r) => r.id),
      ...ctx.games.filter((g) => open(g) && gameDays.includes(pacificDay(g.date)) && isFocusOrConf(g) && g.home !== FOCUS && g.away !== FOCUS).map((g) => g.id),
    ]),
  ];
  t = Date.now();
  const levNear = leverage(ctx, nearIds, { n: N_LEV, seed: 4242 });
  log(`game-day leverage: ${nearIds.length} games in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  // later: biggest swings in the next 30 days that aren't OSU games
  const horizon = pacificDay(new Date(Date.parse(nowIso) + 30 * 86400e3).toISOString());
  const laterIds = condRows
    .filter((r) => !gameDays.includes(r.day) && r.day <= horizon && !focusIds.includes(r.id))
    .sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing))
    .slice(0, 16)
    .map((r) => r.id);
  t = Date.now();
  const levLater = leverage(ctx, laterIds, { n: N_LEV, seed: 4242 });
  log(`later leverage: ${laterIds.length} games in ${((Date.now() - t) / 1000).toFixed(1)}s`);

  // ---- replay: what the model said each Monday since the season started ----
  const replay = [];
  const haveReplay = new Set(history.filter((h) => h.replay).map((h) => h.t));
  for (let d = Date.UTC(SEASON - 1, 10, 9, 15); d < Date.now() - 86400e3; d += 7 * 86400e3) {
    const iso = new Date(d).toISOString();
    if (haveReplay.has(iso)) continue;
    const b = buildInput({ S, model, prior, asOf: iso });
    const c = prepare(b.input);
    const r = summarize(c, run(c, { n: N_REPLAY, seed: 99 + Math.round(d / 86400e3) % 1000 }));
    replay.push(historyEntry(r, { t: iso, replay: true, label: `Week of ${iso.slice(5, 10)}` }));
    log(`replay ${iso.slice(0, 10)}: OSU ${(r.focus.make * 100).toFixed(1)}%`);
  }
  history = [...history, ...replay].sort((a, b) => (a.t < b.t ? -1 : 1));
  const now = historyEntry(baseline, { t: nowIso, replay: false, label: 'Now' });
  now.results = done;
  const lastLive = [...history].reverse().find((h) => !h.replay);
  const changed = !lastLive || Math.abs(lastLive.osu.make - now.osu.make) > 0.002 || lastLive.t.slice(0, 10) !== now.t.slice(0, 10) || lastLive.results !== now.results;
  if (changed) history.push(now);

  // ---- metadata for the UI ----
  const meta = new Map();
  for (const g of S.games) for (const tm of [g.homeTeam, g.awayTeam]) if (tm && !meta.has(tm.id)) meta.set(tm.id, tm);
  const recs = new Map();
  for (const g of B.finished) {
    for (const [id, won, o] of [
      [g.home, g.hs > g.as, g.away],
      [g.away, g.as > g.hs, g.home],
    ]) {
      const r = recs.get(id) || { w: 0, l: 0, cw: 0, cl: 0 };
      won ? r.w++ : r.l++;
      if (isConfGame(g, S.d1)) won ? r.cw++ : r.cl++;
      recs.set(id, r);
    }
  }
  const teamsOut = {};
  for (const [id, conf] of S.d1) {
    const m = meta.get(id) || {};
    const r = recs.get(id) || { w: 0, l: 0, cw: 0, cl: 0 };
    teamsOut[id] = {
      id,
      abbr: m.abbr,
      name: m.name,
      short: m.short,
      location: m.location,
      color: m.color,
      alt: m.alt,
      conf,
      rating: +(B.f.rating[id] ?? 0).toFixed(2),
      ratingRank: B.rk[id] ?? null,
      record: `${r.w}-${r.l}`,
      confRecord: `${r.cw}-${r.cl}`,
      ap: pollsNow.ap?.[id] || null,
      apVotes: pollsNow.apVotes?.[id] || null,
      bpiRank: bpiNow[id]?.bpiRank ?? null,
      sorRank: bpiNow[id]?.sorRank ?? null,
      ineligible: INELIGIBLE[id] || null,
    };
  }
  // game details for games near today, OSU's and the Pac-12's
  const soon = pacificDay(new Date(Date.parse(nowIso) + 14 * 86400e3).toISOString());
  const past = pacificDay(new Date(Date.parse(nowIso) - 7 * 86400e3).toISOString());
  const gamesMeta = {};
  for (const g of S.games) {
    const d = pacificDay(g.date);
    const keep = (d >= past && d <= soon) || isFocusOrConf(g) || laterIds.includes(g.id);
    if (!keep) continue;
    const side = (tm) => (tm && !S.d1.has(tm.id) ? { id: tm.id, abbr: tm.abbr, name: tm.location || tm.name, color: tm.color, nonD1: true } : null);
    gamesMeta[g.id] = {
      note: g.note,
      venue: g.venue,
      tv: g.broadcast,
      odds: g.oddsText,
      status: g.statusText,
      h: side(g.homeTeam),
      a: side(g.awayTeam),
      ...(g.tourney && !isConfTourney(g, S.d1) && (!g.home || !g.away) ? { tbd: true } : {}),
    };
  }
  const conferencesOut = Object.fromEntries(S.confs.map((c) => [c.id, { id: c.id, name: c.name, short: CONF_SHORT[c.id] || c.name.replace(/ Conference$/, ''), teams: c.teams }]));

  const snapshot = {
    generatedAt: nowIso,
    season: SEASON,
    today,
    focus: FOCUS,
    sims: N_BASE,
    selectionSunday: SELECTION_SUNDAY,
    field: { size: FIELD, autos: S.confs.length, atLarge: FIELD - S.confs.length, opening: OPENING_ROUND },
    input: B.input,
    teams: teamsOut,
    conferences: conferencesOut,
    gamesMeta,
    polls: { week: pollsNow.week ?? null },
    baseline,
    now: currentOrder(S, B, model),
    leverage: {
      n: N_LEV,
      base: levFocus.base,
      focus: levFocus.games,
      near: levNear.games,
      later: levLater.games,
      days: gameDays,
      conditional: condRows.filter((r) => Math.abs(r.swing) >= 0.002).map((r) => ({ id: r.id, swing: +r.swing.toFixed(4) })),
    },
    model: {
      trainedAt: model.trainedAt,
      seasons: model.seasons,
      validation: model.validation,
      selection: { variant: model.selection.variant, lambda: model.selection.lambda, tau: model.selection.tau, weights: model.selection.weights, active: model.selection.active },
      params: model.params,
    },
  };

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'snapshot.json'), JSON.stringify(snapshot));
  await writeFile(join(OUT, 'history.json'), JSON.stringify(history));
  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

function historyEntry(sum, extra) {
  const top = Object.entries(sum.teams)
    .filter(([, v]) => v.make > 0.03 && v.make < 0.995)
    .sort((a, b) => Math.abs(a[1].make - 0.5) - Math.abs(b[1].make - 0.5))
    .slice(0, 16)
    .map(([id, v]) => [id, v.make]);
  const make = Object.fromEntries(top);
  for (const id of Object.keys(sum.conf?.seeds || {})) make[id] = sum.teams[id].make;
  return {
    ...extra,
    osu: { make: sum.focus.make, auto: sum.focus.auto, atLarge: sum.focus.atLarge, opening: sum.focus.opening },
    make,
  };
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
