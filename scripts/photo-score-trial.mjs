// Offline visual benchmark. See docs/photo-scoring.md. Network access is disabled.
// The model sees only the generated request folder, never references or previous answers.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { runnerImport } from 'vite';
import { parsePhotoTask, photoInstructions } from '../api/_photoScoring.js';

const root = resolve('scratch/photo-test.local');
const name = process.argv[2];
if (!name || !/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('Use a trial name under scratch/photo-test.local');
const dir = join(root, name);
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const trial = json(join(dir, 'case.json'));
const { createCanvas, Image } = createRequire(join(root, 'package.json'))('@napi-rs/canvas');
const source = async file => (await runnerImport('./src/' + file + '.ts', { configFile: false, mode: 'test' })).module;
const { readPhoto } = await source('features/photo-scoring/readPhoto');
const { planPhoto, previewPhoto } = await source('features/photo-scoring/scoreInputs');
const template = trial.template ?? (await source('data/templates')).DEFAULT_TEMPLATES.find(t => t.bggId === trial.bggId);
const players = trial.players.map(([name, color], index) => ({ id: String(index + 1), name, color, scores: {}, totalScore: 0 }));
const session = {
    id: 'offline', templateId: template.id, name: template.name, players,
    status: 'active', startTime: 1, scoringRule: 'HIGHEST_WINS', enabledModeIds: trial.enabledModeIds,
};
const plan = planPhoto(session, template, trial.player ? String(trial.player) : null, () => true);
globalThis.document = { createElement: () => createCanvas(1, 1) };
globalThis.Image = Image;
const pending = new Error('waiting for a blind reading');
let sequence = 0;
globalThis.fetch = async (url, options) => {
    if (url !== '/api/ai-generator') throw new Error('No external services in offline trials');
    const form = options.body;
    const images = form.getAll('image_0');
    for (let i = 1; form.has('image_' + i); i++) images.push(form.get('image_' + i));
    const task = parsePhotoTask(form.get('scorePhoto'), images);
    if (!task) throw new Error('Invalid client request');
    const prompt = JSON.stringify({ ...photoInstructions(task.stage), task }, null, 2);
    const bytes = await Promise.all(images.map(async file => Buffer.from(await file.arrayBuffer())));
    const hash = createHash('sha256').update(prompt);
    for (const data of bytes) hash.update(data);
    const id = [++sequence, task.stage, hash.digest('hex').slice(0, 12)].join('-');
    const packet = join(dir, id);
    const reply = join(dir, id + '.json');
    if (existsSync(reply)) return Response.json(json(reply));
    mkdirSync(packet, { recursive: true });
    writeFileSync(join(packet, 'prompt.json'), prompt);
    bytes.forEach((data, i) => writeFileSync(join(packet, (i + 1) + '.jpg'), data));
    console.log('Next blind request', packet, '\nSave its JSON reply as', reply);
    throw pending;
};

try {
    const result = await readPhoto(join(dir, 'input.jpg'), plan, template, trial.language ?? 'en',
        new AbortController().signal, () => {});
    const filled = result.agreed.length === plan.cells.length && plan.cells.length > 0;
    const next = previewPhoto(plan, plan, session, session, template, result.agreed);
    const fields = plan.cells.map(cell => {
        const agreed = result.agreed.find(r => r.cell === cell);
        const single = result.unconfirmed.find(r => r.cell === cell);
        return { player: cell.seat, field: cell.column.name, status: agreed ? 'agreed' : single ? 'review' : 'unknown',
            observations: (agreed ?? single)?.values };
    });
    console.log(JSON.stringify({ filled, fields, totals: filled ? next.players.map(p => p.totalScore) : undefined }, null, 2));
} catch (error) {
    if (error !== pending) throw error;
}
