// Pac-12 race: standings, seed odds for Las Vegas, the bracket, and how many bids the league gets.
import { h, pct } from '../../util.js';
import { cardSub, teamLink, gameLine } from '../../components.js';
import { barList } from '../../charts.js';
import { PAC12 } from '../const.js';

const ROUND_ORDER = ['Play-in', 'First round', 'Quarterfinal', 'Semifinal', 'Final', 'Champion'];

export function renderPac12(app) {
  const F = app.focus;
  const root = h('div', { class: 'view pac12' });
  const C = app.sum.conf;
  const teams = (app.snap.conferences[PAC12]?.teams || []).map((id) => app.T(id));
  const odds = (id) => app.sum.teams[id] || {};
  const rec = (t) => t.confRecord.split('-').map(Number);
  const pctOf = (t) => {
    const [w, l] = rec(t);
    return w + l ? w / (w + l) : 0;
  };
  teams.sort((a, b) => pctOf(b) - pctOf(a) || odds(b.id).cw - odds(a.id).cw);
  const started = teams.some((t) => t.confRecord && t.confRecord !== '0-0');

  root.append(
    h(
      'section',
      { class: 'card' },
      h('p', { class: 'eyebrow' }, 'The new Pac-12 · 9 teams'),
      h('h1', null, 'Pac-12 race'),
      h(
        'p',
        { class: 'muted' },
        'Sixteen conference games each (January 7 to March 6), home and away against everyone. Then all nine teams go to Las Vegas (MGM Grand Garden Arena, March 9-13): seeds 8 and 9 play Tuesday, 5-7 join Wednesday, 3 and 4 Thursday, 1 and 2 Friday. The champion gets the automatic NCAA bid.'
      )
    )
  );

  // ---- standings + odds ----
  root.append(
    cardSub(
      'Standings and odds',
      started ? 'Sorted by conference record. Odds include every game left and the Las Vegas bracket' : 'Conference play hasn’t started yet, so seeds come almost entirely from the simulations',
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, 'Team'),
              h('th', { class: `num${started ? '' : ' hide-sm'}` }, 'Pac-12'),
              h('th', { class: 'num hide-sm' }, 'Overall'),
              h('th', { class: 'num hide-sm' }, 'Rating'),
              h('th', { class: 'num', title: 'Projected Pac-12 record' }, 'Proj.'),
              h('th', { class: 'num', title: 'Chance of a top-2 seed (bye to the semifinals)' }, 'Top 2'),
              h('th', { class: 'num', title: 'Chance to win the Pac-12 tournament' }, 'Vegas'),
              h('th', { class: 'num', title: 'Chance to make the NCAA tournament' }, 'NCAA')
            )
          ),
          h(
            'tbody',
            null,
            teams.map((t) => {
              const o = odds(t.id);
              const seeds = C?.seeds?.[t.id] || [];
              return h(
                'tr',
                { class: t.id === F ? 'focus-row' : null },
                h('td', null, teamLink(app, t.id, { full: true })),
                h('td', { class: `num${started ? '' : ' hide-sm'}` }, t.confRecord),
                h('td', { class: 'num hide-sm' }, t.record),
                h('td', { class: 'num hide-sm' }, `#${t.ratingRank}`),
                h('td', { class: 'num' }, `${Math.round(o.cw)}-${Math.round(o.cl)}`),
                h('td', { class: 'num' }, pct((seeds[0] || 0) + (seeds[1] || 0))),
                h('td', { class: 'num' }, pct(o.auto)),
                h('td', { class: 'num strong' }, pct(o.make))
              );
            })
          )
        )
      )
    )
  );

  const grid = h('div', { class: 'grid two' });
  root.append(grid);

  // ---- seed heat table ----
  if (C) {
    const heat = (p) => h('td', { class: 'num heat', style: { '--heat': Math.min(1, p * 1.6).toFixed(3) }, title: pct(p) }, p >= 0.005 ? String(Math.round(p * 100)) : '');
    grid.append(
      cardSub(
        'Seed odds for Las Vegas',
        'Percent chance of each seed (1 and 2 skip to the semifinals, 3 and 4 to the quarterfinals)',
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'data heat-table' },
            h('thead', null, h('tr', null, h('th', null, 'Team'), [1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => h('th', { class: 'num' }, String(k))))),
            h(
              'tbody',
              null,
              teams.map((t) => h('tr', { class: t.id === F ? 'focus-row' : null }, h('td', null, teamLink(app, t.id)), (C.seeds[t.id] || []).map((p) => heat(p))))
            )
          )
        )
      )
    );

    // ---- how far each team goes ----
    const reachOf = (id, round) => {
      const r = C.reach[id] || {};
      const k = ROUND_ORDER.indexOf(round);
      return ROUND_ORDER.slice(k + 1).reduce((s, x) => s + (r[x] || 0), 0);
    };
    grid.append(
      cardSub(
        'Las Vegas odds',
        'Chance to reach each round',
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'data' },
            h('thead', null, h('tr', null, h('th', null, 'Team'), h('th', { class: 'num' }, 'Semis'), h('th', { class: 'num' }, 'Final'), h('th', { class: 'num' }, 'Champion'))),
            h(
              'tbody',
              null,
              [...teams]
                .sort((a, b) => odds(b.id).auto - odds(a.id).auto)
                .map((t) =>
                  h(
                    'tr',
                    { class: t.id === F ? 'focus-row' : null },
                    h('td', null, teamLink(app, t.id)),
                    h('td', { class: 'num' }, pct(reachOf(t.id, 'Quarterfinal'))),
                    h('td', { class: 'num' }, pct(reachOf(t.id, 'Semifinal'))),
                    h('td', { class: 'num strong' }, pct(odds(t.id).auto))
                  )
                )
            )
          )
        )
      )
    );

    // ---- likely finals ----
    grid.append(
      cardSub(
        'Most likely finals',
        'Saturday, March 13 on CBS',
        barList(
          C.finals.slice(0, 6).map((p) => ({
            label: h('span', { class: 'pair' }, teamLink(app, p.a), h('span', { class: 'muted' }, ' vs '), teamLink(app, p.b)),
            value: p.share,
            text: `${pct(p.share)} · ${app.T(p.a).abbr} wins ${pct(p.aWin, { digits: 0 })}`,
            emphasis: p.a === F || p.b === F,
          }))
        )
      )
    );

    // ---- bids ----
    const bids = Object.entries(C.bids)
      .map(([k, v]) => [Number(k), v])
      .sort((a, b) => a[0] - b[0]);
    const avg = bids.reduce((s, [k, v]) => s + k * v, 0);
    grid.append(
      cardSub(
        'How many Pac-12 teams make it',
        `About ${avg.toFixed(1)} bids on average`,
        barList(bids.map(([k, v]) => ({ label: `${k} team${k === 1 ? '' : 's'}`, value: v })), { max: 1 }),
        h('p', { class: 'muted small' }, 'Every Pac-12 at-large bid beyond the champion’s comes out of the same 44-team pool OSU is chasing, but strong league-mates also give the Beavers more Quad 1 chances.')
      )
    );
  }

  // ---- upcoming conference games ----
  const confGames = app.ctx.games
    .filter((g) => g.status !== 'post' && g.status !== 'canceled' && app.T(g.home).conf === PAC12 && app.T(g.away).conf === PAC12)
    .slice(0, 10);
  if (confGames.length)
    root.append(cardSub('Next Pac-12 games', null, h('div', { class: 'game-list' }, confGames.map((g) => gameLine(app, g.id)))));
  return root;
}
