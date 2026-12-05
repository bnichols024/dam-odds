import { h, pct, oneIn, pts, shortDate, dayKey, dayName } from '../../util.js';
import { lineChart, barList, segBar } from '../../charts.js';
import { cardSub, stat, delta, gameLine, teamLink, logo } from '../../components.js';
import { impact, osuGameImpact } from '../rooting.js';
import { todayCard } from './gameday.js';

const SPOT_LABELS = [
  ['auto', 'Pac-12 champion (automatic bid)', 'var(--accent)'],
  ['safe', 'At-large, straight into the main bracket', 'var(--series-1)'],
  ['opening', 'At-large, Opening Round game', 'var(--series-3)'],
  ['firstOut', 'First four out', 'var(--muted)'],
  ['nextOut', 'Next eight out', 'var(--muted)'],
  ['farOut', 'Not close', 'var(--muted)'],
];

export function renderHome(app) {
  const F = app.focus;
  const f = app.sum.focus;
  const t = app.T(F);
  const fs = app.sum.teams[F] || {};
  const nowRow = app.nowRows.get(F);
  const root = h('div', { class: 'view home' });

  // ---- hero ----
  const weekAgo = Date.now() - 6 * 86400e3;
  const prev = [...app.history].reverse().find((x) => Date.parse(x.t) <= weekAgo);
  const ss = app.snap.selectionSunday;
  const ssText = new Date(Date.UTC(+ss.slice(0, 4), +ss.slice(4, 6) - 1, +ss.slice(6), 12)).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  const hero = h(
    'section',
    { class: 'card hero' },
    h(
      'div',
      { class: 'hero-top' },
      h(
        'div',
        { class: 'hero-id' },
        h('a', { href: app.teamHref(F), 'aria-label': `${t.location} team page` }, logo(F, 64, t.color)),
        h('div', null, h('p', { class: 'eyebrow' }, `${t.location} · ${t.record} (${t.confRecord} Pac-12)${t.ap ? ` · AP #${t.ap}` : ''}`), h('h1', { class: 'hero-label' }, 'Chance the Beavers make the NCAA tournament'))
      ),
      app.live.changed ? h('span', { class: 'pill' }, 'Live-adjusted') : null
    ),
    h(
      'div',
      { class: 'hero-row' },
      h('div', { class: 'hero-num' }, pct(f.make)),
      h('div', { class: 'hero-side' }, h('div', null, oneIn(f.make)), prev ? h('div', null, delta(f.make - prev.osu.make), h('span', { class: 'muted' }, ' vs. a week ago')) : null)
    ),
    segBar(
      [
        { label: 'Win the Pac-12 tournament', value: f.auto, color: 'var(--accent)' },
        { label: 'At-large bid', value: f.atLarge, color: 'var(--series-1)' },
      ],
      { total: Math.max(f.make, 0.0001), height: 8 }
    ),
    h(
      'div',
      { class: 'legend small' },
      h('span', null, h('span', { class: 'key-rect', style: { background: 'var(--accent)' } }), `Win the Pac-12 tournament (automatic bid): ${pct(f.auto)}`),
      h('span', null, h('span', { class: 'key-rect', style: { background: 'var(--series-1)' } }), `At-large bid: ${pct(f.atLarge)}`)
    ),
    h(
      'div',
      { class: 'stats' },
      stat('Skip the Opening Round', pct(f.make - f.opening), 'straight into the round of 64'),
      stat('Projected record', `${Math.round(fs.w ?? 0)}-${Math.round(fs.l ?? 0)}`, 'incl. the Pac-12 tournament'),
      nowRow ? stat('Quad 1 record today', nowRow.q1, `WAB ${nowRow.wab > 0 ? '+' : ''}${nowRow.wab}`) : null,
      stat('Power rating', `#${t.ratingRank}`, 'of 365 (NET stand-in)')
    ),
    h(
      'p',
      { class: 'muted small' },
      `The 2027 tournament has 76 teams for the first time: 32 conference champions plus 44 at-large picks, chosen on Selection Sunday, ${ssText}. The model plays out the rest of the season thousands of times, including every conference tournament, and asks who a committee trained on seven past seasons would pick.`
    )
  );
  root.append(hero, todayCard(app));

  const grid = h('div', { class: 'grid two' });
  root.append(grid);

  // ---- next game ----
  const left = app.teamGames(F).filter((g) => g.status !== 'post' && g.status !== 'canceled');
  const next = left[0];
  if (next) {
    const im = osuGameImpact(app, next.id);
    grid.append(
      cardSub(
        'Next up',
        null,
        gameLine(app, next.id),
        im.ifWin != null
          ? h('div', { class: 'stats' }, stat('With a win', pct(im.ifWin), pts(im.ifWin - f.make, { digits: 1 })), stat('With a loss', pct(im.ifLose), pts(im.ifLose - f.make, { digits: 1 })))
          : null
      )
    );
  }

  // ---- record -> odds ----
  const recs = Object.entries(f.record)
    .filter(([, v]) => v.share >= 0.004)
    .sort((a, b) => Number(b[0].split('-')[0]) - Number(a[0].split('-')[0]));
  const magic = (p) => {
    const ok = recs.filter(([, v]) => v.make >= p).map(([k]) => Number(k.split('-')[0]));
    return ok.length ? Math.min(...ok) : null;
  };
  const m50 = magic(0.5);
  const m90 = magic(0.9);
  grid.append(
    cardSub(
      'What OSU controls',
      'Tournament odds by regular-season record (before Las Vegas)',
      m50 != null
        ? h(
            'p',
            { class: 'small' },
            h('strong', null, `${m50} wins`),
            ' gets the Beavers to a coin flip or better',
            m90 != null ? [', ', h('strong', null, `${m90}`), ' to about 90%'] : '',
            '. The Pac-12 tournament can still change the answer either way.'
          )
        : null,
      barList(
        recs.map(([rec, v]) => ({
          label: h('span', null, h('strong', null, rec), h('span', { class: 'muted small' }, ` · happens ${pct(v.share)}`)),
          value: v.make,
          text: pct(v.make),
          emphasis: m50 != null && Number(rec.split('-')[0]) === m50,
          title: `${rec}: makes the field in ${pct(v.make)} of these seasons`,
        })),
        { max: 1 }
      )
    )
  );

  // ---- where they land ----
  const spot = { ...f.spot, auto: f.auto };
  grid.append(
    cardSub(
      'Where the Beavers land on Selection Sunday',
      'Share of simulated seasons',
      barList(
        SPOT_LABELS.filter(([k]) => (spot[k] || 0) > 0).map(([k, label, color]) => ({ label, value: spot[k] || 0, color })),
        { max: 1 }
      ),
      h('p', { class: 'muted small' }, 'The 12 lowest at-large teams and the 12 lowest automatic qualifiers play Opening Round games on March 16-17.')
    )
  );

  // ---- Pac-12 tournament ----
  const tr = f.tourney || {};
  const trRows = ['Won 0', 'Won 1', 'Won 2', 'Won 3', 'Champion']
    .filter((k) => tr[k] && tr[k].share >= 0.003)
    .map((k) => ({
      label: h('span', null, h('strong', null, k === 'Champion' ? 'Win it all' : k === 'Won 0' ? 'Lose first game' : `Win ${k.slice(4)} game${k.slice(4) === '1' ? '' : 's'}`), h('span', { class: 'muted small' }, ` · happens ${pct(tr[k].share)}`)),
      value: tr[k].make,
      text: pct(tr[k].make),
      color: k === 'Champion' ? 'var(--accent)' : 'var(--series-1)',
    }));
  grid.append(cardSub('Las Vegas matters', 'Odds by how far OSU goes in the Pac-12 tournament (March 9-13)', barList(trRows, { max: 1 })));

  // ---- every game left ----
  // change from today's odds, in points; tiny moves read as ±0
  const chg = (d) => (Math.abs(d) < 0.0005 ? '±0' : pts(d, { digits: 1 }));
  if (left.length) {
    grid.append(
      cardSub(
        'Every game left',
        `Win chance, and how one result changes today’s ${pct(f.make)} (each game on its own, not a running total)`,
        h(
          'ol',
          { class: 'schedule' },
          left.map((g) => {
            const im = osuGameImpact(app, g.id);
            const home = g.home === F;
            const opp = home ? g.away : g.home;
            const o = app.side(g.id, home ? 'away' : 'home');
            return h(
              'li',
              { class: 'sched-row' },
              h('span', { class: 'ladder-date muted small' }, shortDate(g.date)),
              h('span', { class: 'ladder-who' }, h('span', { class: 'muted' }, g.neutral ? 'vs ' : home ? '' : '@ '), opp === 'FCS' ? h('span', null, o.location) : teamLink(app, opp, { full: true })),
              h('span', { class: 'sched-right small' }, im.pWin != null ? h('span', null, `win ${pct(im.pWin)}`) : null, im.ifWin != null ? h('span', { class: 'muted' }, ` · if W ${chg(im.ifWin - f.make)} / if L ${chg(im.ifLose - f.make)}`) : null)
            );
          })
        )
      )
    );
  }

  // ---- root for ----
  const rootRows = [...app.lev.keys()]
    .map((id) => ({ g: app.game(id), im: impact(app, id) }))
    .filter((x) => x.g && x.im && x.g.status === 'pre' && !x.im.approx && x.im.tier.key !== 'none')
    .sort((a, b) => (a.g.date < b.g.date ? -1 : 1))
    .sort((a, b) => b.im.gain - a.im.gain)
    .slice(0, 5)
    .sort((a, b) => (a.g.date < b.g.date ? -1 : 1));
  grid.append(
    cardSub(
      'Root for these',
      'Biggest results coming up that OSU doesn’t play in',
      rootRows.length
        ? h(
            'ol',
            { class: 'root-list' },
            rootRows.map(({ g, im }) =>
              h(
                'li',
                null,
                h(
                  'div',
                  { class: 'root-head' },
                  h('div', { class: 'root-pick' }, h('span', { class: 'muted small' }, 'Root for'), teamLink(app, im.team.id, { full: true })),
                  h('a', { class: 'small day-link', href: `#/mbb/gameday/${dayKey(g.date)}` }, dayName(dayKey(g.date)))
                ),
                h('div', { class: 'small' }, h('strong', null, pts(im.gain, { digits: 1 })), h('span', { class: 'muted' }, ` · ${im.tier.label}`)),
                gameLine(app, g.id, { showMeter: false })
              )
            )
          )
        : h('p', { class: 'muted' }, 'Nothing coming up moves the needle much.'),
      h('a', { class: 'more', href: '#/mbb/gameday' }, 'Full game day guide →')
    )
  );

  // ---- who's in the way ----
  const blockers = Object.entries(f.blockers || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([id, v]) => ({ label: teamLink(app, id, { full: true }), value: v / Math.max(0.0001, 1 - f.make), color: 'var(--series-1)', title: `${app.T(id).location} is among the last four in when OSU misses in ${pct(v / Math.max(0.0001, 1 - f.make))} of those seasons` }));
  grid.append(cardSub('Who’s in the way', 'When OSU misses, how often each team is one of the last four at-large teams in', barList(blockers, { color: 'var(--series-1)', max: 1 })));

  // ---- odds over time ----
  const chart = app.chartHistory;
  if (chart.length) {
    const labels = chart.map((x) => (x.replay ? shortDate(x.t) : 'Now'));
    root.append(
      cardSub(
        'Oregon State’s tournament odds this season',
        'What the model would have said each week (same model, results up to that day)',
        lineChart({
          labels,
          series: [
            { id: F, label: 'Make the field', color: 'var(--accent)', values: chart.map((x) => x.osu.make), main: true },
            { id: 'auto', label: 'Pac-12 auto bid', color: 'var(--series-3)', values: chart.map((x) => x.osu.auto) },
          ],
          title: 'Oregon State tournament odds by week',
        }),
        tableToggle(
          ['Point', 'Make the field', 'Auto bid', 'At-large'],
          chart.map((x, i) => [labels[i], pct(x.osu.make), pct(x.osu.auto), pct(x.osu.atLarge)])
        )
      )
    );
  }
  return root;
}

export function tableToggle(head, rows) {
  const d = h('details', { class: 'table-toggle' }, h('summary', null, 'Show as a table'));
  d.append(
    h(
      'div',
      { class: 'table-wrap' },
      h('table', { class: 'data' }, h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c))))))
    )
  );
  return d;
}
