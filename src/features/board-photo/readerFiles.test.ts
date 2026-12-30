// @ts-nocheck
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { READER_VERSION, READERS, RUNTIME_BYTES } from './readerFiles';

const root = join(process.cwd(), 'public/photo-reader');
const list = (folder: string): string[] => readdirSync(join(root, folder), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? list(join(folder, entry.name)) : [join(folder, entry.name)]).sort();
/** Text files may be checked out with other line ends. */
const content = (file: string) => {
    const bytes = readFileSync(join(root, file));
    return /\.(js|py)$/.test(file) ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')) : bytes;
};

const isRuntime = (file: string) => file.startsWith('pyodide');
const version = (files: string[]) => {
    const hash = createHash('sha256');
    for (const file of files) hash.update(file.replace(/\\/g, '/')).update(content(file));
    return hash.digest('hex').slice(0, 10);
};
const size = (files: string[]) => files.reduce((total, file) => total + statSync(join(root, file)).size, 0);

describe('photo reader files', () => {
    const games = Object.keys(READERS) as (keyof typeof READERS)[];
    const folders = readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);

    it('has a folder for every game', () => {
        expect(folders.filter(name => !isRuntime(name)).sort()).toEqual(['common', ...games].sort());
    });

    it.each(games)('carries a version of %s that changes with its files', game => {
        expect(READERS[game].version).toBe(version(list(game)));
    });

    it('carries a version of what they share', () => {
        expect(READER_VERSION).toBe(version(['worker.js', ...list('common')]));
    });

    it('knows how much there is to download', () => {
        expect(Math.abs(RUNTIME_BYTES / size(list('').filter(isRuntime)) - 1)).toBeLessThan(0.01);
        for (const game of games) expect(Math.abs(READERS[game].bytes / size(list(game)) - 1)).toBeLessThan(0.05);
    });
});
