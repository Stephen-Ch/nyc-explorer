// Weak signal: the walk and points-of-interest files come through __nycFetch. A file is given up only when NO file has
// received anything for 12 s (one shared count, so a file queued behind a big one is not cut off), then tried once more.
// Ticks are counted, not clock time, so a locked phone does not use up the wait. Same code as the party's party-home.js.
(function () {
  const TICK_MS = 500;
  const IDLE_TICKS = 24;
  const pending = new Set();
  let idle = 0;
  let ticker = null;
  function watch(ac) {
    if (!pending.size) idle = 0;
    pending.add(ac);
    ticker = ticker || setInterval(() => {
      idle += 1;
      if (idle < IDLE_TICKS) return;
      idle = 0;
      [...pending].forEach((one) => one.abort());
    }, TICK_MS);
  }
  function unwatch(ac) {
    pending.delete(ac);
    if (!pending.size) { clearInterval(ticker); ticker = null; }
  }
  async function fetchWhole(url) {
    const ac = new AbortController();
    watch(ac);
    try {
      const response = await fetch(url, { cache: 'no-store', signal: ac.signal });
      idle = 0;
      const reader = response.body.getReader();
      const parts = [];
      for (;;) {
        const { done, value } = await reader.read();
        idle = 0;
        if (done) break;
        parts.push(value);
      }
      return new Response(new Blob(parts), { status: response.status });
    } finally { unwatch(ac); }
  }
  window.__nycFetch = (url) => fetchWhole(url)
    .catch(() => new Promise((resolve) => setTimeout(resolve, 1000)).then(() => fetchWhole(url)));
})();
