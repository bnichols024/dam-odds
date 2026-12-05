// Monte Carlo season simulator for the NCAA tournament field (men's basketball).
//
// Each simulated season:
//   1. draws a "true strength" offset for every team (our ratings are estimates),
//   2. plays every unfinished game (betting line if there is one, else ratings),
//   3. moves ratings with the simulated results (like the NET would move),
//   4. seeds every conference by record (tiebreakers) and plays its tournament; the champion
//      gets the automatic bid,
//   5. rebuilds the résumé of every bubble-range team (quadrant wins, wins above bubble...)
//      against the end-of-season ratings,
//   6. scores those résumés with the selection model plus committee noise and takes the top K
//      at-large teams.
//
// The random draws happen in a fixed order, so two runs with the same seed see the same luck
// everywhere except where a result is forced. That keeps what-ifs and leverage from drowning in
// simulation noise.

import { mulberry32, normInv, normCdf, gumbel } from '../math.js';
import { orderTeams } from '../conferences.js';
import { compileBracket, standardBracket } from './bracket.js';

const STATUS = { pre: 0, in: 1, post: 2, canceled: 3 };
const SITE_H = 0;
const SITE_N = 1;
const SITE_A = 2;
const QCUT = [
  [30, 75, 160],
  [50, 100, 200],
  [75, 135, 240],
];

export function prepare(input) {
  const P = { sdGame: 9.3, sdTeam: 5, hfa: 3.3, marginCap: 25, updateLambda: 2, bubbleRank: 45, ...input.params };
  const teams = input.teams;
  const T = teams.length;
  const idx = new Map(teams.map((t, i) => [t.id, i]));
  const rating = Float64Array.from(teams, (t) => t.rating);
  const isD1 = Uint8Array.from(teams, (t) => (t.id === 'FCS' ? 0 : 1));
  const eligible = Uint8Array.from(teams, (t) => (t.eligible === false || t.id === 'FCS' ? 0 : 1));
  const isCand = Uint8Array.from(teams, (t) => (t.cand && t.eligible !== false ? 1 : 0));
  const d1List = [];
  for (let t = 0; t < T; t++) if (isD1[t]) d1List.push(t);
  const cands = [];
  for (let t = 0; t < T; t++) if (isCand[t]) cands.push(t);

  const games = [...input.games].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const G = games.length;
  const gIndex = new Map(games.map((g, i) => [g.id, i]));
  const home = new Int16Array(G);
  const away = new Int16Array(G);
  const neutral = new Uint8Array(G);
  const conf = new Uint8Array(G);
  const d1g = new Uint8Array(G);
  const status = new Uint8Array(G);
  const hs = new Float64Array(G);
  const as = new Float64Array(G);
  const frac = new Float64Array(G);
  const muBase = new Float64Array(G).fill(NaN);
  const played = new Float64Array(T);
  const remaining = new Float64Array(T);
  games.forEach((g, i) => {
    const h = idx.get(g.home);
    const a = idx.get(g.away);
    home[i] = h;
    away[i] = a;
    neutral[i] = g.neutral ? 1 : 0;
    conf[i] = g.conf ? 1 : 0;
    d1g[i] = isD1[h] && isD1[a] ? 1 : 0;
    status[i] = STATUS[g.status] ?? 0;
    hs[i] = g.hs ?? 0;
    as[i] = g.as ?? 0;
    frac[i] = g.frac ?? 1;
    if (g.spread != null && Number.isFinite(g.spread) && status[i] !== STATUS.post) muBase[i] = -g.spread;
    if (status[i] === STATUS.canceled) return;
    for (const t of [h, a]) {
      if (status[i] === STATUS.post) played[t]++;
      else remaining[t]++;
    }
  });
  const kUpd = new Float64Array(T);
  for (let t = 0; t < T; t++) kUpd[t] = isD1[t] ? 1 / (played[t] + remaining[t] + P.updateLambda) : 0.002;

  const confs = (input.conferences || []).map((c) => {
    const teamIdx = c.teams.filter((id) => idx.has(id)).map((id) => idx.get(id));
    const inConf = new Set(teamIdx);
    const confGames = [];
    for (let i = 0; i < G; i++) if (conf[i] && inConf.has(home[i]) && inConf.has(away[i]) && status[i] !== STATUS.canceled) confGames.push(i);
    const el = teamIdx.filter((t) => eligible[t]);
    const size = Math.min(c.size || el.length, el.length);
    const bracket = compileBracket(c.bracket ? { games: c.bracket } : standardBracket(size));
    const results = new Map();
    for (const r of c.results || []) {
      const x = idx.get(r.a);
      const y = idx.get(r.b);
      if (x == null || y == null) continue;
      results.set(x < y ? `${x}|${y}` : `${y}|${x}`, x < y ? r.margin : -r.margin);
    }
    const local = new Map(teamIdx.map((t, j) => [t, j]));
    return { id: c.id, short: c.short, teamIdx, local, confGames, bracket, results };
  });
  const tgMax = confs.reduce((s, c) => s + c.bracket.games.length, 0);
  // games that touch a bubble-range team's résumé
  const candGames = [];
  for (let i = 0; i < G; i++) if (d1g[i] && status[i] !== STATUS.canceled && (isCand[home[i]] || isCand[away[i]])) candGames.push(i);

  const focus = idx.get(input.focus);
  const focusConf = confs.findIndex((c) => c.teamIdx.includes(focus));

  return {
    P,
    input,
    teams,
    T,
    idx,
    rating,
    isD1,
    eligible,
    isCand,
    d1List,
    cands,
    games,
    G,
    gIndex,
    home,
    away,
    neutral,
    conf,
    d1g,
    status,
    hs,
    as,
    frac,
    muBase,
    kUpd,
    confs,
    tgMax,
    candGames: Int32Array.from(candGames),
    sel: input.selection,
    K: input.K,
    opening: input.opening || { atLarge: 12, auto: 12 },
    focus,
    focusConf,
  };
}

