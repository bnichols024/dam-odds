// What-If: lock results, re-simulate the season in the browser.
import { h, pct, pts, clear, shortDate } from '../../util.js';
import { cardSub, delta, teamLink, logo } from '../../components.js';
import { barList } from '../../charts.js';
import { PAC12, SEED } from '../const.js';

// Kept across re-renders (live updates, navigation) so picks aren't lost.
const state = { forced: {}, forceTeams: {}, forcedChamp: {}, scope: 'osu', result: null, baseline: null, baselineKey: null, running: false, timer: null, error: null, expanded: false };
const N = 2500;

export function renderWhatIf(app) {
  const F = app.focus;
  const root = h('div', { class: 'view whatif', 'data-busy': '1' });
  const resultBox = h('div', { class: 'whatif-result' });
  const isEmpty = () => !Object.keys(state.forced).length && !Object.keys(state.forceTeams).length && !Object.keys(state.forcedChamp).length;

  const schedule = () => {
    clearTimeout(state.timer);
    state.timer = setTimeout(runNow, 250);
  };
  const runNow = async () => {
    if (isEmpty()) {
      state.result = null;
      drawResult();
      return;
    }
    state.running = true;
    drawResult();
    try {
      // a paired baseline (same size and seed) so the change isn't simulation noise
      if (!state.baseline || state.baselineKey !== app.inputKey) {
        state.baseline = await app.sim({ n: N, seed: SEED });
        state.baselineKey = app.inputKey;
      }
      state.result = await app.sim({ n: N, seed: SEED, forced: state.forced, forceTeams: state.forceTeams, forcedChamp: state.forcedChamp });
      state.error = null;
    } catch (err) {
      state.error = String(err.message || err);
    }
    state.running = false;
    drawResult();
  };

  function drawResult() {
    clear(resultBox);
    const head = app.sum;
    if (!state.result && !state.running) {
      resultBox.append(
        h(
          'div',
          { class: 'card result-card empty' },
          h('h2', null, 'Your scenario'),
          h('p', { class: 'muted' }, `Pick winners below or use a quick scenario. The odds update on their own (${N.toLocaleString()} simulated seasons per change, about two seconds).`),
          h('div', { class: 'hero-num small-hero' }, pct(head.focus.make)),
          h('p', { class: 'muted small' }, 'Oregon State’s tournament odds with nothing changed')
        )
      );
      return;
    }
    const raw = state.result || state.lastResult;
    if (state.result) state.lastResult = state.result;
    const base = state.baseline;
    const sh = (x, b, h0) => Math.max(0, Math.min(1, h0 + (x - b)));
    const card = h('div', {
      class: `card result-card${state.running ? ' stale' : ''}${state.expanded ? ' expanded' : ''}`,
      role: 'button',
      tabindex: 0,
      'aria-expanded': state.expanded ? 'true' : 'false',
      onclick: (e) => {
        if (e.target.closest('a')) return;
        state.expanded = !state.expanded;
        card.classList.toggle('expanded', state.expanded);
        card.setAttribute('aria-expanded', state.expanded ? 'true' : 'false');
      },
    });
    card.append(
      h('div', { class: 'card-head' }, h('h2', null, 'Your scenario'), state.running ? h('span', { class: 'pill' }, 'Simulating…') : h('span', { class: 'expand-hint muted small' }, state.expanded ? 'Tap to shrink' : 'Tap for details'))
    );
    if (state.error) card.append(h('p', { class: 'notice warn' }, state.error));
    if (raw && base) {
      const make = sh(raw.focus.make, base.focus.make, head.focus.make);
      const auto = sh(raw.focus.auto, base.focus.auto, head.focus.auto);
      const open = sh(raw.focus.make - raw.focus.opening, base.focus.make - base.focus.opening, head.focus.make - head.focus.opening);
      card.append(
        h('div', { class: 'hero-row' }, h('div', { class: 'hero-num small-hero' }, pct(make)), h('div', { class: 'hero-side' }, delta(make - head.focus.make), h('div', { class: 'muted small' }, `from ${pct(head.focus.make)}`))),
        h(
          'div',
          { class: 'stats' },
          h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Win the Pac-12 tournament'), h('div', { class: 'stat-value' }, pct(auto)), h('div', { class: 'stat-note' }, pts(auto - head.focus.auto, { digits: 1 }))),
          h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, 'Skip the Opening Round'), h('div', { class: 'stat-value' }, pct(open)))
        )
      );
      const ids = Object.keys(app.sum.conf?.seeds || {}).sort((a, b) => (raw.teams[b]?.make ?? 0) - (raw.teams[a]?.make ?? 0));
      card.append(
        h('h3', null, 'Pac-12 teams in this scenario'),
        barList(
          ids.map((id) => {
            const v = sh(raw.teams[id].make, base.teams[id].make, head.teams[id].make);
            return { label: teamLink(app, id, { full: true, rank: false }), value: v, text: `${pct(v)} (${pts(v - head.teams[id].make, { digits: 1 })})`, emphasis: id === F, color: id === F ? 'var(--accent)' : 'var(--series-1)' };
          }),
          { max: 1 }
        )
      );
    }
    resultBox.append(card);
  }

  // ---- controls ----
  const controls = h('div', { class: 'whatif-controls' });
  const drawControls = () => {
    clear(controls);
    controls.append(
      cardSub(
        'Quick scenarios',
        null,
        h(
          'div',
          { class: 'chip-row' },
          chip('Beavers win every game left', state.forceTeams[F] === 'win', () => setTeam(F, state.forceTeams[F] === 'win' ? null : 'win')),
          chip('Beavers win the Pac-12 tournament', state.forcedChamp[PAC12] === F, () => {
            if (state.forcedChamp[PAC12] === F) delete state.forcedChamp[PAC12];
            else state.forcedChamp[PAC12] = F;
            drawControls();
            schedule();
          }),
          chip('Reset everything', false, () => {
            state.forced = {};
            state.forceTeams = {};
            state.forcedChamp = {};
            drawControls();
            schedule();
          })
        ),
        h('p', { class: 'small muted' }, 'Winning the Pac-12 tournament means the automatic bid, so the odds jump to 100%. The interesting question is how many regular-season wins make the at-large path safe.')
      )
    );
    // Pac-12 tournament champion
    const pac = Object.keys(app.sum.conf?.seeds || {}).sort((a, b) => (app.sum.teams[b]?.auto ?? 0) - (app.sum.teams[a]?.auto ?? 0));
    controls.append(
      cardSub(
        'Who wins Las Vegas?',
        'Pick the Pac-12 tournament champion (they win every tournament game they play)',
        h(
          'div',
          { class: 'chip-row' },
          chip('Sim', !state.forcedChamp[PAC12], () => {
            delete state.forcedChamp[PAC12];
            drawControls();
            schedule();
          }),
          pac.map((id) =>
            chip(app.T(id).abbr, state.forcedChamp[PAC12] === id, () => {
              state.forcedChamp[PAC12] = id;
              drawControls();
              schedule();
            })
          )
        )
      )
    );
    // single games
    const open = app.ctx.games.filter((g) => g.status !== 'post' && g.status !== 'canceled');
    const pacGame = (g) => app.T(g.home).conf === PAC12 && app.T(g.away).conf === PAC12;
    const bubbleTeam = (id) => {
      const o = app.sum.teams[id];
      return o && o.make > 0.1 && o.make < 0.95 && o.atLarge > 0.05;
    };
    const scopes = {
      osu: { label: 'Oregon State', test: (g) => g.home === F || g.away === F },
      pac: { label: 'All Pac-12', test: (g) => g.home === F || g.away === F || pacGame(g) },
      bubble: { label: 'Bubble teams', test: (g) => bubbleTeam(g.home) && bubbleTeam(g.away) },
    };
    const list = open.filter(scopes[state.scope].test).slice(0, 120);
    const byMonth = new Map();
    for (const g of list) {
      const k = new Date(g.date).toLocaleDateString(undefined, { month: 'long' });
      if (!byMonth.has(k)) byMonth.set(k, []);
      byMonth.get(k).push(g);
    }
    controls.append(
      cardSub(
        'Pick games',
        `${list.length} remaining game${list.length === 1 ? '' : 's'}`,
        h(
          'div',
          { class: 'chip-row' },
          Object.entries(scopes).map(([k, v]) =>
            chip(v.label, state.scope === k, () => {
              state.scope = k;
              drawControls();
            })
          )
        ),
        [...byMonth.entries()].map(([m, gs]) => h('div', { class: 'week-group' }, h('h3', null, m), gs.map((g) => gamePicker(g))))
      )
    );
  };

  function gamePicker(g) {
    const away = app.side(g.id, 'away');
    const home = app.side(g.id, 'home');
    const pH = app.homeProb(g.id);
    const cur = state.forced[g.id] || null;
    const lock = state.forceTeams[g.home] || state.forceTeams[g.away];
    return h(
      'div',
      { class: `pick-row${cur ? ' set' : ''}` },
      h(
        'div',
        { class: 'pick-teams small' },
        h('span', { class: 'muted' }, `${shortDate(g.date)} `),
        logo(away.espnId || away.id, 16, away.color),
        h('span', null, away.abbr),
        h('span', { class: 'muted' }, g.neutral ? ' vs ' : ' @ '),
        logo(home.espnId || home.id, 16, home.color),
        h('span', null, home.abbr),
        pH != null ? h('span', { class: 'muted' }, ` · ${home.abbr} ${pct(pH)}`) : null
      ),
      seg(
        [
          ['away', away.abbr],
          [null, 'Sim'],
          ['home', home.abbr],
        ],
        cur,
        (v) => {
          if (v) state.forced[g.id] = v;
          else delete state.forced[g.id];
          drawControls();
          schedule();
        },
        lock ? 'Set by a whole-season pick' : null
      )
    );
  }

  function setTeam(id, v) {
    if (v) state.forceTeams[id] = v;
    else delete state.forceTeams[id];
    drawControls();
    schedule();
  }

  drawControls();
  drawResult();
  root.append(
    h(
      'section',
      { class: 'card' },
      h('p', { class: 'eyebrow' }, 'Scenario builder'),
      h('h1', null, 'What has to happen?'),
      h('p', { class: 'muted' }, 'Lock in results and re-run the season. Everything you don’t pick is still simulated, including every conference tournament and the committee’s vote.')
    ),
    h('div', { class: 'whatif-layout' }, h('div', { class: 'whatif-side' }, resultBox), controls)
  );
  return root;
}

function chip(label, on, onclick) {
  return h('button', { type: 'button', class: `chip${on ? ' on' : ''}`, 'aria-pressed': on ? 'true' : 'false', onclick }, label);
}

function seg(options, value, onPick, note) {
  return h(
    'div',
    { class: 'seg-ctl', role: 'group', title: note || null },
    options.map(([v, label]) => h('button', { type: 'button', class: v === value ? 'on' : null, 'aria-pressed': v === value ? 'true' : 'false', onclick: () => onPick(v) }, label))
  );
}
