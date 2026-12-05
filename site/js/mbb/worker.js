// Runs basketball simulations off the main thread so the page stays responsive on phones.
import { prepare, run, summarize, leverage } from '../../engine/mbb/sim.js';

const cache = new Map(); // key -> ctx (published input + the latest live one)

function ctxFor(input, key) {
  if (!cache.has(key)) {
    if (cache.size >= 2) for (const k of cache.keys()) if (k !== 'base') cache.delete(k);
    cache.set(key, prepare(input));
  }
  return cache.get(key);
}

self.onmessage = (e) => {
  const { id, type, input, key, opts = {}, gameIds } = e.data;
  try {
    const ctx = ctxFor(input, key);
    if (type === 'run') {
      const res = run(ctx, opts);
      self.postMessage({ id, ok: true, summary: summarize(ctx, res) });
    } else if (type === 'leverage') {
      const out = leverage(ctx, gameIds, {
        n: opts.n || 2000,
        seed: opts.seed || 777,
        onProgress: (p) => self.postMessage({ id, progress: p }),
      });
      self.postMessage({ id, ok: true, leverage: out });
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.stack ? err.stack : err) });
  }
};
