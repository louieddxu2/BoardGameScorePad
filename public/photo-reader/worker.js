// Runs the Python reader off the main thread. Messages: {type:'status'|'progress'|'ready'|'step'|'result'|'error'}
const V = new URL('pyodide-0.28.3/', self.location.href).href; // served by the app itself; another version gets another folder
const FILES = ['geometry', 'height', 'occlusion_probe', 'point_light', 'shadow_probe', 'two_stage', 'wall_probe', 'forward_probe', 'grid_probe', 'detector'].map(n => `harmonies_${n}.py`).concat('follow.py', 'core.py', 'batch.py', 'stand.py', 'lit.py', 'shadowlen.py', 'near.py', 'ownshade.py', 'sideway.py', 'shadowend.py', 'frontwalk.py', 'pair.py', 'wholeboard.py', 'capture.py', 'under.py', 'harmonies_pair_features.py', 'harmonies_pair_score.py', 'alike.py', 'sidenames.py', 'prints.py', 'veil.py', 'suspect.py', 'quick.py', 'card_table.py', 'card_pose.py', 'card_digit.py', 'card_whole.py', 'card_spirit.py', 'card_score.py', 'card_live.py');
// The two largest files are kept compressed and unpacked here. What the first reader has loaded is handed to the second, which loads nothing itself.
// The program and its numbers carry the version this worker was started with (?v=...), so that a stored older copy is never used. The runtime does not: it is large and stays the same.
const TAG = self.location.search, tagged = u => new URL(u, self.location.href).href.startsWith(V) ? u : u + TAG, plainFetch = self.fetch.bind(self), plainImport = self.importScripts.bind(self), PACKED = /(pyodide\.asm\.wasm|numbers\.bin)$/, loaded = {};
let got = 0;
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
let py, core, live, quick, cards, tiles;
const say = (type, data) => postMessage({ type, ...data });
const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return r; };

async function boot() {
  const game = await given;
  const t0 = performance.now();
  say('status', { stage: 1 });
  importScripts(V + 'pyodide.js', 'kernels.js');
  py = await loadPyodide({ indexURL: V });
  py.registerJsModule('kernels', readerKernels(() => py._module));
  say('status', { stage: 2 });
  await py.loadPackage(['numpy', 'opencv-python'], { messageCallback() {} });
  say('status', { stage: 3 });
  py.FS.mkdirTree('/app');
  if (game === 'cascadia') {
    const names = ['follow.py', 'cascadia.py', 'cascadia_live.py'];
    const [model, ...code] = await Promise.all([get('cascadia.bin').then(r => r.arrayBuffer()), ...names.map(f => get('py/' + f).then(r => r.text()))]);
    names.forEach((f, i) => py.FS.writeFile('/app/' + f, code[i]));
    py.runPython('import sys; sys.path.insert(0, "/app")');
    core = tiles = py.pyimport('cascadia');
    tiles.load(new Uint8Array(model));
    live = py.pyimport('cascadia_live').live;
    return ready(t0);
  }
  const [bin, colours, layers, alike, sides, ...src] = await Promise.all([...['numbers.bin', 'colours.bin', 'layers.bin', 'alike.bin', 'sides.bin'].map(f => get(f).then(r => r.arrayBuffer())), ...FILES.map(f => get('py/' + f).then(r => r.text()))]);
  FILES.forEach((f, i) => py.FS.writeFile('/app/' + f, src[i]));
  py.runPython('import sys; sys.path.insert(0, "/app")');
  core = py.pyimport('core');
  core.load(new Uint8Array(bin));
  const capture = py.pyimport('capture');
  capture.load_colours(new Uint8Array(colours));
  py.pyimport('under').load(new Uint8Array(layers));
  py.pyimport('alike').load(new Uint8Array(alike));
  py.pyimport('sidenames').load(new Uint8Array(sides));
  py.runPython('import wholeboard; wholeboard.OPT.update(walk=1, front=.5)'); // newest reading: cell by cell from front to back
  live = capture.live;
  cards = py.pyimport('card_live');
  quick = py.pyimport('quick'); // how thoroughly to read: 'first' and 'second' photo, or 'full'
  ready(t0);
}
function ready(t0) {
  const files = { ...loaded }; for (const k in loaded) delete loaded[k];
  postMessage({ type: 'ready', ms: performance.now() - t0, mb: py._module.HEAPU8.length / 1e6, files }, Object.values(files));
}
const started = boot().catch(e => { say('error', { fatal: true, text: String(e.message || e) }); throw e; });

// {type:'frame'} one preview frame; {type:'final', keep, pose} grid report; {type:'stacks', more} colour and height on the last report (more: the same board again); {type:'cards', pose:[side, H, [w, h]]} the cards beside the board of this photo; {type:'score', read, tables, poses} all points, cards of one or two photos; {type:'pair', on} the last two read together, shown on photo `on`; {type:'tiles', pose} every tile and token of a Cascadia board (pose: what the preview knew of it); {type:'reset', pose} forget the followed grid, and wait for another side than this pose, or (above) for a picture from above
onmessage = async ({ data }) => {
  if (data.type === 'begin') { Object.assign(loaded, data.files); begin(data.game); return; }
  try {
    await started;
    if (data.type === 'take') { live.take(data.read); return; }
    if (data.way) quick.on(data.way);
    if (data.type === 'reset') { live.reset(); live.second(data.pose ? JSON.stringify(data.pose) : '', !!data.above); return; }
    const t0 = performance.now(), px = data.pixels && new Uint8Array(data.pixels);
    const text = data.type === 'tiles' ? tiles.ask(px, data.w, data.h, data.pose ? JSON.stringify(data.pose) : '') : data.type === 'cards' ? cards.cards(px, data.w, data.h, JSON.stringify(data.pose)) : data.type === 'score' ? cards.points(JSON.stringify(data.read), JSON.stringify(data.tables), JSON.stringify(data.poses)) : data.type === 'stacks' ? live.stacks(!data.more) : data.type === 'pair' ? live.pair(data.on) : data.type === 'frame' ? live.frame(px, data.w, data.h) : live.final(px, data.w, data.h, data.keep, data.pose ? JSON.stringify(data.pose) : '');
    let read; if (data.type === 'stacks' && data.export) { const p = live.hand_over(); read = p.toJs ? p.toJs() : p; p.destroy?.(); } // for the other reader
    say(data.type, { id: data.id, read, ms: performance.now() - t0, mb: py._module.HEAPU8.length / 1e6, data: JSON.parse(text) });
  } catch (e) {
    if (core) say('error', { id: data.id, text: String(e.message || e).slice(-600) });
  }
};
