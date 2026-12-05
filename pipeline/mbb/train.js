// Fit the men's basketball model on past seasons:
//   1. game noise: sdGame (in-sample) and sdTeam by point in the season (out of sample), plus the
//      preseason prior settings
//   2. the selection model: pairwise logistic on at-large picks, NET era (2019, 2021-2026),
//      feature set and penalty picked by leave-one-season-out, then a temperature for the
//      committee noise picked the same way
// Writes site/data/mbb/model.json, history-seasons.json and prior.json.
//   node pipeline/mbb/train.js
import { writeFile, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSeason, finishedGames, fit, ranks, bubbleRef, resumes, selections } from './season.js';
import { FEATURES, SIGNS, scoreVector } from '../../site/engine/mbb/resume.js';
import { fitPairwise } from '../../site/engine/committee.js';
import { mulberry32, gumbel, mean, sd, normCdf } from '../../site/engine/math.js';
import { TRAIN_SEASONS, PARAMS, HIST_INELIGIBLE } from './config.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', '..', 'site', 'data', 'mbb');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// Selection Sunday (approx.): the day after the last regular-season (type 2) game.
const lastRegDate = (games) => games.filter((g) => g.seasonType === 2 && g.status === 'post').reduce((m, g) => (g.date > m ? g.date : m), '');

// Days since Nov 1 of the season's first year.
const dayOf = (season, iso) => Math.round((Date.parse(iso) - Date.UTC(season - 1, 10, 1)) / 86400e3);
const dateAt = (season, day) => new Date(Date.UTC(season - 1, 10, 1) + day * 86400e3).toISOString();
const CHECKPOINTS = [20, 34, 50, 62, 80, 100, 120]; // Nov 21, Dec 5, Dec 21, Jan 2, Jan 20, Feb 9, Mar 1

// ---- fitting the selection model (sign-constrained, on an active subset) ----
function fitConstrained(pairs, mu, sdv, lambda, active) {
  let act = [...active];
  for (;;) {
    const f = fitPairwise(pairs, mu, sdv, lambda, act);
    let worst = -1;
    let mag = 0;
    f.weights.forEach((w, k) => {
      if (act[k] && w * SIGNS[k] < 0 && Math.abs(w) > mag) {
        worst = k;
        mag = Math.abs(w);
      }
    });
    if (worst < 0) return { ...f, weights: f.weights.map((w, k) => (act[k] ? w : 0)), active: act };
    act = act.map((a, k) => (k === worst ? false : a));
  }
}

const VARIANTS = {
  full: FEATURES.map(() => true),
  sheet: FEATURES.map((f) => ['rating', 'q1w', 'q12w', 'badL', 'wab', 'ncsos'].includes(f)),
  lean: FEATURES.map((f) => ['rating', 'q1w', 'badL', 'wab'].includes(f)),
  ratingWab: FEATURES.map((f) => ['rating', 'wab'].includes(f)),
  results: FEATURES.map((f) => f !== 'rating'),
};
const LAMBDAS = [0.3, 1, 3, 10];
const TEMPS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.8];

function pairsFor(S) {
  const out = [];
  const ins = S.cands.filter((c) => c.in);
  const outs = S.cands.filter((c) => !c.in);
  for (const a of ins) for (const b of outs) out.push({ hi: a.vec, lo: b.vec, weight: 1 });
  return out;
}

function pickTop(S, model, k) {
  const sc = S.cands.map((c) => ({ c, s: scoreVector(c.vec, model) })).sort((a, b) => b.s - a.s);
  return sc.slice(0, k).map((x) => x.c.id);
}

// P(in) per candidate with Gumbel committee noise at temperature tau.
function pIn(S, model, tau, n = 2000, seed = 7) {
  const rng = mulberry32(seed);
  const base = S.cands.map((c) => scoreVector(c.vec, model) / tau);
  const cnt = new Float64Array(base.length);
  const idx = base.map((_, i) => i);
  const s = new Float64Array(base.length);
  for (let r = 0; r < n; r++) {
    for (let i = 0; i < base.length; i++) s[i] = base[i] + gumbel(rng());
    idx.sort((a, b) => s[b] - s[a]);
    for (let j = 0; j < S.K; j++) cnt[idx[j]]++;
  }
  return Array.from(cnt, (x) => x / n);
}

