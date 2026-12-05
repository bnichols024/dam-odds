// node --test pipeline/test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quad } from '../../site/engine/mbb/resume.js';
import { standardBracket, compileBracket } from '../../site/engine/mbb/bracket.js';
import { prepare, run, summarize } from '../../site/engine/mbb/sim.js';
import { orderTeams } from '../../site/engine/conferences.js';
import { PAC12_BRACKET } from '../mbb/config.js';

test('quadrant cutoffs by site', () => {
  assert.equal(quad(30, 'H'), 1);
  assert.equal(quad(31, 'H'), 2);
  assert.equal(quad(50, 'N'), 1);
  assert.equal(quad(51, 'N'), 2);
  assert.equal(quad(75, 'A'), 1);
  assert.equal(quad(76, 'A'), 2);
  assert.equal(quad(135, 'A'), 2);
  assert.equal(quad(136, 'A'), 3);
  assert.equal(quad(160, 'H'), 3);
  assert.equal(quad(161, 'H'), 4);
  assert.equal(quad(201, 'N'), 4);
  assert.equal(quad(241, 'A'), 4);
});

test('standard bracket: n-1 games, byes to top seeds', () => {
  for (const n of [2, 4, 5, 8, 9, 11, 14, 16]) assert.equal(standardBracket(n).games.length, n - 1, `n=${n}`);
  const b = standardBracket(6);
  const firstRound = b.games.filter((g) => g.a.seed && g.b.seed).map((g) => [g.a.seed, g.b.seed].sort());
  assert.deepEqual(firstRound.sort(), [[3, 6], [4, 5]]);
});

test('Pac-12 bracket compiles for 9 teams', () => {
  const c = compileBracket(PAC12_BRACKET);
  assert.equal(c.n, 9);
  assert.equal(c.games.length, 8);
  assert.equal(c.games.at(-1).round, 'Final');
});

test('head-to-head breaks a two-way tie, then rating', () => {
  const pct = () => 0.5;
  const h2h = (a, b) => (a === 'x' && b === 'y' ? { wins: 1, games: 1 } : a === 'y' && b === 'x' ? { wins: 0, games: 1 } : { wins: 0, games: 0 });
  const rating = (t) => ({ x: 1, y: 5, z: 3 })[t];
  assert.deepEqual(orderTeams(['y', 'x'], pct, h2h, rating), ['x', 'y']);
  // three-way tie without a full round robin falls back to rating
  assert.deepEqual(orderTeams(['x', 'y', 'z'], pct, h2h, rating), ['y', 'z', 'x']);
});

// A small synthetic season: 3 leagues of 9, the first using the Pac-12 bracket.
function toyInput({ K = 5 } = {}) {
  const teams = [];
  const conferences = [];
  for (let c = 0; c < 3; c++) {
    const ids = [];
    for (let i = 0; i < 9; i++) {
      const id = `${c}-${i}`;
      ids.push(id);
      teams.push({ id, conf: `c${c}`, rating: 12 - i * 2 + c, eligible: true, cand: true });
    }
    conferences.push({ id: `c${c}`, short: `C${c}`, teams: ids, bracket: c === 0 ? PAC12_BRACKET.games : null, results: [] });
  }
  teams.push({ id: 'FCS', conf: null, rating: -22, eligible: false, cand: false });
  const games = [];
  let gid = 0;
  for (const c of conferences)
    for (const a of c.teams)
      for (const b of c.teams) if (a < b) games.push({ id: `g${gid++}`, date: `2027-01-${String(1 + (gid % 28)).padStart(2, '0')}T00:00Z`, home: a, away: b, neutral: false, conf: true, status: 'pre' });
  // some non-conference games
  for (let i = 0; i < 9; i++) games.push({ id: `n${i}`, date: '2026-12-01T00:00Z', home: `0-${i}`, away: `1-${8 - i}`, neutral: true, conf: false, status: 'pre' });
  return {
    focus: '0-4',
    params: { sdGame: 9.5, sdTeam: 4, hfa: 3.5, bubbleRank: 10 },
    teams,
    games,
    conferences,
    selection: { weights: [1, 0.5, 0, 0, 2, 0, 0, 0, 0], mean: [0, 0, 0, 0, 0, 0, 0, 0, 0], std: [1, 1, 1, 1, 1, 1, 1, 1, 1] },
    K,
    opening: { atLarge: 2, auto: 1 },
  };
}

test('every simulated field has the autos plus exactly K at-large teams', () => {
  const ctx = prepare(toyInput({ K: 5 }));
  const res = run(ctx, { n: 400, seed: 3 });
  const total = Array.from(res.make).reduce((a, b) => a + b, 0);
  assert.equal(total, 400 * (3 + 5));
  const autos = Array.from(res.auto).reduce((a, b) => a + b, 0);
  assert.equal(autos, 400 * 3);
  const opening = Array.from(res.opening).reduce((a, b) => a + b, 0);
  assert.equal(opening, 400 * (2 + 1));
});

test('same seed, same answer; forcing a champion gives the auto bid', () => {
  const ctx = prepare(toyInput());
  const a = summarize(ctx, run(ctx, { n: 300, seed: 9 }));
  const b = summarize(ctx, run(ctx, { n: 300, seed: 9 }));
  assert.deepEqual(a.focus, b.focus);
  const f = summarize(ctx, run(ctx, { n: 300, seed: 9, forcedChamp: { c0: '0-4' } }));
  assert.equal(f.focus.auto, 1);
  assert.equal(f.focus.make, 1);
});

test('Pac-12 bracket: top seeds skip the early rounds', () => {
  const ctx = prepare(toyInput());
  const s = summarize(ctx, run(ctx, { n: 500, seed: 5 }));
  // a team seeded 1 or 2 is never eliminated before the semifinals
  for (const [id, seeds] of Object.entries(s.conf.seeds)) {
    if (seeds[0] + seeds[1] < 0.999) continue;
    const r = s.conf.reach[id];
    assert.ok(!r['Play-in'] && !r['First round'] && !r.Quarterfinal, id);
  }
  // the probabilities of each team's tournament outcome sum to one
  for (const r of Object.values(s.conf.reach)) {
    const sum = Object.values(r).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1) < 1e-3, String(sum));
  }
});
