// Runs the Python reader off the main thread. Knows no game: every folder beside the runtime has a game.js that names its files and answers its requests.
// The folder of an expansion has one too, which sets self.addOn instead of self.game and is only loaded when the expansion is in play.
// Messages: {type:'progress'|'ready'|'error'}, and an answer of the same type to every request
const V = new URL('pyodide-0.28.3/', self.location.href).href; // served by the app itself; another version gets another folder
// Large files are kept compressed and unpacked here. What the first reader has loaded is handed to the second, which loads nothing itself.
// Every folder carries its own version (?v=...), so that a stored older copy is never used and a change to one game costs nothing for another. The runtime carries none: it is large and stays the same.
const TAG = self.location.search, plainFetch = self.fetch.bind(self), plainImport = self.importScripts.bind(self), PACKED = /(pyodide\.asm\.wasm|numbers\.bin)$/, loaded = {};
let got = 0;
const homes = {}; // folder -> its version
const tagged = u => { const p = new URL(u, self.location.href).href; return p.startsWith(V) ? u : u + (Object.entries(homes).find(([home]) => p.startsWith(home))?.[1] ?? TAG); };
async function bytes(r) { // counts what has arrived, for the progress shown on the screen
  const parts = []; for (const reader = r.body.getReader(); ;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; postMessage({ type: 'progress', loaded: got }); }
  return new Blob(parts).arrayBuffer();
}
self.importScripts = (...urls) => plainImport(...urls.map(tagged));
self.fetch = async (u, o) => {
  const p = new URL(String(u?.url || u), self.location.href).href, packed = PACKED.test(p);
  if (!loaded[p]) { const r = await plainFetch(tagged(packed ? p + '.z.bin' : p), o); if (!r.ok) return r; loaded[p] = await bytes(r); }
  const type = p.endsWith('wasm') ? 'application/wasm' : p.endsWith('json') ? 'application/json' : 'application/octet-stream';
  return new Response(packed ? new Blob([loaded[p]]).stream().pipeThrough(new DecompressionStream('gzip')) : loaded[p].slice(0), { headers: { 'Content-Type': type } });
};
let begin; const given = new Promise(ok => { begin = ok; });
let py, reader;
const say = (type, data) => postMessage({ type, ...data });
const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r; };

async function boot() {
  const { game: name, version, addOns = [] } = await given;
  const t0 = performance.now();
  const homeOf = ({ name, version }) => { const home = new URL(`${name}/`, self.location.href).href; homes[home] = `?v=${version}`; return home; };
  const HOME = homeOf({ name, version });
  importScripts(V + 'pyodide.js', HOME + 'game.js');
  const { scripts = [], start } = self.game;
  if (scripts.length) importScripts(...scripts.map(f => HOME + f));
  py = await loadPyodide({ indexURL: V });
  await py.loadPackage(['numpy', 'opencv-python'], { messageCallback() {} });
  py.FS.mkdirTree('/app');
  const load = async (home, { common = [], code, data }) => { // -> its data files
    const numbers = {};
    await Promise.all([
      ...data.map(f => get(home + f).then(r => r.arrayBuffer()).then(b => { numbers[f] = new Uint8Array(b); })),
      ...[...common.map(f => ['common/' + f, f]), ...code.map(f => [home + f, f])].map(([url, f]) => get(url).then(r => r.text()).then(text => py.FS.writeFile('/app/' + f, text))),
    ]);
    return numbers;
  };
  const more = addOns.map(addOn => { const home = homeOf(addOn); importScripts(home + 'game.js'); return { home, ...self.addOn }; });
  const [numbers, ...others] = await Promise.all([load(HOME, self.game), ...more.map(addOn => load(addOn.home, addOn))]);
  py.runPython('import sys; sys.path.insert(0, "/app")');
  reader = more.reduce((base, addOn, n) => addOn.start(py, others[n], base), start(py, numbers)); // an expansion takes the game's reader and gives back one that knows more
  const files = { ...loaded }; for (const k in loaded) delete loaded[k];
  postMessage({ type: 'ready', ms: performance.now() - t0, mb: py._module.HEAPU8.length / 1e6, files }, Object.values(files));
}
const started = boot().catch(e => { say('error', { fatal: true, text: String(e.message || e) }); throw e; });

// {type:'frame'} one preview frame; {type:'reset', pose} forget what was followed, and wait for another side than this pose, or (above) for a picture from above; {type:'take', read} what the other reader has read; anything else is answered by the game
onmessage = async ({ data }) => {
  if (data.type === 'begin') { Object.assign(loaded, data.files); begin(data); return; }
  try {
    await started;
    const { live, answers, take } = reader;
    if (data.type === 'take') { take(data.read); return; }
    if (data.type === 'reset') { live.reset(); live.second(data.pose ? JSON.stringify(data.pose) : '', !!data.above); return; }
    const t0 = performance.now(), px = data.pixels && new Uint8Array(data.pixels);
    const { text, read } = data.type === 'frame' ? { text: live.frame(px, data.w, data.h) } : answers[data.type](data, px);
    say(data.type, { id: data.id, read, ms: performance.now() - t0, mb: py._module.HEAPU8.length / 1e6, data: JSON.parse(text) });
  } catch (e) {
    if (reader) say('error', { id: data.id, text: String(e.message || e).slice(-600) });
  }
};
