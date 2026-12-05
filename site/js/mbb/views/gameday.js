// Basketball Game Day: pick a day, see the games that move OSU's tournament odds.
import { h, pct, pts, dayKey, todayKey, dayName, dayLong, dayShort } from '../../util.js';
import { cardSub, gameLine, teamLink, stat } from '../../components.js';
import { impact, reasons, osuGameImpact } from '../rooting.js';

export function gamesOn(app, key) {
  return app.ctx.games.filter((g) => g.status !== 'canceled' && dayKey(g.date) === key);
}

export function nextGameDay(app, fromKey = todayKey()) {
  let best = null;
  for (const g of app.ctx.games) {
    if (g.status === 'post' || g.status === 'canceled') continue;
    const k = dayKey(g.date);
    if (k >= fromKey && (!best || k < best)) best = k;
  }
  return best;
}

function tierChip(tier, approx) {
  return h(
    'span',
    { class: `tier tier-${tier.key}`, title: `Impact: ${tier.label}${approx ? ' (estimate)' : ''}` },
    h('span', { class: 'tier-dots', 'aria-hidden': 'true' }, [0, 1, 2].map((i) => h('i', { class: i < tier.dots ? 'on' : null }))),
    tier.label
  );
}

function wentOurWay(g, side) {
  if (g.status !== 'post') return null;
  return (side === 'home') === g.hs > g.as;
}

function osuRow(app, g) {
  const im = osuGameImpact(app, g.id);
  const isHome = g.home === app.focus;
  let banner = 'Beavers play';
  if (g.status === 'in') banner = 'Beavers are playing';
  if (g.status === 'post') banner = (isHome && g.hs > g.as) || (!isHome && g.as > g.hs) ? 'Beavers won' : 'Beavers lost';
  return h(
    'li',
    { class: 'watch-row osu' },
    h('div', { class: 'watch-head' }, h('span', { class: 'osu-banner' }, teamLink(app, app.focus, { rank: false }), h('strong', null, ` ${banner}`))),
    gameLine(app, g.id),
    g.status !== 'post' && im.ifWin != null
      ? h('div', { class: 'stats tight' }, stat('Tournament odds with a win', pct(im.ifWin)), stat('With a loss', pct(im.ifLose)))
      : null
  );
}

function watchRow(app, g, im) {
  const went = wentOurWay(g, im.side);
  const head = h(
    'div',
    { class: 'watch-head' },
    h('div', { class: 'root-pick' }, h('span', { class: 'muted small' }, went == null ? 'Root for' : 'Rooted for'), im.team.id && im.team.id !== 'FCS' ? teamLink(app, im.team.id, { full: true }) : h('span', null, im.team.location)),
    went == null ? tierChip(im.tier, im.approx) : h('span', { class: `went ${went ? 'yes' : 'no'}` }, went ? '✓ Went OSU’s way' : '✗ Didn’t go OSU’s way')
  );
  const nums =
    im.ifWin != null
      ? h(
          'div',
          { class: 'watch-nums small' },
          h('span', null, 'OSU’s odds: '),
          h('strong', null, `${pct(im.ifLose, { digits: 1 })} → ${pct(im.ifWin, { digits: 1 })}`),
          h('span', { class: 'muted' }, ` with a${/^[AEIOU]/i.test(im.team.location || '') ? 'n' : ''} ${im.team.location || im.team.abbr} win`)
        )
      : im.gain > 0
        ? h('div', { class: 'watch-nums small muted' }, `About ${pts(im.gain, { digits: 1 })} for OSU (estimate)`)
        : null;
  return h(
    'li',
    { class: `watch-row tier-${im.tier.key}${g.status === 'in' ? ' is-live' : ''}${g.status === 'post' ? ' is-final' : ''}` },
    head,
    gameLine(app, g.id),
    nums,
    im.tier.key !== 'none' ? h('ul', { class: 'why small muted' }, reasons(app, g.id, im.side).map((x) => h('li', null, x))) : null
  );
}

/** Rows for one day. limit = max mattering rows (the rest fold away). */
export function dayList(app, key, { limit = Infinity } = {}) {
  const F = app.focus;
  const games = gamesOn(app, key);
  const osu = games.filter((g) => g.home === F || g.away === F);
  const rest = games.filter((g) => !osu.includes(g)).map((g) => ({ g, im: impact(app, g.id) }));
  const order = (x) => (x.g.status === 'in' ? 0 : x.g.status === 'pre' ? 1 : 2);
  rest.sort((a, b) => order(a) - order(b) || b.im.gain - a.im.gain || (a.g.date < b.g.date ? -1 : 1));
  const matters = rest.filter((x) => x.im.tier.key !== 'none');
  const noEffect = rest.filter((x) => x.im.tier.key === 'none');
  const shown = matters.slice(0, limit);
  const hidden = matters.length - shown.length;
  const finals = matters.filter((x) => x.g.status === 'post');
  const good = finals.filter((x) => wentOurWay(x.g, x.im.side)).length;

  const parts = [h('ol', { class: 'watch-list' }, osu.map((g) => osuRow(app, g)), shown.map((x) => watchRow(app, x.g, x.im)))];
  if (!osu.length && !matters.length) parts.unshift(h('p', { class: 'muted' }, games.length ? 'Nothing on this day moves OSU’s odds in a way the model can see.' : 'No Division I games.'));
  if (finals.length) parts.push(h('p', { class: 'tally small' }, `${dayName(key) === 'Today' ? 'So far today' : 'Results'}: ${good} of ${finals.length} game${finals.length === 1 ? '' : 's'} that mattered went OSU’s way.`));
  if (hidden > 0) parts.push(h('p', { class: 'small' }, h('a', { class: 'more', href: `#/mbb/gameday/${key}` }, `${hidden} more that matter →`)));
  if (noEffect.length) {
    const d = h('details', { class: 'no-effect small' }, h('summary', null, `${noEffect.length} more game${noEffect.length === 1 ? '' : 's'} with no real effect`));
    d.addEventListener('toggle', () => {
      if (d.open && d.childElementCount === 1) d.append(h('div', { class: 'game-list' }, noEffect.map((x) => gameLine(app, x.g.id, { showMeter: false }))));
    });
    parts.push(d);
  }
  return { el: h('div', { class: 'day-list' }, parts), count: games.length, matters: matters.length + osu.length };
}

