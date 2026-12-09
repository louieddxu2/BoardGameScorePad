import type { UpwardSelectMenuAnchor } from '../components/shared/UpwardSelectMenu';

/** Rough height of one menu row, for guessing whether a menu fits below its button. */
const MENU_ROW_HEIGHT = 38;
const MENU_MARGIN = 8;

/**
 * Where a button's menu opens: below it when the menu fits there, otherwise on the roomier side,
 * no taller than that side so a long list scrolls inside the menu instead of running off screen.
 */
export function placeMenu(rect: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'width'>, rowCount: number,
    viewport: { width: number; height: number }): UpwardSelectMenuAnchor {
    const width = Math.min(Math.max(160, rect.width), viewport.width - MENU_MARGIN * 2);
    const left = Math.max(MENU_MARGIN, Math.min(rect.left, viewport.width - width - MENU_MARGIN));
    // The menu sits MENU_MARGIN from the button and keeps MENU_MARGIN from the screen edge.
    const below = viewport.height - rect.bottom - MENU_MARGIN * 2;
    const above = rect.top - MENU_MARGIN * 2;
    const needed = rowCount * MENU_ROW_HEIGHT;
    const openBelow = below >= needed || below >= above;
    const maxHeight = Math.max(MENU_ROW_HEIGHT, openBelow ? below : above);
    return openBelow
        ? { top: rect.bottom, bottom: viewport.height - rect.top, left, width, maxHeight }
        : { bottom: viewport.height - rect.top, left, width, maxHeight };
}
