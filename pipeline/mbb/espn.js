// Men's basketball ESPN fetching. Raw scoreboards are up to 2 MB a day, so the cache keeps only
// the parsed games (a few KB). A finished day (every game final or canceled, and at least two
// days old) never expires; anything newer is refetched after maxAgeMs.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getJson, mapLimit, CACHE_DIR } from '../espn.js';
import { parseEvent, scoreboardUrl, daysBetween } from '../../site/engine/mbb/espn.js';

export { mapLimit, getJson };

const MBB_CACHE = join(CACHE_DIR, 'mbb');
const WEB = 'https://site.web.api.espn.com/apis/v2/sports/basketball/mens-college-basketball';
const FITT = 'https://site.web.api.espn.com/apis/fitt/v3/sports/basketball/mens-college-basketball';
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball';

async function readCache(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

async function writeCache(file, body) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ fetchedAt: Date.now(), ...body }));
}

const settled = (g) => g.status === 'post' || g.status === 'canceled';

export async function dayGames(day, { maxAgeMs = 5 * 60e3 } = {}) {
  const file = join(MBB_CACHE, `sb-${day}.json`);
  const c = await readCache(file);
  if (c) {
    const old = Date.now() - Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8)) > 2.5 * 86400e3;
    const final = old && c.games.every(settled);
    if (final || Date.now() - c.fetchedAt < maxAgeMs) return c.games;
  }
  const body = await getJson(scoreboardUrl(day));
  const games = (body?.events || []).map(parseEvent).filter(Boolean);
  await writeCache(file, { games });
  return games;
}

/** Every game from day `from` to day `to` (YYYYMMDD), deduped by id. */
export async function rangeGames(from, to, { maxAgeMs, limit = 4 } = {}) {
  const days = daysBetween(from, to);
  const pages = await mapLimit(days, limit, (d) => dayGames(d, { maxAgeMs }));
  const seen = new Set();
  const out = [];
  for (const p of pages)
    for (const g of p) {
      if (seen.has(g.id)) continue;
      seen.add(g.id);
      out.push(g);
    }
  return out;
}

/** Conference membership for a season: [{id, name, short, teams:[id]}]. */
export async function standings(season, { maxAgeMs = 6 * 3600e3 } = {}) {
  const file = join(MBB_CACHE, `standings-${season}.json`);
  const c = await readCache(file);
  if (c && (season < 2027 || Date.now() - c.fetchedAt < maxAgeMs)) return c.confs;
  const body = await getJson(`${WEB}/standings?group=50&season=${season}`);
  const confs = (body?.children || []).map((x) => ({
    id: String(x.id),
    name: x.name,
    short: x.abbreviation,
    teams: (x.standings?.entries || []).map((e) => String(e.team.id)),
  }));
  await writeCache(file, { confs });
  return confs;
}

/** AP / Coaches polls: {ap:{id:rank}, coaches:{id:rank}, others:{id:votes}, week}. */
export async function polls({ maxAgeMs = 3 * 3600e3 } = {}) {
  const file = join(MBB_CACHE, 'rankings.json');
  const c = await readCache(file);
  if (c && Date.now() - c.fetchedAt < maxAgeMs) return c.polls;
  const body = await getJson(`${SITE}/rankings`);
  const out = { ap: {}, coaches: {}, apVotes: {}, week: body?.latestWeek?.number ?? null };
  for (const r of body?.rankings || []) {
    const k = r.type === 'ap' || /AP/i.test(r.name || '') ? 'ap' : /Coaches/i.test(r.name || '') ? 'coaches' : null;
    if (!k) continue;
    for (const x of r.ranks || []) out[k][String(x.team.id)] = x.current;
    if (k === 'ap') for (const x of r.others || []) out.apVotes[String(x.team.id)] = x.points;
  }
  await writeCache(file, { polls: out });
  return out;
}

/** ESPN BPI and strength of record, for the cross-check only: {id: {bpi, bpiRank, sor}}. */
export async function bpi({ maxAgeMs = 6 * 3600e3 } = {}) {
  const file = join(MBB_CACHE, 'bpi.json');
  const c = await readCache(file);
  if (c && Date.now() - c.fetchedAt < maxAgeMs) return c.bpi;
  const out = {};
  try {
    const body = await getJson(`${FITT}/powerindex?limit=400`);
    const cats = body?.categories || [];
    const colOf = (cat, name) => (cat?.names || cat?.labels || []).indexOf(name);
    for (const t of body?.teams || []) {
      const id = String(t.team?.id);
      const row = { };
      for (const [k, cat] of (t.categories || []).entries()) {
        const def = cats[k];
        const vals = cat.values || [];
        const tryName = (n) => {
          const i = colOf(def, n);
          return i >= 0 ? vals[i] : undefined;
        };
        if (def?.name === 'bpi') {
          row.bpi = tryName('bpi');
          row.bpiRank = tryName('bpirank');
        }
        if (def?.name === 'resume') row.sorRank = tryName('sorrank');
      }
      out[id] = row;
    }
  } catch {
    /* optional */
  }
  await writeCache(file, { bpi: out });
  return out;
}