// Pre-game (or live) home win probability for display, same distribution the sim draws from.
export function homeWinProb(ctx, i) {
  const { P } = ctx;
  if (ctx.status[i] === STATUS.post) return ctx.hs[i] > ctx.as[i] ? 1 : 0;
  const mu = expectedMargin(ctx, i);
  if (ctx.status[i] === STATUS.in) {
    const f = Math.max(ctx.frac[i], 1e-4);
    const v = f * P.sdGame * P.sdGame + f * f * 2 * P.sdTeam * P.sdTeam;
    return normCdf((ctx.hs[i] - ctx.as[i] + f * mu) / Math.sqrt(v));
  }
  return normCdf(mu / Math.sqrt(P.sdGame * P.sdGame + 2 * P.sdTeam * P.sdTeam));
}

export function expectedMargin(ctx, i) {
  if (!Number.isNaN(ctx.muBase[i])) return ctx.muBase[i];
  return ctx.rating[ctx.home[i]] - ctx.rating[ctx.away[i]] + (ctx.neutral[i] ? 0 : ctx.P.hfa);
}

/** Games a tracked run records (bits per sim): unfinished D-I games involving a bubble-range team. */
export function defaultTracked(ctx) {
  const out = [];
  for (let i = 0; i < ctx.G; i++) {
    if (ctx.status[i] === STATUS.post || ctx.status[i] === STATUS.canceled || !ctx.d1g[i]) continue;
    if (ctx.isCand[ctx.home[i]] || ctx.isCand[ctx.away[i]]) out.push(i);
  }
  return out;
}

/**
 * @param {object} ctx from prepare()
 * @param {object} opts
 * @param {number} opts.n simulations
 * @param {number} [opts.seed]
 * @param {Record<string,'home'|'away'>} [opts.forced] game id -> forced winner
 * @param {Record<string,string>} [opts.forcedChamp] conference id -> team that wins its tournament if it plays in it
 * @param {Record<string,'win'|'lose'>} [opts.forceTeams] team wins (or loses) every remaining game
 * @param {boolean} [opts.track] keep per-sim bits for conditional queries
 */
