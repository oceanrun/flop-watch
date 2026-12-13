// Only the GitHub Pages release embeds this function. No client library or token.
export const usageIndex = {
  schema: 'flop-watch.counters.v1',
  site: 'https://oceanrun.github.io/flop-watch/',
  startedUTC: '2026-12-13',
  scope: 'Cumulative page loads. Each measure counts at most once per document.',
  method: 'GET',
  response: 'Read value as a non-negative integer. A missing key has no recorded total. Treat other failures as unknown.',
  limits: 'Public, unaudited counts. Includes tests, repeats and possible automation. Excludes direct file requests and offline tools. Inactive counters can expire.',
  counters: {
    views: {label: 'Page views', description: 'Opens and reloads',
      read: 'https://abacus.jasoncameron.dev/get/oceanrun.github.io/flop-watch-v1-views'},
    used: {label: 'Views with tool use', description: 'At least one tool or data click',
      read: 'https://abacus.jasoncameron.dev/get/oceanrun.github.io/flop-watch-v1-used'},
    data: {label: 'Views with data clicks', description: 'Snapshot or schema button',
      read: 'https://abacus.jasoncameron.dev/get/oceanrun.github.io/flop-watch-v1-data'}
  }
};

export function sharedUsage(index, {location, navigator, request, timeout = 5000}) {
  const {site, counters, startedUTC} = index;
  const path = location.origin + location.pathname;
  const privacy = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
  const published = [site, site + 'index.html', site + 'recovery/', site + 'recovery/index.html'];
  const mode = !published.includes(path) ? 'offline'
    : privacy ? 'private'
    : new URLSearchParams(location.search).get('stats') === 'read' ? 'read' : 'count';
  const sent = new Map();
  const names = Object.keys(counters);
  async function query(name, increment) {
    const read = counters[name].read;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await request(increment ? read.replace('/get/', '/hit/') : read, {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
        cache: 'no-store', mode: 'cors', keepalive: increment, signal: controller.signal
      });
      const body = await response.json();
      if (!increment && response.status === 404 && body?.error === 'Key not found') {
        return {state: 'no_record', value: null};
      }
      if (response.status === 200 && Number.isSafeInteger(body?.value) && body.value >= (increment ? 1 : 0)) {
        return {state: 'ok', value: body.value};
      }
    } catch { /* Reporting must never interrupt the dashboard or repeat a write. */ }
    finally { clearTimeout(timer); }
    return {state: 'unavailable', value: null};
  }
  function once(name) {
    if (mode === 'count' && !sent.has(name)) sent.set(name, query(name, true));
  }
  function record(tool) {
    if (!['planner', 'filter', 'refill', 'vouchers', 'snapshot', 'schema'].includes(tool)) return;
    once('used');
    if (tool === 'snapshot' || tool === 'schema') once('data');
  }
  function open() { once('views'); }
  let inFlight;
  async function collect() {
    const result = {schema: 'flop-watch.shared.v1', mode, startedUTC, asOf: null,
      status: mode, totals: {}, states: {}, unconfirmed: []};
    if (mode === 'private' || mode === 'offline') return result;
    const replies = await Promise.all(names.map(async name => {
      const hit = await sent.get(name);
      if (hit && hit.state !== 'ok') result.unconfirmed.push(name);
      return query(name, false);
    }));
    for (const [i, name] of names.entries()) {
      const {state, value} = replies[i];
      result.totals[name] = value;
      result.states[name] = state;
    }
    const errors = replies.filter(r => r.state === 'unavailable').length;
    result.status = errors === names.length ? 'unavailable' : errors ? 'partial' : 'available';
    result.asOf = new Date().toISOString();
    return result;
  }
  function read() {
    // Multiple simultaneous readers share one request per counter.
    return inFlight ??= collect().finally(() => { inFlight = null; });
  }
  return {mode, open, record, read};
}

// Read-only command for agents, with no automatic network access on import.
if (import.meta.main) {
  const tracker = sharedUsage(usageIndex, {
    location: new URL(usageIndex.site + '?stats=read'), navigator: {}, request: fetch
  });
  const report = await tracker.read();
  console.log(JSON.stringify(report, null, 2));
  if (report.status !== 'available') process.exitCode = 2;
}
