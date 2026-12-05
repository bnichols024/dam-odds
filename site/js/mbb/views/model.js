// How it works: the basketball model, its backtest, and its assumptions.
import { h, pct } from '../../util.js';
import { cardSub, teamLink } from '../../components.js';
import { barList } from '../../charts.js';

const FEATURE_TEXT = {
  rating: 'Power rating (our NET stand-in)',
  q1w: 'Quad 1 wins',
  q12w: 'Quad 1 + 2 wins',
  badL: 'Quad 3-4 losses',
  wab: 'Wins above bubble',
  sos: 'Strength of schedule',
  ncsos: 'Non-conference SOS',
  rnw: 'Road + neutral wins',
  losses: 'Losses',
};
const FEATURES = ['rating', 'q1w', 'q12w', 'badL', 'wab', 'sos', 'ncsos', 'rnw', 'losses'];
const VARIANT_TEXT = {
  full: 'every feature',
  sheet: 'the team-sheet set (rating, Quad 1 and Quad 1+2 wins, Quad 3-4 losses, WAB, non-conference SOS)',
  lean: 'a lean set (rating, Quad 1 wins, Quad 3-4 losses, WAB)',
  ratingWab: 'just the rating and WAB',
  results: 'results only, without the rating',
};

// Which feature set won the leave-one-season-out test, and which of its features ended up unused.
function variantNote(S) {
  const unused = FEATURES.filter((f, k) => S.active?.[k] && Math.abs(S.weights[k]) <= 1e-6).map((f) => FEATURE_TEXT[f]);
  const won = VARIANT_TEXT[S.variant] || 'one feature set';
  return `Picked by leave-one-season-out testing among several feature sets; ${won} predicted held-out seasons best.${
    unused.length ? ` Within it, ${unused.join(' and ')} got no weight of their own: WAB already accounts for them.` : ''
  }`;
}