async function main() {
  const t0 = Date.now();
  // ---- load every season (2018 and 2020 only as priors) ----
  const years = [...new Set([TRAIN_SEASONS[0] - 1, ...TRAIN_SEASONS.flatMap((y) => [y - 1, y])])].sort();
  const data = new Map();
  for (const y of years) {
    data.set(y, await loadSeason(y));
    log('loaded', y, data.get(y).games.length, 'games');
  }

  // final (selection-day) ratings per season, each with the previous season as its prior
  const finals = new Map();
  const finalFit = (y, regress, pg) => {
    const S = data.get(y);
    const cut = lastRegDate(S.games);
    const games = finishedGames(S.games, S.d1, { before: new Date(Date.parse(cut) + 86400e3).toISOString() });
    const prev = finals.get(y - 1);
    const prior = {};
    if (prev) for (const id of S.d1.keys()) prior[id] = regress * (prev.rating[id] ?? -6);
    return { f: fit(games, S.d1, { prior, priorWeight: prev ? pg : 0 }), games, cut };
  };
  for (const y of years) finals.set(y, finalFit(y, PARAMS.priorRegress, PARAMS.priorGames).f);

  // ---- 1. game noise and prior settings ----
  // Out-of-sample residuals at each checkpoint, for a small grid of prior settings.
  const oos = (regress, pg, day) => {
    const res = [];
    for (const y of TRAIN_SEASONS) {
      const S = data.get(y);
      const cp = dateAt(y, day);
      const end = lastRegDate(S.games);
      const before = finishedGames(S.games, S.d1, { before: cp });
      const prev = finals.get(y - 1);
      const prior = {};
      if (prev) for (const id of S.d1.keys()) prior[id] = regress * (prev.rating[id] ?? -6);
      const f = fit(before, S.d1, { prior, priorWeight: pg });
      for (const g of finishedGames(S.games, S.d1)) {
        if (g.date < cp || g.date > end) continue;
        if (!S.d1.has(g.home) || !S.d1.has(g.away)) continue;
        if (f.rating[g.home] == null || f.rating[g.away] == null) continue;
        const pred = f.rating[g.home] - f.rating[g.away] + (g.neutral ? 0 : f.hfa);
        const r = g.hs - g.as - pred;
        res.push(Object.assign(new Number(r), { pred, won: g.hs > g.as }));
      }
    }
    return res;
  };
  let bestPrior = null;
  for (const regress of [0.4, 0.6, 0.75]) {
    for (const pg of [2, 4, 8]) {
      const r = oos(regress, pg, 34);
      const rmse = Math.sqrt(mean(r.map((x) => +x * +x)));
      log(`prior regress ${regress} games ${pg}: Dec 5 out-of-sample RMSE ${rmse.toFixed(3)}`);
      if (!bestPrior || rmse < bestPrior.rmse) bestPrior = { regress, pg, rmse };
    }
  }
  // Game-to-game noise: in-sample residual sd at season's end, inflated for the degrees of
  // freedom the fit used. Rating error by date: the total sd that best predicts who WINS
  // out of sample (win/loss log-likelihood; margins have heavy tails), minus the game noise.
  const sdGame = mean(
    TRAIN_SEASONS.map((y) => {
      const S = data.get(y);
      const nG = finishedGames(S.games, S.d1).length;
      return finals.get(y).residualSd / Math.sqrt(1 - S.d1.size / nG);
    })
  );
  const sdTeamByDay = CHECKPOINTS.map((day) => {
    const r = oos(bestPrior.regress, bestPrior.pg, day);
    let best = null;
    for (let sig = 8; sig <= 18; sig += 0.1) {
      let ll = 0;
      for (const x of r) {
        const p = Math.min(1 - 1e-9, Math.max(1e-9, normCdf(x.pred / sig)));
        ll += x.won ? Math.log(p) : Math.log(1 - p);
      }
      if (!best || ll > best.ll) best = { sig, ll };
    }
    const v = best.sig * best.sig;
    return {
      day,
      sd: +Math.sqrt(Math.max(0.25, (v - sdGame * sdGame) / 2)).toFixed(3),
      sigWin: +best.sig.toFixed(2),
      rmse: +Math.sqrt(mean(r.map((x) => +x * +x))).toFixed(3),
      n: r.length,
    };
  });
  log('sdGame', sdGame.toFixed(3), 'sdTeam by day', sdTeamByDay.map((x) => `${x.day}:${x.sd} (win sd ${x.sigWin}, rmse ${x.rmse})`).join(' '));
  // refit finals with the chosen prior
  finals.clear();
  for (const y of years) finals.set(y, finalFit(y, bestPrior.regress, bestPrior.pg).f);

  // ---- 2. selection data per season ----
  const seasons = [];
  for (const y of TRAIN_SEASONS) {
    const S = data.get(y);
    const f = finals.get(y);
    const rk = ranks(f.rating, S.d1);
    const bub = bubbleRef(f.rating, S.d1, f.hfa, sdGame);
    const cut = lastRegDate(S.games);
    const games = finishedGames(S.games, S.d1, { before: new Date(Date.parse(cut) + 86400e3).toISOString() });
    const R = resumes(games, S.d1, f.rating, rk, bub);
    const sel = selections(S.games, S.d1);
    if (sel.notes.length) log(y, 'notes', sel.notes.filter((n) => !/not in field/.test(n)));
    const autoIds = new Set(sel.autos.values());
    const names = new Map();
    for (const g of S.games) for (const t of [g.homeTeam, g.awayTeam]) if (t) names.set(t.id, t.short || t.name);
    const cands = [];
    for (const [id, r] of R) {
      if (autoIds.has(id) || HIST_INELIGIBLE[y]?.includes(id)) continue;
      const isIn = sel.atLarge.has(id);
      if (!isIn && r.rank > 120) continue;
      cands.push({ id, name: names.get(id) || id, vec: r.vec, in: isIn, rank: r.rank, summary: r.acc });
    }
    const K = sel.atLarge.size;
    seasons.push({ season: y, K, cands, autos: autoIds.size });
    log(y, `K=${K} autos=${autoIds.size} candidates=${cands.length}`);
  }

  // standardization over all candidates
  const allVec = seasons.flatMap((s) => s.cands.map((c) => c.vec));
  const mu = FEATURES.map((_, k) => mean(allVec.map((v) => v[k])));
  const sdv = FEATURES.map((_, k) => sd(allVec.map((v) => v[k])) || 1);

  // ---- leave-one-season-out over variants and penalties ----
  const evalLoso = (variant, lambda) => {
    let hits = 0;
    let ll = 0;
    let np = 0;
    const per = [];
    for (const test of seasons) {
      const train = seasons.filter((s) => s !== test).flatMap(pairsFor);
      const m = fitConstrained(train, mu, sdv, lambda, VARIANTS[variant]);
      const model = { weights: m.weights, mean: mu, std: sdv };
      const picked = new Set(pickTop(test, model, test.K));
      const h = test.cands.filter((c) => c.in && picked.has(c.id)).length;
      hits += h;
      per.push(h);
      for (const p of pairsFor(test)) {
        const z = scoreVector(p.hi, model) - scoreVector(p.lo, model);
        ll += Math.log(1 / (1 + Math.exp(-z)));
        np++;
      }
    }
    return { variant, lambda, hits, per, logLoss: -ll / np };
  };
  const grid = [];
  for (const v of Object.keys(VARIANTS)) for (const l of LAMBDAS) grid.push(evalLoso(v, l));
  grid.sort((a, b) => b.hits - a.hits || a.logLoss - b.logLoss);
  for (const g of grid.slice(0, 8)) log(`  ${g.variant} λ=${g.lambda}: ${g.hits} hits [${g.per.join(' ')}] logLoss ${g.logLoss.toFixed(4)}`);
  const best = grid[0];

  // baseline: top K by rating
  const baseHits = seasons.map((s) => {
    const top = new Set([...s.cands].sort((a, b) => b.vec[0] - a.vec[0]).slice(0, s.K).map((c) => c.id));
    return s.cands.filter((c) => c.in && top.has(c.id)).length;
  });
  const wabHits = seasons.map((s) => {
    const top = new Set([...s.cands].sort((a, b) => b.vec[4] - a.vec[4]).slice(0, s.K).map((c) => c.id));
    return s.cands.filter((c) => c.in && top.has(c.id)).length;
  });
  log(`best ${best.variant} λ=${best.lambda}: ${best.hits}/${seasons.reduce((a, s) => a + s.K, 0)}; rating-only baseline ${baseHits.reduce((a, b) => a + b, 0)} [${baseHits.join(' ')}]; WAB-only ${wabHits.reduce((a, b) => a + b, 0)} [${wabHits.join(' ')}]`);

  // ---- temperature: calibrate the committee noise, leave-one-season-out ----
  const temps = TEMPS.map((tau) => {
    let ll = 0;
    let n = 0;
    let brier = 0;
    for (const test of seasons) {
      const train = seasons.filter((s) => s !== test).flatMap(pairsFor);
      const m = fitConstrained(train, mu, sdv, best.lambda, VARIANTS[best.variant]);
      const p = pIn(test, { weights: m.weights, mean: mu, std: sdv }, tau, 1500);
      test.cands.forEach((c, i) => {
        const q = Math.min(1 - 1e-4, Math.max(1e-4, p[i]));
        ll += c.in ? Math.log(q) : Math.log(1 - q);
        brier += (p[i] - (c.in ? 1 : 0)) ** 2;
        n++;
      });
    }
    return { tau, logLoss: -ll / n, brier: brier / n };
  });
  temps.sort((a, b) => a.logLoss - b.logLoss);
  log('temperatures', temps.map((t) => `${t.tau}:${t.logLoss.toFixed(4)}`).join(' '));
  const tau = temps[0].tau;

  // ---- final fit on all seasons; weights divided by tau so the sim adds plain Gumbel noise ----
  const all = seasons.flatMap(pairsFor);
  const m = fitConstrained(all, mu, sdv, best.lambda, VARIANTS[best.variant]);
  const weights = m.weights.map((w) => +(w / tau).toFixed(5));
  const model = { weights, mean: mu.map((x) => +x.toFixed(5)), std: sdv.map((x) => +x.toFixed(5)) };
  log('weights', FEATURES.map((f, k) => `${f}:${weights[k]}`).join(' '));

  // backtest table: held-out picks and P(in) for teams near each cut line
  const historySeasons = [];
  for (const test of seasons) {
    const train = seasons.filter((s) => s !== test).flatMap(pairsFor);
    const mm = fitConstrained(train, mu, sdv, best.lambda, VARIANTS[best.variant]);
    const held = { weights: mm.weights.map((w) => w / tau), mean: mu, std: sdv };
    const p = pIn(test, held, 1, 3000, 11);
    const sc = test.cands.map((c, i) => ({ c, s: scoreVector(c.vec, held), p: p[i] })).sort((a, b) => b.s - a.s);
    const picked = new Set(sc.slice(0, test.K).map((x) => x.c.id));
    const hits = test.cands.filter((c) => c.in && picked.has(c.id)).length;
    const near = sc.slice(Math.max(0, test.K - 8), test.K + 8).map((x, j) => ({
      id: x.c.id,
      name: x.c.name,
      modelRank: Math.max(0, test.K - 8) + j + 1,
      ratingRank: x.c.rank,
      in: x.c.in,
      p: +x.p.toFixed(3),
      record: `${x.c.summary.w}-${x.c.summary.l}`,
      q1: `${x.c.summary.q[1]}-${x.c.summary.ql[1]}`,
      wab: +x.c.summary.wab.toFixed(1),
    }));
    historySeasons.push({
      season: test.season,
      K: test.K,
      hits,
      baseline: baseHits[seasons.indexOf(test)],
      missed: sc.filter((x) => x.c.in && !picked.has(x.c.id)).map((x) => x.c.name),
      wrong: sc.filter((x) => !x.c.in && picked.has(x.c.id)).map((x) => x.c.name),
      near,
    });
    log(`${test.season}: ${hits}/${test.K} (rating-only ${baseHits[seasons.indexOf(test)]}) missed ${historySeasons.at(-1).missed.join(', ')} | picked instead ${historySeasons.at(-1).wrong.join(', ')}`);
  }

  // prior for the live season: last finished season's final ratings
  const lastY = TRAIN_SEASONS[TRAIN_SEASONS.length - 1];
  const prior = { season: lastY, rating: Object.fromEntries(Object.entries(finals.get(lastY).rating).map(([k, v]) => [k, +v.toFixed(3)])) };

  const out = {
    trainedAt: new Date().toISOString(),
    seasons: TRAIN_SEASONS,
    features: FEATURES,
    selection: { ...model, variant: best.variant, lambda: best.lambda, tau, active: VARIANTS[best.variant] },
    validation: {
      hits: best.hits,
      total: seasons.reduce((a, s) => a + s.K, 0),
      perSeason: historySeasons.map((h) => ({ season: h.season, K: h.K, hits: h.hits, baseline: h.baseline })),
      grid: grid.slice(0, 10).map((g) => ({ variant: g.variant, lambda: g.lambda, hits: g.hits, logLoss: +g.logLoss.toFixed(4) })),
      temps,
    },
    params: {
      sdGame: +sdGame.toFixed(3),
      sdTeamByDay,
      priorRegress: bestPrior.regress,
      priorGames: bestPrior.pg,
      marginCap: PARAMS.marginCap,
      bubbleRank: PARAMS.bubbleRank,
    },
  };
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'model.json'), JSON.stringify(out, null, 1));
  await writeFile(join(OUT, 'history-seasons.json'), JSON.stringify(historySeasons));
  await writeFile(join(OUT, 'prior.json'), JSON.stringify(prior));
  log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
