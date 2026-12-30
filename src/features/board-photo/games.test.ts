import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES } from '../../data/templates';
import { DEFAULT_TEMPLATES_EN } from '../../data/templates-en';
import { photoGameOf } from './games';

const boards = [DEFAULT_TEMPLATES, DEFAULT_TEMPLATES_EN].map(templates => templates.find(template => template.bggId === '414317')!);

describe('games that can be scored from photos', () => {
    it('are known by their BGG number only', () => {
        expect(boards.map(template => photoGameOf(template)?.reader)).toEqual(['harmonies', 'harmonies']);
        expect(photoGameOf({ ...boards[0], bggId: '1' })).toBeUndefined();
        expect(photoGameOf({ ...boards[0], bggId: undefined })).toBeUndefined();
    });
});
