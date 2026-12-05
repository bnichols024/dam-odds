// ESPN men's college basketball scoreboard parsing, shared by the Node pipeline and the browser's
// live mode. Scoreboards are keyed by date (one day per request), not by week like football.

import { parseEvent as parseFootball } from '../espn.js';

export const SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard';

// dates: 'YYYYMMDD'. groups=50 is all of Division I.
export function scoreboardUrl(day) {
  return `${SCOREBOARD}?groups=50&dates=${day}&limit=500`;
}

// Share of regulation left in a live game: two 20-minute halves, overtime counts as a sliver.
export function liveFraction(g) {
  if (g.status !== 'in') return 1;
  const p = g.period || 1;
  const clock = typeof g.clock === 'number' ? g.clock : 1200;
  if (p > 2) return 0.02;
  return Math.max(0.005, ((2 - p) * 1200 + clock) / 2400);
}

// The football parser handles teams, scores, status, odds and venue; basketball adds the
// tournament tags ESPN puts on conference-tournament and NCAA-tournament games.
export function parseEvent(e) {
  const g = parseFootball(e);
  if (!g) return null;
  const c = e.competitions?.[0] || {};
  const note = g.note || '';
  g.title = false;
  g.week = null;
  g.tourney = c.type?.abbreviation === 'TRNMNT';
  g.tournamentId = c.tournamentId != null ? String(c.tournamentId) : null;
  g.ncaa = /Men's Basketball Championship/i.test(note);
  // conference tournaments run late Feb-March; November/December events (Maui etc.) share the
  // TRNMNT tag. The pipeline also requires both teams to be in the same conference.
  const month = (g.date || '').slice(5, 7);
  g.confTourney = g.tourney && g.seasonType === 2 && !g.ncaa && (month === '02' || month === '03');
  g.round = g.tourney ? note.replace(/^.*-\s*/, '').trim() || null : null;
  g.homeConf = g.homeTeam?.conf != null ? String(g.homeTeam.conf) : null;
  g.awayConf = g.awayTeam?.conf != null ? String(g.awayTeam.conf) : null;
  delete g.possession;
  delete g.downDistance;
  g.frac = liveFraction(g);
  return g;
}

// 'YYYY-MM-DD' or Date -> 'YYYYMMDD'
export function dayKey(d) {
  const s = typeof d === 'string' ? d : d.toISOString();
  return s.slice(0, 10).replace(/-/g, '');
}

// Every calendar day from a to b inclusive, as 'YYYYMMDD'.
export function daysBetween(a, b) {
  const out = [];
  const start = Date.UTC(+a.slice(0, 4), +a.slice(4, 6) - 1, +a.slice(6, 8));
  const end = Date.UTC(+b.slice(0, 4), +b.slice(4, 6) - 1, +b.slice(6, 8));
  for (let t = start; t <= end; t += 86400e3) out.push(dayKey(new Date(t)));
  return out;
}
