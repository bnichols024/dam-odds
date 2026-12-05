// One men's basketball season from ESPN: D-I membership, ratings, résumés and (for past
// seasons) who made the NCAA tournament and how.
import { rangeGames, standings } from './espn.js';
import { fitRatings, FCS } from '../../site/engine/ratings.js';
import { newAcc, addGame, featureVector } from '../../site/engine/mbb/resume.js';
import { seasonWindow, PARAMS } from './config.js';

export { FCS };

/** Raw games + conference membership for a season. */
export async function loadSeason(season, { from, to, maxAgeMs } = {}) {
  const w = seasonWindow(season);
  const [games, confs] = await Promise.all([rangeGames(from || w.from, to || w.to, { maxAgeMs }), standings(season, { maxAgeMs })]);
  // D-I = every team in the standings, plus any team ESPN tags with a D-I conference id
  // (standings for old seasons can miss a few teams).
  const confIds = new Set(confs.map((c) => c.id));
  const d1 = new Map();
  for (const c of confs) for (const id of c.teams) d1.set(id, c.id);
  for (const g of games) {
    if (g.home && g.homeConf && confIds.has(g.homeConf) && !d1.has(g.home)) d1.set(g.home, g.homeConf);
    if (g.away && g.awayConf && confIds.has(g.awayConf) && !d1.has(g.away)) d1.set(g.away, g.awayConf);
  }
  for (const c of confs) c.teams = [...d1].filter(([, cid]) => cid === c.id).map(([id]) => id);
  return { season, games, confs, d1 };
}

const sameConf = (g, d1) => !!(g.home && g.away && d1.get(g.home) && d1.get(g.home) === d1.get(g.away));
export const isConfTourney = (g, d1) => g.confTourney && sameConf(g, d1);
export const isConfGame = (g, d1) => sameConf(g, d1) && (g.conf || g.confTourney);

/** Regular season + conference tournaments, finished, D-I involved. */
export function finishedGames(games, d1, { before } = {}) {
  return games.filter(
    (g) =>
      g.seasonType === 2 &&
      g.status === 'post' &&
      g.home &&
      g.away &&
      g.hs != null &&
      (d1.has(g.home) || d1.has(g.away)) &&
      (!before || g.date < before)
  );
}

export function fit(games, d1, { prior = {}, priorWeight = PARAMS.priorGames, marginCap = PARAMS.marginCap } = {}) {
  const rows = games.map((g) => ({ home: g.home, away: g.away, neutral: g.neutral, hs: g.hs, as: g.as }));
  return fitRatings(rows, { isFbs: (id) => d1.has(id), prior, priorWeight, marginCap, poolPrior: -22 });
}

/** Rank of every D-I team by rating (1 = best). */
export function ranks(rating, d1) {
  const ids = [...d1.keys()].filter((id) => rating[id] != null);
  ids.sort((a, b) => rating[b] - rating[a]);
  return Object.fromEntries(ids.map((id, i) => [id, i + 1]));
}

/** Bubble reference team: rating at PARAMS.bubbleRank. */
export function bubbleRef(rating, d1, hfa, sd) {
  const vals = [...d1.keys()].map((id) => rating[id]).filter((x) => x != null).sort((a, b) => b - a);
  return { rating: vals[Math.min(vals.length - 1, PARAMS.bubbleRank - 1)], hfa, sd };
}

/** Résumés for every D-I team from finished D-I vs D-I games. */
export function resumes(games, d1, rating, rank, bub) {
  const acc = new Map([...d1.keys()].map((id) => [id, newAcc()]));
  for (const g of games) {
    if (!d1.has(g.home) || !d1.has(g.away)) continue;
    const conf = isConfGame(g, d1);
    const homeWon = g.hs > g.as;
    addGame(acc.get(g.home), homeWon, g.neutral ? 'N' : 'H', rating[g.away], rank[g.away], conf, bub);
    addGame(acc.get(g.away), !homeWon, g.neutral ? 'N' : 'A', rating[g.home], rank[g.home], conf, bub);
  }
  const out = new Map();
  for (const [id, a] of acc) out.set(id, { acc: a, vec: featureVector(a, rating[id] ?? 0), rank: rank[id] });
  return out;
}

/**
 * Who made the NCAA tournament: field from NCAA-tournament games, auto bids from each conference
 * tournament's last game. Returns { field:Set, autos:Map(conf->id), atLarge:Set, notes:[] }.
 */
export function selections(games, d1, { extraField = [] } = {}) {
  const field = new Set(extraField);
  for (const g of games) {
    if (!g.ncaa || g.seasonType !== 3) continue;
    if (g.home) field.add(g.home);
    if (g.away) field.add(g.away);
  }
  const byTourney = new Map();
  for (const g of games) {
    if (!isConfTourney(g, d1) || g.status !== 'post') continue;
    const k = g.tournamentId || `${d1.get(g.home)}`;
    const cur = byTourney.get(k);
    if (!cur || g.date > cur.date) byTourney.set(k, g);
  }
  const autos = new Map();
  const notes = [];
  for (const g of byTourney.values()) {
    const champ = g.hs > g.as ? g.home : g.away;
    const conf = d1.get(champ);
    if (!field.has(champ)) {
      notes.push(`tourney champ ${champ} (${g.note}) not in field`);
      continue;
    }
    autos.set(conf, champ);
  }
  // A conference whose final is missing from ESPN's feed, or whose champion was ineligible (the
  // bid then goes to another team, e.g. FDU 2023), still has an auto bid: if exactly one of its
  // teams is in the field, that team is it.
  const confIds = new Set(d1.values());
  for (const cid of confIds) {
    if (autos.has(cid)) continue;
    const ft = [...field].filter((id) => d1.get(id) === cid);
    if (ft.length === 1) autos.set(cid, ft[0]);
    else if (ft.length > 1) notes.push(`conference ${cid}: ${ft.length} field teams, auto bid unknown`);
  }
  const atLarge = new Set([...field].filter((id) => ![...autos.values()].includes(id)));
  return { field, autos, atLarge, notes };
}
