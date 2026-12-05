# Dam Odds

How likely is Oregon State to make the College Football Playoff, and the NCAA basketball
tournament?

**Live site:** https://bnichols024.github.io/dam-odds/ (Football / Basketball switch at the top)

## Basketball: the 2027 NCAA tournament
The field grows to 76 teams in 2027. Dam Odds simulates the rest of the men's season thousands of
times: every remaining game, every conference's standings and tournament (the Pac-12's Las Vegas
bracket in full), then a selection model trained on every NET-era field (2019, 2021-2026) picks the
at-large teams.

- **Odds**: OSU's chance to make it, split into the Pac-12 auto bid and an at-large, odds by final
  record, every game left, who to root for and who's in the way.
- **Game Day**: each day's games ranked by how much they move OSU's odds, with live scores.
- **The Bubble**: every contender's odds and the field "if the season ended today".
- **Pac-12**: standings, tournament seed odds, Las Vegas odds and likely finals.
- **What-If**: force results or a Pac-12 champion and re-simulate in the browser.
- **How it works**: the model, its backtest and its assumptions.

## Football: the 2026 College Football Playoff
In 2026 the Beavers play in the new Pac-12, a Group of 6 league. One CFP spot goes to the
highest-ranked G6 team in the committee's final ranking. The football pages simulate the season,
pick every league's title-game teams, and run a committee model trained on every final CFP
ranking from 2014 to 2025 to see who gets that spot.

- **Odds**, **Game Day**, **The Race** (every G6 contender), **What-If**, **Pac-12**, **How it
  works**.

## How it runs
- `site/` is a static site (no build step). The simulators in `site/engine/` (football) and
  `site/engine/mbb/` (basketball) run in a Web Worker for what-ifs and live updates.
- `pipeline/build.js` and `pipeline/mbb/build.js` pull ESPN's public data, fit ratings, run the
  sims and write `site/data/` and `site/data/mbb/`. GitHub Actions runs them on a schedule
  (`.github/workflows/refresh.yml`, `refresh-mbb.yml`).
- `pipeline/train.js` and `pipeline/mbb/train.js` refit the selection models on past seasons
  (rarely needed).

```sh
npm test
node pipeline/mbb/train.js             # basketball model -> site/data/mbb/model.json
SIMS=2000 node pipeline/mbb/build.js   # basketball snapshot -> site/data/mbb/snapshot.json
node pipeline/train.js                 # football committee model -> site/data/model.json
node pipeline/build.js                 # football snapshot -> site/data/snapshot.json
python3 -m http.server 8799 --directory site
```

Unofficial fan project. Not affiliated with Oregon State University, the Pac-12, the CFP or the
NCAA.
