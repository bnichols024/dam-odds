// The Bubble: the field if the season ended today, and every team near the cut line.
import { h, pct } from '../../util.js';
import { cardSub, teamLink } from '../../components.js';
import { sparkline } from '../../charts.js';

export function renderBubble(app, params = []) {
  const F = app.focus;
  const root = h('div', { class: 'view bubble' });
  const K = app.snap.field.atLarge;
  const odds = (id) => app.sum.teams[id] || {};
  root.append(
    h(
      'section',
      { class: 'card' },
      h('p', { class: 'eyebrow' }, `76-team field · ${app.snap.field.autos} automatic bids · ${K} at-large`),
      h('h1', null, 'The bubble'),
      h(
        'p',
        { class: 'muted' },
        'Two views of the cut line. “If the season ended today” scores every résumé as it stands, with each conference’s current leader taking its automatic bid. “Season odds” plays out the rest of the season first. Rank, quadrants and WAB are the model’s own versions of the committee’s team-sheet numbers.'
      )
    )
  );

  // ---- season odds: teams near the line ----
  const showAll = params[0] === 'all';
  const ids = Object.keys(app.sum.teams).filter((id) => {
    const o = odds(id);
    return showAll ? o.make >= 0.05 && o.atLarge >= 0.02 : o.make >= 0.15 && o.make <= 0.95 && o.atLarge >= 0.05;
  });
  if (!ids.includes(F)) ids.push(F);
  ids.sort((a, b) => odds(b).make - odds(a).make);
  const hist = app.chartHistory;
  root.append(
    cardSub(
      'Season odds',
      showAll ? `${ids.length} teams with a real at-large shot` : `${ids.length} teams between 15% and 95%, sorted by odds to make the field`,
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data bubble-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', null, 'Team'),
              h('th', { class: 'num' }, 'Make it'),
              h('th', { class: 'num hide-sm' }, 'Auto bid'),
              h('th', { class: 'num hide-sm' }, 'Last 4 in'),
              h('th', { class: 'num hide-sm' }, 'First 4 out'),
              h('th', { class: 'num' }, 'Proj. record'),
              h('th', { class: 'num hide-sm' }, 'Trend')
            )
          ),
          h(
            'tbody',
            null,
            ids.map((id) => {
              const o = odds(id);
              const t = app.T(id);
              const series = hist.map((x) => x.make?.[id] ?? null);
              return h(
                'tr',
                { class: id === F ? 'focus-row' : null },
                h('td', null, teamLink(app, id, { full: true }), h('span', { class: 'muted small cell-sub' }, app.confName(t.conf))),
                h('td', { class: 'num strong' }, pct(o.make)),
                h('td', { class: 'num hide-sm' }, pct(o.auto)),
                h('td', { class: 'num hide-sm' }, pct(o.lastIn)),
                h('td', { class: 'num hide-sm' }, pct(o.firstOut)),
                h('td', { class: 'num' }, `${Math.round(o.w)}-${Math.round(o.l)}`),
                h('td', { class: 'num hide-sm' }, series.filter((v) => v != null).length >= 2 ? sparkline(series, { width: 72, height: 22 }) : '')
              );
            })
          )
        )
      ),
      h('p', { class: 'small' }, h('a', { class: 'more', href: showAll ? '#/mbb/bubble' : '#/mbb/bubble/all' }, showAll ? 'Show just the bubble' : 'Show everyone with an at-large shot →'))
    )
  );

  // ---- if the season ended today ----
  const rows = app.snap.now;
  const al = rows.filter((r) => !r.leader);
  const leaders = rows.filter((r) => r.leader);
  const cutRow = (label) => h('tr', { class: 'cut-row' }, h('td', { colspan: 8 }, label));
  const body = [];
  al.forEach((r, i) => {
    if (i === K - 12) body.push(cutRow('Opening Round from here (last 12 at-large teams)'));
    if (i === K) body.push(cutRow('Cut line: everyone below is out'));
    if (i >= K + 16 && r.id !== F) return;
    body.push(
      h(
        'tr',
        { class: `${r.id === F ? 'focus-row' : ''}${i >= K ? ' out' : ''}` },
        h('td', { class: 'num muted' }, String(r.alRank)),
        h('td', null, teamLink(app, r.id, { full: true })),
        h('td', { class: 'num' }, r.record),
        h('td', { class: 'num hide-sm' }, `#${r.ratingRank}`),
        h('td', { class: 'num' }, r.q1),
        h('td', { class: 'num hide-sm' }, r.q2),
        h('td', { class: 'num hide-sm' }, r.q3 === '0-0' && r.q4 === '0-0' ? '–' : `${r.q3} / ${r.q4}`),
        h('td', { class: 'num' }, `${r.wab > 0 ? '+' : ''}${r.wab.toFixed(1)}`)
      )
    );
  });
  root.append(
    cardSub(
      'If the season ended today',
      `At-large order on today’s résumés (December résumés are thin, so expect big moves). ${leaders.length} conference leaders who would take automatic bids are left out of this list.`,
      h(
        'div',
        { class: 'table-wrap' },
        h(
          'table',
          { class: 'data today-table' },
          h(
            'thead',
            null,
            h(
              'tr',
              null,
              h('th', { class: 'num' }, '#'),
              h('th', null, 'Team'),
              h('th', { class: 'num' }, 'Record'),
              h('th', { class: 'num hide-sm' }, 'Rating'),
              h('th', { class: 'num' }, 'Q1'),
              h('th', { class: 'num hide-sm' }, 'Q2'),
              h('th', { class: 'num hide-sm' }, 'Q3 / Q4'),
              h('th', { class: 'num' }, 'WAB')
            )
          ),
          h('tbody', null, body)
        )
      ),
      h(
        'details',
        { class: 'table-toggle small' },
        h('summary', null, `Conference leaders (${leaders.length}) that would be automatic bids today`),
        h('p', { class: 'chip-row' }, leaders.map((r) => h('span', { class: 'chip' }, teamLink(app, r.id))))
      ),
      h(
        'p',
        { class: 'muted small' },
        'Q1–Q4 are wins and losses by opponent quality and site, the same cutoffs the NCAA uses (e.g. Quad 1 = home vs. top 30, neutral vs. top 50, away vs. top 75). WAB is wins above bubble: wins minus what a bubble-level team would expect against the same schedule.'
      )
    )
  );
  return root;
}