export function run(ctx, opts = {}) {
  const n = opts.n ?? 10000;
  const seed = opts.seed ?? 20261204;
  const { P, T, G, rating, isD1, eligible, isCand, d1List, cands, home, away, neutral, conf, d1g, status, hs, as, frac, muBase, kUpd, confs, sel, K } = ctx;
  const W = sel.weights;
  const MU = sel.mean;
  const SD = sel.std;
  const focus = ctx.focus;
  const NB = P.bubbleRank;

  const forced = new Uint8Array(G);
  for (const [id, side] of Object.entries(opts.forced || {})) {
    const gi = ctx.gIndex.get(id);
    if (gi != null && status[gi] !== STATUS.post) forced[gi] = side === 'home' ? 1 : side === 'away' ? 2 : 0;
  }
  const forcedChamp = new Int16Array(confs.length).fill(-1);
  for (const [cid, tid] of Object.entries(opts.forcedChamp || {})) {
    const k = confs.findIndex((c) => c.id === cid);
    if (k >= 0 && ctx.idx.has(tid)) forcedChamp[k] = ctx.idx.get(tid);
  }
  const teamForce = new Uint8Array(T);
  for (const [tid, how] of Object.entries(opts.forceTeams || {})) if (ctx.idx.has(tid)) teamForce[ctx.idx.get(tid)] = how === 'win' ? 1 : how === 'lose' ? 2 : 0;
  const anyTeamForce = teamForce.some((x) => x);

  const tracked = opts.track ? opts.tracked || defaultTracked(ctx) : null;
  const L = tracked ? tracked.length : 0;
  const bits = tracked ? new Uint8Array(n * L) : null;
  const simFocus = tracked ? new Uint8Array(n) : null;

  // per-sim work arrays
  const e = new Float64Array(T);
  const rf = new Float64Array(T);
  const M = new Float64Array(G);
  const w = new Float64Array(T);
  const l = new Float64Array(T);
  const cw = new Float64Array(T);
  const cl = new Float64Array(T);
  const rank = new Int16Array(T);
  const order = Int16Array.from(d1List);
  const isAuto = new Uint8Array(T);
  const inField = new Uint8Array(T);
  const score = new Float64Array(T);
  // résumé accumulators (bubble-range teams only)
  const rq1 = new Float64Array(T);
  const rq12 = new Float64Array(T);
  const rbad = new Float64Array(T);
  const rwab = new Float64Array(T);
  const rsos = new Float64Array(T);
  const rn = new Float64Array(T);
  const rnc = new Float64Array(T);
  const rncN = new Float64Array(T);
  const rrnw = new Float64Array(T);
  const rl = new Float64Array(T);
  // conference tournament games this sim
  const tgH = new Int16Array(ctx.tgMax);
  const tgA = new Int16Array(ctx.tgMax);
  const tgM = new Float64Array(ctx.tgMax);
  const champs = new Int16Array(confs.length);
  const pool = [];
  const autosList = [];
  const pBub = new Float64Array(3 * T); // P(bubble team beats t) with the bubble team at home / neutral / away

  const fc = ctx.focusConf;
  const fcTeams = fc >= 0 ? confs[fc].teamIdx : [];
  const out = {
    n,
    make: new Float64Array(T),
    auto: new Float64Array(T),
    atLarge: new Float64Array(T),
    opening: new Float64Array(T),
    champ: new Float64Array(T),
    wins: new Float64Array(T),
    losses: new Float64Array(T),
    confW: new Float64Array(T),
    confL: new Float64Array(T),
    rankSum: new Float64Array(T),
    lastIn: new Float64Array(T),
    firstOut: new Float64Array(T),
    q1w: new Float64Array(T),
    wab: new Float64Array(T),
    conf: {
      seeds: Object.fromEntries(fcTeams.map((t) => [t, new Float64Array(confs[fc].teamIdx.length)])),
      reach: Object.fromEntries(fcTeams.map((t) => [t, {}])),
      finals: {},
      bids: {},
    },
    focus: { make: 0, auto: 0, atLarge: 0, opening: 0, record: {}, tourney: {}, spot: {}, blockers: {} },
  };

  const play = (i, u) => {
    if (status[i] === STATUS.post) {
      M[i] = hs[i] - as[i];
      return;
    }
    if (status[i] === STATUS.canceled) {
      M[i] = 0;
      return;
    }
    const h = home[i];
    const a = away[i];
    let mu = Number.isNaN(muBase[i]) ? rating[h] - rating[a] + (neutral[i] ? 0 : P.hfa) : muBase[i];
    mu += e[h] - e[a];
    let base = mu;
    let scale = P.sdGame;
    if (status[i] === STATUS.in) {
      const f = Math.max(frac[i], 1e-4);
      base = hs[i] - as[i] + f * mu;
      scale = P.sdGame * Math.sqrt(f);
    }
    M[i] = draw(base, scale, u, forced[i] || teamForced(h, a));
  };
  const teamForced = (h, a) => {
    if (!anyTeamForce) return 0;
    const th = teamForce[h];
    const ta = teamForce[a];
    if (th === 1 && ta !== 1) return 1;
    if (ta === 1 && th !== 1) return 2;
    if (th === 2 && ta !== 2) return 2;
    if (ta === 2 && th !== 2) return 1;
    return 0;
  };

  const addSide = (t, o, won, site, isConf) => {
    rn[t]++;
    rsos[t] += rf[o];
    if (!isConf) {
      rnc[t] += rf[o];
      rncN[t]++;
    }
    const c = QCUT[site];
    const r = rank[o];
    const q = r <= c[0] ? 1 : r <= c[1] ? 2 : r <= c[2] ? 3 : 4;
    const pB = pBub[site * T + o];
    if (won) {
      if (q === 1) rq1[t]++;
      if (q <= 2) rq12[t]++;
      if (site !== SITE_H) rrnw[t]++;
      rwab[t] += 1 - pB;
    } else {
      rl[t]++;
      if (q >= 3) rbad[t]++;
      rwab[t] -= pB;
    }
  };

  for (let s = 0; s < n; s++) {
    const rng = mulberry32((seed + s * 7919) >>> 0);
    for (let t = 0; t < T; t++) e[t] = isD1[t] ? P.sdTeam * normInv(rng()) : 0 * rng();

    // 1. regular season; 2. ratings move with the simulated results
    w.fill(0);
    l.fill(0);
    rf.set(rating);
    for (let i = 0; i < G; i++) {
      play(i, rng());
      const st = status[i];
      if (st === STATUS.canceled) continue;
      const h = home[i];
      const a = away[i];
      if (M[i] > 0) {
        w[h]++;
        l[a]++;
      } else {
        w[a]++;
        l[h]++;
      }
      if (st === STATUS.post) continue;
      const m = M[i] > P.marginCap ? P.marginCap : M[i] < -P.marginCap ? -P.marginCap : M[i];
      const resid = m - (rating[h] - rating[a] + (neutral[i] ? 0 : P.hfa));
      rf[h] += resid * kUpd[h];
      rf[a] -= resid * kUpd[a];
    }

    // 3. conference standings and tournaments
    isAuto.fill(0);
    let tgN = 0;
    autosList.length = 0;
    for (let k = 0; k < confs.length; k++) {
      const c = confs[k];
      for (const t of c.teamIdx) {
        cw[t] = 0;
        cl[t] = 0;
      }
      for (const i of c.confGames) {
        if (M[i] > 0) {
          cw[home[i]]++;
          cl[away[i]]++;
        } else {
          cw[away[i]]++;
          cl[home[i]]++;
        }
      }
      const seeds = k === fc ? seedConference(c, cw, cl, M, home, away, eligible, rf) : quickSeeds(c, cw, cl, eligible, rf);
      const bg = c.bracket.games;
      const winners = new Int16Array(bg.length);
      const losers = new Int16Array(bg.length);
      const seedOf = (t) => seeds.indexOf(t);
      const slot = (sl) => {
        if (sl[0] === 0) return seeds[sl[1]] ?? -1;
        if (sl[0] === 1) return winners[sl[1]];
        const x = winners[sl[1]];
        const y = winners[sl[2]];
        const xWorse = seedOf(x) > seedOf(y);
        if (sl[0] === 2) return xWorse ? x : y;
        return xWorse ? y : x;
      };
      let champ = seeds[0] ?? -1;
      for (let j = 0; j < bg.length; j++) {
        const u = rng();
        const A = slot(bg[j].a);
        const B = slot(bg[j].b);
        if (A < 0 || B < 0) {
          winners[j] = A < 0 ? B : A;
          losers[j] = -1;
          continue;
        }
        const key = c.results.size ? (A < B ? `${A}|${B}` : `${B}|${A}`) : '';
        let m;
        if (c.results.size && c.results.has(key)) {
          const r = c.results.get(key);
          m = A < B ? r : -r;
        } else {
          let f = 0;
          if (forcedChamp[k] === A) f = 1;
          else if (forcedChamp[k] === B) f = 2;
          else f = teamForced(A, B);
          m = draw(rating[A] + e[A] - rating[B] - e[B], P.sdGame, u, f);
        }
        winners[j] = m > 0 ? A : B;
        losers[j] = m > 0 ? B : A;
        tgH[tgN] = A;
        tgA[tgN] = B;
        tgM[tgN] = m;
        tgN++;
        if (m > 0) w[A]++, l[B]++;
        else w[B]++, l[A]++;
        if (k === fc) {
          const lo = losers[j];
          const rec = out.conf.reach[lo];
          if (rec) rec[bg[j].round] = (rec[bg[j].round] || 0) + 1;
        }
      }
      if (bg.length) champ = winners[bg.length - 1];
      champs[k] = champ;
      if (champ >= 0) {
        isAuto[champ] = 1;
        autosList.push(champ);
      }
      if (k === fc) {
        if (champ >= 0) {
          const rec = out.conf.reach[champ];
          if (rec) rec.Champion = (rec.Champion || 0) + 1;
        }
        seeds.forEach((t, j) => {
          const arr = out.conf.seeds[t];
          if (arr) arr[j]++;
        });
        if (bg.length) {
          const last = bg.length - 1;
          const key = `${ctx.teams[tgH[tgN - 1]].id}|${ctx.teams[tgA[tgN - 1]].id}`;
          const rec = out.conf.finals[key] || (out.conf.finals[key] = { n: 0, aWins: 0 });
          rec.n++;
          if (winners[last] === tgH[tgN - 1]) rec.aWins++;
        }
      }
      for (const t of c.teamIdx) {
        out.confW[t] += cw[t];
        out.confL[t] += cl[t];
      }
    }

    // 4. end-of-season ranks and the bubble reference team
    order.sort((x, y) => rf[y] - rf[x]);
    for (let j = 0; j < order.length; j++) rank[order[j]] = j + 1;
    const rb = rf[order[Math.min(order.length - 1, NB - 1)]];
    for (const t of d1List) {
      const d = rb - rf[t];
      pBub[t] = normCdf((d + P.hfa) / P.sdGame);
      pBub[T + t] = normCdf(d / P.sdGame);
      pBub[2 * T + t] = normCdf((d - P.hfa) / P.sdGame);
    }

    // 5. résumés for bubble-range teams
    for (const t of cands) {
      rq1[t] = rq12[t] = rbad[t] = rwab[t] = rsos[t] = rn[t] = rnc[t] = rncN[t] = rrnw[t] = rl[t] = 0;
    }
    const CG = ctx.candGames;
    for (let k = 0; k < CG.length; k++) {
      const i = CG[k];
      const h = home[i];
      const a = away[i];
      const hw = M[i] > 0;
      if (isCand[h]) addSide(h, a, hw, neutral[i] ? SITE_N : SITE_H, conf[i]);
      if (isCand[a]) addSide(a, h, !hw, neutral[i] ? SITE_N : SITE_A, conf[i]);
    }
    for (let j = 0; j < tgN; j++) {
      const h = tgH[j];
      const a = tgA[j];
      const hw = tgM[j] > 0;
      if (isCand[h]) addSide(h, a, hw, SITE_N, 1);
      if (isCand[a]) addSide(a, h, !hw, SITE_N, 1);
    }

    // 6. selection: score + committee noise, top K at-large
    pool.length = 0;
    for (const t of cands) {
      const x0 = rf[t];
      const x1 = rq1[t];
      const x2 = rq12[t];
      const x3 = rbad[t];
      const x4 = rwab[t];
      const x5 = rn[t] ? rsos[t] / rn[t] : 0;
      const x6 = rncN[t] ? rnc[t] / rncN[t] : 0;
      const x7 = rrnw[t];
      const x8 = rl[t];
      score[t] =
        (W[0] * (x0 - MU[0])) / SD[0] +
        (W[1] * (x1 - MU[1])) / SD[1] +
        (W[2] * (x2 - MU[2])) / SD[2] +
        (W[3] * (x3 - MU[3])) / SD[3] +
        (W[4] * (x4 - MU[4])) / SD[4] +
        (W[5] * (x5 - MU[5])) / SD[5] +
        (W[6] * (x6 - MU[6])) / SD[6] +
        (W[7] * (x7 - MU[7])) / SD[7] +
        (W[8] * (x8 - MU[8])) / SD[8] +
        gumbel(rng());
      if (!isAuto[t]) pool.push(t);
    }
    pool.sort((x, y) => score[y] - score[x]);
    inField.fill(0);
    for (const t of autosList) inField[t] = 1;
    const kk = Math.min(K, pool.length);
    for (let j = 0; j < kk; j++) inField[pool[j]] = 1;
    // Opening Round: the 12 lowest at-large teams and the 12 lowest automatic qualifiers
    const openAL = ctx.opening.atLarge;
    const autoScore = (t) => (isCand[t] ? score[t] : -1e6 + rf[t]);
    autosList.sort((x, y) => autoScore(x) - autoScore(y));
    const openAuto = new Set(autosList.slice(0, ctx.opening.auto));

    // tallies
    for (let t = 0; t < T; t++) {
      if (!isD1[t]) continue;
      out.wins[t] += w[t];
      out.losses[t] += l[t];
      out.rankSum[t] += rank[t];
    }
    for (const t of cands) {
      out.q1w[t] += rq1[t];
      out.wab[t] += rwab[t];
    }
    for (const t of autosList) {
      out.make[t]++;
      out.auto[t]++;
      out.champ[t]++;
      if (openAuto.has(t)) out.opening[t]++;
    }
    for (let j = 0; j < kk; j++) {
      const t = pool[j];
      out.make[t]++;
      out.atLarge[t]++;
      if (j >= kk - openAL) out.opening[t]++;
      if (j >= kk - 4) out.lastIn[t]++;
    }
    for (let j = kk; j < Math.min(pool.length, kk + 4); j++) out.firstOut[pool[j]]++;
    if (fc >= 0) {
      let b = 0;
      for (const t of confs[fc].teamIdx) if (inField[t]) b++;
      out.conf.bids[b] = (out.conf.bids[b] || 0) + 1;
    }

    if (focus != null) {
      const F = out.focus;
      const made = inField[focus] === 1;
      if (made) F.make++;
      if (isAuto[focus]) F.auto++;
      else if (made) F.atLarge++;
      const opened = made && (isAuto[focus] ? openAuto.has(focus) : pool.indexOf(focus) >= kk - openAL);
      if (opened) F.opening++;
      // regular-season record (before the conference tournament)
      let tw = 0;
      let tl = 0;
      for (let j = 0; j < tgN; j++) {
        if (tgH[j] === focus) tgM[j] > 0 ? tw++ : tl++;
        else if (tgA[j] === focus) tgM[j] < 0 ? tw++ : tl++;
      }
      const rec = `${w[focus] - tw}-${l[focus] - tl}`;
      const R = F.record[rec] || (F.record[rec] = { n: 0, make: 0, auto: 0 });
      R.n++;
      if (made) R.make++;
      if (isAuto[focus]) R.auto++;
      const tk = isAuto[focus] ? 'Champion' : `Won ${tw}`;
      const TR = F.tourney[tk] || (F.tourney[tk] = { n: 0, make: 0 });
      TR.n++;
      if (made) TR.make++;
      // where the focus team landed relative to the cut line (at-large pool)
      if (!isAuto[focus] && isCand[focus]) {
        const pos = pool.indexOf(focus) - kk; // <0 in, >=0 out
        const key = pos < -openAL ? 'safe' : pos < 0 ? 'opening' : pos < 4 ? 'firstOut' : pos < 12 ? 'nextOut' : 'farOut';
        F.spot[key] = (F.spot[key] || 0) + 1;
        if (!made) for (let j = Math.max(0, kk - 4); j < kk; j++) {
          const id = ctx.teams[pool[j]].id;
          F.blockers[id] = (F.blockers[id] || 0) + 1;
        }
      }
      if (bits) {
        simFocus[s] = made ? 1 : 0;
        const base = s * L;
        for (let k = 0; k < L; k++) bits[base + k] = M[tracked[k]] > 0 ? 1 : 0;
      }
    }
  }

  if (bits) out.trace = { tracked, bits, focus: simFocus };
  return out;
}

