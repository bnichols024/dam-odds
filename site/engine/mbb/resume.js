// Tournament résumé metrics, the way the selection committee's team sheets organize them, but
// computed from our own ratings so training and simulation see identical inputs:
//   - rating rank stands in for the NET ranking
//   - quadrants use the official NET cutoffs by game site
//   - WAB (wins above bubble): wins minus the wins a bubble-quality team would expect against
//     the same schedule
// Only Division I vs. Division I games count, as in the NET.

import { normCdf } from '../math.js';

// Quadrant of a game by opponent rank and site ('H' home, 'N' neutral, 'A' away), 1-4.
export const QUAD_CUTS = {
  H: [30, 75, 160],
  N: [50, 100, 200],
  A: [75, 135, 240],
};
export function quad(oppRank, site) {
  const c = QUAD_CUTS[site];
  return oppRank <= c[0] ? 1 : oppRank <= c[1] ? 2 : oppRank <= c[2] ? 3 : 4;
}

// Feature order used everywhere (model weights, sim, UI).
export const FEATURES = ['rating', 'q1w', 'q12w', 'badL', 'wab', 'sos', 'ncsos', 'rnw', 'losses'];
export const FEATURE_LABELS = {
  rating: 'Power rating (NET stand-in)',
  q1w: 'Quad 1 wins',
  q12w: 'Quad 1+2 wins',
  badL: 'Quad 3-4 losses',
  wab: 'Wins above bubble',
  sos: 'Strength of schedule',
  ncsos: 'Non-conference SOS',
  rnw: 'Road + neutral wins',
  losses: 'Losses',
};
// Expected direction of each weight (sign constraint while fitting).
export const SIGNS = [1, 1, 1, -1, 1, 1, 1, 1, -1];

export function newAcc() {
  return { w: 0, l: 0, n: 0, q: [0, 0, 0, 0, 0], ql: [0, 0, 0, 0, 0], wab: 0, sos: 0, nc: 0, ncN: 0, rnw: 0 };
}

/**
 * Add one D-I game to a team's résumé.
 * @param acc accumulator from newAcc()
 * @param won did this team win
 * @param site 'H' | 'N' | 'A' from this team's side
 * @param oppRating opponent's (end-of-season) rating
 * @param oppRank opponent's rank among D-I teams
 * @param confGame conference game (incl. conference tournament)
 * @param bub { rating, hfa, sd } the bubble reference team
 */
export function addGame(acc, won, site, oppRating, oppRank, confGame, bub) {
  acc.n++;
  acc.sos += oppRating;
  if (!confGame) {
    acc.nc += oppRating;
    acc.ncN++;
  }
  const q = quad(oppRank, site);
  const edge = site === 'H' ? bub.hfa : site === 'A' ? -bub.hfa : 0;
  const pBub = normCdf((bub.rating - oppRating + edge) / bub.sd);
  if (won) {
    acc.w++;
    acc.q[q]++;
    if (site !== 'H') acc.rnw++;
    acc.wab += 1 - pBub;
  } else {
    acc.l++;
    acc.ql[q]++;
    acc.wab -= pBub;
  }
}

export function featureVector(acc, rating) {
  return [
    rating,
    acc.q[1],
    acc.q[1] + acc.q[2],
    acc.ql[3] + acc.ql[4],
    acc.wab,
    acc.n ? acc.sos / acc.n : 0,
    acc.ncN ? acc.nc / acc.ncN : 0,
    acc.rnw,
    acc.l,
  ];
}

// Display shape for a résumé.
export function resumeSummary(acc) {
  return {
    record: `${acc.w}-${acc.l}`,
    q1: `${acc.q[1]}-${acc.ql[1]}`,
    q2: `${acc.q[2]}-${acc.ql[2]}`,
    q3: `${acc.q[3]}-${acc.ql[3]}`,
    q4: `${acc.q[4]}-${acc.ql[4]}`,
    wab: +acc.wab.toFixed(2),
    sos: acc.n ? +(acc.sos / acc.n).toFixed(2) : 0,
    ncsos: acc.ncN ? +(acc.nc / acc.ncN).toFixed(2) : 0,
  };
}

export function scoreVector(vec, model) {
  let s = 0;
  for (let k = 0; k < vec.length; k++) s += (model.weights[k] * (vec[k] - model.mean[k])) / model.std[k];
  return s;
}
