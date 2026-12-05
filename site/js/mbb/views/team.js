// One team: tournament odds, résumé today, schedule.
import { h, pct } from '../../util.js';
import { cardSub, stat, gameLine, logo, teamLink } from '../../components.js';
import { segBar } from '../../charts.js';

export function renderTeam(app, params = []) {
  const id = params[0];
  const t = app.T(id);
  const o = app.sum.teams[id];
  const root = h('div', { class: 'view team-view' });
  if (!o) {
    root.append(h('section', { class: 'card' }, h('h1', null, 'Team not found'), h('a', { class: 'more', href: '#/mbb/odds' }, 'Back to the odds')));
    return root;
  }
  const r = app.nowRows.get(id);
  root.append(
    h(
      'section',
      { class: 'card hero' },
      h(
        'div',
        { class: 'hero-top' },
        h(
          'div',
          { class: 'hero-id' },
          logo(id, 56, t.color),
          h('div', null, h('p', { class: 'eyebrow' }, `${app.confName(t.conf)} · ${t.record} (${t.confRecord} conf)${t.ap ? ` · AP #${t.ap}` : ''}`), h('h1', { class: 'hero-label' }, t.name))
        )
      ),
      h('div', { class: 'hero-row' }, h('div', { class: 'hero-num' }, pct(o.make)), h('div', { class: 'hero-side' }, h('div', null, 'to make the NCAA tournament'))),
      segBar(
        [
          { label: 'Conference champion', value: o.auto, color: 'var(--accent)' },
          { label: 'At-large', value: o.atLarge, color: 'var(--series-1)' },
        ],
        { total: Math.max(o.make, 0.0001) }
      ),
      h(
        'div',
        { class: 'stats' },
        stat('Automatic bid', pct(o.auto)),
        stat('At-large', pct(o.atLarge)),
        stat('Projected record', `${Math.round(o.w)}-${Math.round(o.l)}`),
        stat('Power rating', `#${t.ratingRank}`, `${t.rating > 0 ? '+' : ''}${t.rating} pts`),
        t.bpiRank ? stat('ESPN BPI', `#${t.bpiRank}`, t.sorRank ? `SOR #${t.sorRank}` : null) : null
      ),
      t.ineligible ? h('p', { class: 'notice warn' }, `${t.ineligible}: not eligible for the NCAA tournament.`) : null
    )
  );
  if (r) {
    root.append(
      cardSub(
        'Résumé today',
        'The model’s version of the team sheet',
        h(
          'div',
          { class: 'stats' },
          stat('Quad 1', r.q1),
          stat('Quad 2', r.q2),
          stat('Quad 3', r.q3),
          stat('Quad 4', r.q4),
          stat('WAB', `${r.wab > 0 ? '+' : ''}${r.wab.toFixed(1)}`),
          stat('At-large order today', r.leader ? 'Conf. leader' : `#${r.alRank}`, r.leader ? null : `of ${app.snap.field.atLarge} spots`)
        )
      )
    );
  }
  const games = app.teamGames(id);
  root.append(
    cardSub(
      'Schedule',
      `${games.filter((g) => g.status === 'post').length} played, ${games.filter((g) => g.status !== 'post' && g.status !== 'canceled').length} left (conference tournament not shown)`,
      h('div', { class: 'game-list' }, games.map((g) => gameLine(app, g.id)))
    )
  );
  root.append(h('p', null, h('a', { class: 'more', href: '#/mbb/bubble' }, 'See the whole bubble →'), ' ', teamLink(app, app.focus, { full: true })));
  return root;
}