// Conference seeds: eligible teams by conference win %, head-to-head, then rating.
function seedConference(c, cw, cl, M, home, away, eligible, rf) {
  const el = c.teamIdx.filter((t) => eligible[t]);
  const pct = (t) => (cw[t] + cl[t] ? cw[t] / (cw[t] + cl[t]) : 0);
  const k = c.teamIdx.length;
  let hw = null;
  let hg = null;
  const h2h = (x, y) => {
    if (!hw) {
      hw = new Uint8Array(k * k);
      hg = new Uint8Array(k * k);
      for (const i of c.confGames) {
        const lh = c.local.get(home[i]);
        const la = c.local.get(away[i]);
        hg[lh * k + la]++;
        hg[la * k + lh]++;
        if (M[i] > 0) hw[lh * k + la]++;
        else hw[la * k + lh]++;
      }
    }
    const lx = c.local.get(x);
    const ly = c.local.get(y);
    return { wins: hw[lx * k + ly], games: hg[lx * k + ly] };
  };
  return orderTeams(el, pct, h2h, (t) => rf[t]);
}

// Other leagues: conference win %, then rating (their seeding only moves their own auto bid).
function quickSeeds(c, cw, cl, eligible, rf) {
  const el = c.teamIdx.filter((t) => eligible[t]);
  const key = (t) => (cw[t] + cl[t] ? cw[t] / (cw[t] + cl[t]) : 0) * 1000 + rf[t];
  return el.sort((x, y) => key(y) - key(x));
}

