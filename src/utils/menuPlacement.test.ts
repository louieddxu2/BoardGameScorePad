import { describe, expect, it } from 'vitest';
import { placeMenu } from './menuPlacement';

const viewport = { width: 400, height: 800 };
const button = (top: number, left = 20) => ({ top, bottom: top + 32, left, width: 90 });

describe('menu placement', () => {
    it('opens below a button when the list fits there, no taller than the room below', () => {
        const anchor = placeMenu(button(100), 4, viewport);
        expect(anchor.top).toBe(132);
        expect(anchor.maxHeight).toBe(800 - 132 - 16);
    });

    it('opens above a button near the bottom, capped so it scrolls instead of leaving the screen', () => {
        const anchor = placeMenu(button(700), 8, viewport);
        expect(anchor.top).toBeUndefined();
        expect(anchor.bottom).toBe(100);
        expect(anchor.maxHeight).toBe(700 - 16);
    });

    it('takes the roomier side when the list fits on neither, and keeps the menu inside the screen width', () => {
        const anchor = placeMenu(button(500, 380), 40, viewport);
        expect(anchor.top).toBeUndefined();
        expect(anchor.maxHeight).toBe(500 - 16);
        expect(anchor.left + anchor.width).toBeLessThanOrEqual(392);
    });
});