export function renderModel(app) {
  const M = app.snap.model;
  const V = M.validation;
  const root = h('div', { class: 'view model' });
  root.append(
    h(
      'section',
      { class: 'card prose' },
      h('p', { class: 'eyebrow' }, 'How it works'),
      h('h1', null, 'The basketball model'),
      h(
        'p',
        null,
        'Dam Odds plays out the rest of the college basketball season thousands of times. In each simulated season it plays every remaining game, ranks every conference, runs every conference tournament, rebuilds the résumé of every team in at-large range, and then picks the field the way a committee trained on seven real Selection Sundays would.'
      ),
      h('h2', null, 'Game by game'),
      h(
        'p',
        null,
        `Each team has a power rating: points better than an average Division I team on a neutral floor, fit to every margin this season (capped at 25 so blowouts don’t dominate) with home court estimated from the data (about ${(app.input.params.hfa ?? 3.5).toFixed(1)} points). Before many games are played, last season’s rating, pulled toward average, fills in. When a betting line is posted, the sim uses the line instead.`
      ),
      h(
        'p',
        null,
        `Ratings are estimates, so each simulated season also draws a “true strength” shift for every team. In early December that shift is about ±${(app.input.params.sdTeam ?? 5).toFixed(1)} points (one standard deviation), measured on how well past December ratings predicted who won the rest of the way. It shrinks as the season goes on. Single games add about ±${app.input.params.sdGame.toFixed(1)} points of noise.`
      ),
      h('h2', null, 'Selection Sunday'),
      h(
        'p',
        null,
        `Every conference champion (from a simulated bracket; the Pac-12 uses its real Las Vegas format) gets an automatic bid. Then ${app.snap.field.atLarge} at-large spots go to the best résumés. A résumé is built the way the committee’s team sheets are: a ranking (our rating stands in for the NET), wins and losses by quadrant, and wins above bubble (WAB), all measured against end-of-season ratings, the way the real ones would be on Selection Sunday.`
      ),
      h(
        'p',
        null,
        'The committee model is a pairwise logistic fit on every at-large decision from 2019 and 2021-2026 (the NET era; there was no 2020 tournament). It learns how much each part of a résumé matters by comparing teams that got in with teams that didn’t. A little randomness on top stands in for committee judgment calls; its size was tuned on held-out seasons so the odds are neither overconfident nor timid.'
      )
    )
  );

  // ---- weights ----
  const S = M.selection;
  const rows = FEATURES.map((f, k) => ({ f, w: S.weights[k] })).filter((x) => Math.abs(x.w) > 1e-6);
  const tot = rows.reduce((s, x) => s + Math.abs(x.w), 0);
  const grid = h('div', { class: 'grid two' });
  root.append(grid);
  grid.append(
    cardSub(
      'What the committee model weighs',
      'Share of the weight on each part of the résumé (standardized)',
      barList(rows.sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).map((x) => ({ label: FEATURE_TEXT[x.f], value: Math.abs(x.w) / tot }))),
      h(
        'p',
        { class: 'muted small' },
        variantNote(S)
      )
    )
  );

  // ---- backtest ----
  const per = V.perSeason;
  grid.append(
    cardSub(
      'Backtest',
      'Each season predicted by a model that never saw it',
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data' },
          h('thead', null, h('tr', null, h('th', null, 'Season'), h('th', { class: 'num' }, 'At-large right'), h('th', { class: 'num' }, 'Rating only'))),
          h(
            'tbody',
            null,
            per.map((p) => h('tr', null, h('td', null, `${p.season - 1}-${String(p.season).slice(2)}`), h('td', { class: 'num strong' }, `${p.hits} of ${p.K}`), h('td', { class: 'num' }, `${p.baseline} of ${p.K}`)))
          ),
          h('tfoot', null, h('tr', null, h('td', null, 'Total'), h('td', { class: 'num strong' }, `${V.hits} of ${V.total}`), h('td', { class: 'num' }, `${per.reduce((s, p) => s + p.baseline, 0)} of ${V.total}`)))
        )
      ),
      h(
        'p',
        { class: 'muted small' },
        `${pct(V.hits / V.total, { digits: 1 })} of at-large teams called correctly, about ${(V.total / per.length - V.hits / per.length).toFixed(1)} misses a year. The best human bracketologists usually miss zero to two, so treat bubble odds as the model’s view, not the committee’s.`
      )
    )
  );

  // ---- past bubbles ----
  if (app.seasons.length) {
    const last = app.seasons[app.seasons.length - 1];
    grid.append(
      cardSub(
        `The ${last.season - 1}-${String(last.season).slice(2)} cut line, replayed`,
        'Teams around the line by model order, with the odds the model gave them',
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'data' },
            h('thead', null, h('tr', null, h('th', { class: 'num' }, '#'), h('th', null, 'Team'), h('th', { class: 'num' }, 'Record'), h('th', { class: 'num' }, 'Model odds'), h('th', null, 'Actual'))),
            h(
              'tbody',
              null,
              last.near.map((r) =>
                h(
                  'tr',
                  { class: r.modelRank === last.K ? 'cut-after' : null },
                  h('td', { class: 'num muted' }, String(r.modelRank)),
                  h('td', null, r.name),
                  h('td', { class: 'num' }, r.record),
                  h('td', { class: 'num' }, pct(r.p)),
                  h('td', null, r.in ? h('span', { class: 'win' }, 'In') : h('span', { class: 'loss' }, 'Out'))
                )
              )
            )
          )
        ),
        h('p', { class: 'muted small' }, last.missed.length ? `Missed: ${last.missed.join(', ')}. Picked instead: ${last.wrong.join(', ')}.` : 'Every at-large team called correctly.')
      )
    );
  }

  // ---- assumptions ----
  root.append(
    cardSub(
      'Assumptions and limits',
      null,
      h(
        'ul',
        { class: 'prose small' },
        h('li', null, 'The 2027 field is 76 teams: 32 automatic bids and 44 at-large. The 12 lowest at-large teams and the 12 lowest automatic qualifiers play in the Opening Round (March 16-17).'),
        h('li', null, 'Our rating is not the NET. It is built the same general way (margins, opponents, sites), but the NET’s exact formula is not public. The Bubble page shows the real NET as an outside check once the NCAA publishes it.'),
        h('li', null, 'The Pac-12 bracket comes from the published 2027 format: seeds 8 and 9 play first, 1 and 2 get byes to the semifinals, and the No. 1 seed plays the lowest seed left. Other leagues are simulated as plain single elimination among their tournament teams.'),
        h('li', null, 'Holiday-tournament games whose opponent depends on an earlier result (TBD on the schedule) are left out until ESPN lists both teams.'),
        h('li', null, 'Teams moving up to Division I (Le Moyne, Mercyhurst, New Haven, West Georgia) can’t play in the NCAA tournament.'),
        h('li', null, 'The committee is people. Injuries, eye tests and late-season context are invisible to a model.')
      ),
      h('p', { class: 'muted small' }, `Model trained ${new Date(M.trainedAt).toLocaleDateString()}. Data: ESPN public scoreboards, standings and polls.`)
    )
  );
  return root;
}