// One margin draw, optionally forced to a winner (1 home/A, 2 away/B) by truncating the normal.
function draw(base, scale, u, f) {
  if (f === 1) {
    const lo = normCdf(-base / scale);
    u = lo + u * (1 - lo);
  } else if (f === 2) {
    u *= normCdf(-base / scale);
  }
  let m = base + scale * normInv(u);
  if (f === 1 && m <= 0) m = 0.5;
  if (f === 2 && m >= 0) m = -0.5;
  if (m === 0) m = u < 0.5 ? -0.5 : 0.5;
  return m;
}

// Per-team summary in plain objects (for JSON/UI).
export function summarize(ctx, res) {
  const n = res.n;
  const r4 = (x) => +x.toFixed(4);
  const teams = {};
  for (const t of ctx.d1List) {
    const id = ctx.teams[t].id;
    const row = {
      make: r4(res.make[t] / n),
      auto: r4(res.auto[t] / n),
      atLarge: r4(res.atLarge[t] / n),
      opening: r4(res.opening[t] / n),
      w: +(res.wins[t] / n).toFixed(2),
      l: +(res.losses[t] / n).toFixed(2),
      cw: +(res.confW[t] / n).toFixed(2),
      cl: +(res.confL[t] / n).toFixed(2),
      rank: +(res.rankSum[t] / n).toFixed(1),
    };
    if (ctx.isCand[t]) {
      row.lastIn = r4(res.lastIn[t] / n);
      row.firstOut = r4(res.firstOut[t] / n);
      row.q1w = +(res.q1w[t] / n).toFixed(2);
      row.wab = +(res.wab[t] / n).toFixed(2);
    }
    teams[id] = row;
  }
  const fc = ctx.focusConf;
  let conf = null;
  if (fc >= 0) {
    const c = ctx.confs[fc];
    conf = {
      id: c.id,
      seeds: Object.fromEntries(c.teamIdx.map((t) => [ctx.teams[t].id, Array.from(res.conf.seeds[t], (x) => r4(x / n))])),
      reach: Object.fromEntries(
        c.teamIdx.map((t) => [ctx.teams[t].id, Object.fromEntries(Object.entries(res.conf.reach[t]).map(([k, v]) => [k, r4(v / n)]))])
      ),
      finals: Object.entries(res.conf.finals)
        .sort((a, b) => b[1].n - a[1].n)
        .slice(0, 10)
        .map(([k, v]) => {
          const [a, b] = k.split('|');
          return { a, b, share: r4(v.n / n), aWin: r4(v.aWins / v.n) };
        }),
      bids: Object.fromEntries(Object.entries(res.conf.bids).map(([k, v]) => [k, r4(v / n)])),
      rounds: [...new Set(c.bracket.games.map((g) => g.round))],
    };
  }
  const F = res.focus;
  const recSort = (a, b) => Number(b[0].split('-')[0]) - Number(a[0].split('-')[0]);
  return {
    n,
    teams,
    conf,
    focus: {
      make: r4(F.make / n),
      auto: r4(F.auto / n),
      atLarge: r4(F.atLarge / n),
      opening: r4(F.opening / n),
      record: Object.fromEntries(
        Object.entries(F.record)
          .sort(recSort)
          .map(([k, v]) => [k, { share: r4(v.n / n), make: r4(v.make / v.n), auto: r4(v.auto / v.n) }])
      ),
      tourney: Object.fromEntries(Object.entries(F.tourney).map(([k, v]) => [k, { share: r4(v.n / n), make: r4(v.make / v.n) }])),
      spot: Object.fromEntries(Object.entries(F.spot).map(([k, v]) => [k, r4(v / n)])),
      blockers: Object.fromEntries(
        Object.entries(F.blockers)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 15)
          .map(([k, v]) => [k, r4(v / n)])
      ),
    },
  };
}