// The card at the top of the Odds page.
export function todayCard(app) {
  const key = todayKey();
  const games = gamesOn(app, key);
  const card = h('section', { class: 'card today-card' });
  if (!games.length) {
    const next = nextGameDay(app, key);
    card.append(h('div', { class: 'card-head' }, h('h2', null, 'Games today'), h('p', { class: 'muted small' }, dayLong(key))));
    if (!next) {
      card.append(h('p', { class: 'muted' }, 'No more games before Selection Sunday.'));
      return card;
    }
    card.append(h('p', null, `No Division I games today. Next up ${dayName(next)}.`), h('a', { class: 'more', href: `#/mbb/gameday/${next}` }, `See ${dayName(next)}’s games →`));
    return card;
  }
  const { el, count, matters } = dayList(app, key, { limit: 4 });
  card.append(
    h('div', { class: 'card-head' }, h('h2', null, 'Games today'), h('p', { class: 'muted small' }, `${dayLong(key)} · ${count} game${count === 1 ? '' : 's'}, ${matters} that matter${matters === 1 ? 's' : ''} to OSU`)),
    el,
    h('a', { class: 'more', href: `#/mbb/gameday/${key}` }, 'Full game day guide →')
  );
  return card;
}

export function renderGameDay(app, params = []) {
  const root = h('div', { class: 'view gameday' });
  const today = todayKey();
  let key = params[0] && /^\d{4}-\d{2}-\d{2}$/.test(params[0]) ? params[0] : null;
  if (!key) key = gamesOn(app, today).length ? today : nextGameDay(app, today) || today;
  // yesterday through six days out
  const base = new Date(`${today}T12:00:00`);
  const days = [];
  for (let k = -1; k <= 6; k++) days.push(dayKey(new Date(base.getTime() + k * 86400e3)));
  if (!days.includes(key)) days.push(key);
  days.sort();

  root.append(
    h(
      'section',
      { class: 'card' },
      h('p', { class: 'eyebrow' }, 'Game day guide'),
      h('h1', null, `${dayName(key) === 'Today' ? 'Today' : dayName(key)} · ${dayLong(key).replace(/^[A-Za-z]+, /, '')}`),
      h(
        'nav',
        { class: 'day-chips', 'aria-label': 'Pick a day' },
        days.map((d) => {
          const n = gamesOn(app, d).length;
          const label = dayName(d) === 'Today' || dayName(d) === 'Tomorrow' || dayName(d) === 'Yesterday' ? dayName(d) : dayShort(d).split(',')[0];
          return h(
            'a',
            { class: `chip day-chip${d === key ? ' on' : ''}${n ? '' : ' empty'}`, href: `#/mbb/gameday/${d}`, 'aria-current': d === key ? 'date' : null },
            h('span', null, label),
            h('span', { class: 'chip-count' }, n ? String(n) : '–')
          );
        })
      ),
      h(
        'p',
        { class: 'muted small' },
        'For the next three days the model plays each big game out twice with the same luck, once with each team winning, and shows OSU’s odds both ways. Further out, impacts are estimates from the main run. Live scores update on their own while this page is open.'
      ),
      app.live.active ? h('p', { class: 'small' }, h('span', { class: 'pill live' }, h('span', { class: 'dot' }), 'Games in progress'), ' scores and odds refresh about every minute') : null
    )
  );
  const { el, count, matters } = dayList(app, key);
  root.append(cardSub(`${dayName(key)}’s games`, count ? `${count} game${count === 1 ? '' : 's'} · ${matters} that matter${matters === 1 ? 's' : ''} to OSU` : null, el));

  // biggest games later on (paired runs from the build)
  const later = app.snap.leverage.later
    .map((x) => ({ g: app.game(x.id), im: impact(app, x.id) }))
    .filter((x) => x.g && x.im && x.g.status === 'pre' && dayKey(x.g.date) > days[days.length - 1])
    .sort((a, b) => b.im.gain - a.im.gain)
    .slice(0, 8);
  if (later.length) {
    root.append(
      cardSub(
        'Biggest games still to come',
        'The next month, ranked by how much each result swings OSU’s odds',
        h(
          'ol',
          { class: 'root-items' },
          later.map(({ g, im }) =>
            h(
              'li',
              { class: 'root-item' },
              h(
                'div',
                { class: 'root-head' },
                h('div', { class: 'root-pick' }, h('span', { class: 'muted small' }, `${dayShort(dayKey(g.date))} · root for`), teamLink(app, im.team.id, { full: true })),
                h('div', { class: 'root-gain' }, h('strong', null, pts(im.gain, { digits: 1 })), h('span', { class: 'muted small' }, ` ${im.tier.label}`))
              ),
              gameLine(app, g.id)
            )
          )
        )
      )
    );
  }
  return root;
}
