// @ts-nocheck
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { READER_BYTES, READER_VERSION } from './readerFiles';

const root = join(process.cwd(), 'public/photo-reader');
const list = (folder: string): string[] => readdirSync(join(root, folder), { withFileTypes: true })
    .flatMap(entry => entry.isDirectory() ? list(join(folder, entry.name)) : [join(folder, entry.name)]).sort();
/** Text files may be checked out with other line ends. */
const content = (file: string) => {
    const bytes = readFileSync(join(root, file));
    return /\.(js|py)$/.test(file) ? Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n')) : bytes;
};

describe('photo reader files', () => {
    const files = list('');
    const isRuntime = (file: string) => file.startsWith('pyodide');

    it('carries a version that changes with its own files', () => {
        const hash = createHash('sha256');
        for (const file of files.filter(name => !isRuntime(name))) hash.update(file.replace(/\\/g, '/')).update(content(file));
        expect(READER_VERSION).toBe(hash.digest('hex').slice(0, 10));
    });

    it('knows how much there is to download', () => {
        const size = files.reduce((total, file) => total + statSync(join(root, file)).size, 0);
        expect(Math.abs(READER_BYTES - size) / size).toBeLessThan(0.01);
    });
});