/**
 * Leverage of single games on the focus team's odds. Same seed for both forced runs, so the
 * difference is the game's effect, not noise.
 */
export function leverage(ctx, gameIds, { n = 3000, seed = 777, onProgress, extra = {} } = {}) {
  const base = run(ctx, { ...extra, n, seed }).focus.make / n;
  const out = [];
  gameIds.forEach((id, k) => {
    const ifHome = run(ctx, { ...extra, n, seed, forced: { ...(extra.forced || {}), [id]: 'home' } }).focus.make / n;
    const ifAway = run(ctx, { ...extra, n, seed, forced: { ...(extra.forced || {}), [id]: 'away' } }).focus.make / n;
    out.push({ id, ifHome, ifAway, swing: ifHome - ifAway });
    if (onProgress) onProgress((k + 1) / gameIds.length);
  });
  return { base, games: out };
}

// Conditional odds from a tracked run: P(focus makes it | these results).
export function conditional(ctx, res, conditions) {
  const tr = res.trace;
  if (!tr) throw new Error('run with track:true');
  const pos = new Map(tr.tracked.map((g, k) => [ctx.games[g].id, k]));
  const conds = Object.entries(conditions)
    .filter(([id]) => pos.has(id))
    .map(([id, side]) => [pos.get(id), side === 'home' ? 1 : 0]);
  const L = tr.tracked.length;
  let n = 0;
  let b = 0;
  for (let s = 0; s < res.n; s++) {
    let ok = true;
    for (const [k, v] of conds) if (tr.bits[s * L + k] !== v) ok = false;
    if (!ok) continue;
    n++;
    b += tr.focus[s];
  }
  return { n, share: n / res.n, make: n ? b / n : 0 };
}
