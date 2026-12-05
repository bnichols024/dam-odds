// Conference tournament brackets as a flat list of games in play order. A slot is one of
//   { seed: k }            the k-th seed
//   { winner: gameId }     winner of an earlier game
//   { lowest: [g1, g2] }   the worse-seeded winner of two games (reseeding)
//   { other: [g1, g2] }    the better-seeded winner of the same two games
// Byes are folded in when the bracket is built, so every listed game is played.

/** Standard single-elimination bracket for n teams, byes to the top seeds. */
export function standardBracket(n) {
  if (n < 2) return { games: [] };
  let P = 1;
  while (P < n) P *= 2;
  // seed order of the first-round lines, e.g. P=8 -> 1 8 4 5 2 7 3 6
  let order = [1, 2];
  while (order.length < P) {
    const m = order.length * 2 + 1;
    order = order.flatMap((s) => [s, m - s]);
  }
  const games = [];
  let gid = 0;
  // each entry is a slot; pairs of entries meet
  let line = order.map((s) => (s <= n ? { seed: s } : null));
  let round = 1;
  while (line.length > 1) {
    const next = [];
    for (let i = 0; i < line.length; i += 2) {
      const a = line[i];
      const b = line[i + 1];
      if (a && b) {
        const id = `r${round}g${++gid}`;
        games.push({ id, round: roundName(line.length), a, b });
        next.push({ winner: id });
      } else next.push(a || b);
    }
    line = next;
    round++;
  }
  return { games };
}

function roundName(lineLen) {
  if (lineLen === 2) return 'Final';
  if (lineLen === 4) return 'Semifinal';
  if (lineLen === 8) return 'Quarterfinal';
  return `Round of ${lineLen}`;
}

/**
 * Compile a bracket for the sim: slot kinds become small integer codes.
 * Returns { n (teams needed), games: [{id, round, a:[kind,x,y], b:[kind,x,y]}] }
 * kinds: 0 seed (x = seed-1), 1 winner (x = game index), 2 lowest (x, y game indexes), 3 other.
 */
export function compileBracket(bracket) {
  const index = new Map(bracket.games.map((g, i) => [g.id, i]));
  let n = 0;
  const slot = (s) => {
    if (s.seed != null) {
      n = Math.max(n, s.seed);
      return [0, s.seed - 1, -1];
    }
    if (s.winner) return [1, index.get(s.winner), -1];
    if (s.lowest) return [2, index.get(s.lowest[0]), index.get(s.lowest[1])];
    if (s.other) return [3, index.get(s.other[0]), index.get(s.other[1])];
    throw new Error('bad slot');
  };
  const games = bracket.games.map((g) => ({ id: g.id, round: g.round, day: g.day || null, a: slot(g.a), b: slot(g.b) }));
  return { n, games };
}
