// Basketball rooting: who to root for in a game, how much it matters to OSU, and why.
import { pct, shortDate } from '../util.js';
import { PAC12 } from './const.js';

// Tiers on the swing in OSU's tournament odds (percentage points).
export const TIERS = [
  { key: 'big', label: 'Big', min: 0.01, dots: 3 },
  { key: 'medium', label: 'Medium', min: 0.004, dots: 2 },
  { key: 'small', label: 'Small', min: 0.0015, dots: 1 },
  { key: 'none', label: 'Doesn’t matter', min: -1, dots: 0 },
];
export const tierFor = (gain) => TIERS.find((t) => gain >= t.min);

/**
 * @returns {null | {side, team, against, tier, gain, ifWin, ifLose, approx}}
 * Paired leverage (both results simulated with the same luck) when the build ran it; otherwise
 * the difference between seasons where each team won, from the baseline run (noisier: approx).
 */
export function impact(app, gameId) {
  const g = app.game(gameId);
  if (!g || g.home === app.focus || g.away === app.focus) return null;
  const lv = app.lev.get(gameId);
  if (lv) {
    const side = lv.ifHome - lv.ifAway >= 0 ? 'home' : 'away';
    const gain = Math.abs(lv.ifHome - lv.ifAway);
    return {
      side,
      team: app.side(gameId, side),
      against: app.side(gameId, side === 'home' ? 'away' : 'home'),
      tier: tierFor(gain),
      gain,
      ifWin: app.anchored(side === 'home' ? lv.ifHome : lv.ifAway),
      ifLose: app.anchored(side === 'home' ? lv.ifAway : lv.ifHome),
      approx: false,
    };
  }
  const c = app.levCond.get(gameId);
  if (!c) return { side: 'home', team: app.side(gameId, 'home'), against: app.side(gameId, 'away'), tier: TIERS[3], gain: 0, approx: true };
  const side = c.swing >= 0 ? 'home' : 'away';
  // conditional swings mix in correlated luck; damp them and never call one "big"
  const gain = Math.abs(c.swing) * 0.6;
  return { side, team: app.side(gameId, side), against: app.side(gameId, side === 'home' ? 'away' : 'home'), tier: tierFor(Math.min(gain, 0.0099)), gain, approx: true };
}

// Plain-English reasons a result matters to OSU.
export function reasons(app, gameId, side) {
  const F = app.focus;
  const g = app.game(gameId);
  const forId = side === 'home' ? g.home : g.away;
  const againstId = side === 'home' ? g.away : g.home;
  const out = [];
  const name = (id) => app.T(id).location;
  const osuGames = app.teamGames(F);
  const vsOsu = (id) => osuGames.filter((x) => x.home === id || x.away === id);
  if (againstId && againstId !== 'FCS') {
    const m = app.odds(againstId).make ?? 0;
    const al = app.odds(againstId).atLarge ?? 0;
    if (m >= 0.1 && m <= 0.95 && al >= 0.08) out.push(`${name(againstId)} is on the bubble too (${pct(m)} to make it): every loss there opens a spot`);
  }
  if (forId && forId !== 'FCS') {
    for (const og of vsOsu(forId)) {
      if (og.status === 'post') {
        const osuWon = (og.home === F && og.hs > og.as) || (og.away === F && og.as > og.hs);
        out.push(osuWon ? `OSU beat ${name(forId)}: their wins can lift that into a better quadrant` : `${name(forId)} beat OSU: their wins make that loss look better`);
      } else out.push(`OSU plays ${name(forId)} ${shortDate(og.date)}: a better-rated opponent is a bigger win`);
      break;
    }
  }
  if (againstId && againstId !== 'FCS') {
    const og = vsOsu(againstId).find((x) => x.status === 'post');
    if (og && !out.some((x) => x.includes(name(againstId)))) {
      const osuWon = (og.home === F && og.hs > og.as) || (og.away === F && og.as > og.hs);
      if (!osuWon) out.push(`${name(againstId)} beat OSU: a loss here makes that loss look worse`);
    }
  }
  const pac = (id) => app.T(id)?.conf === PAC12;
  if (pac(g.home) && pac(g.away)) out.push('Pac-12 standings race (seeding for Las Vegas)');
  if (!out.length) out.push('Ripple effects on ratings, quadrants and the cut line');
  return out;
}

// OSU's own game: tournament odds with a win or a loss.
export function osuGameImpact(app, gameId) {
  const g = app.game(gameId);
  const F = app.focus;
  const lv = app.lev.get(gameId);
  const isHome = g.home === F;
  const pWin = app.homeProb(gameId);
  return {
    ifWin: lv ? app.anchored(isHome ? lv.ifHome : lv.ifAway) : null,
    ifLose: lv ? app.anchored(isHome ? lv.ifAway : lv.ifHome) : null,
    pWin: pWin == null ? null : isHome ? pWin : 1 - pWin,
  };
}
