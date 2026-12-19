import { describe, expect, it } from 'vitest';
import appCss from './index.css?raw';
import appHtml from '../index.html?raw';
// @ts-expect-error Tailwind configuration is intentionally JavaScript, without a declaration file.
import config from '../tailwind.config.js';
import { collectThemeVariables } from '../scripts/theme-contract';
import { APP_THEME_ORDER, APP_THEMES, applyAppTheme, getThemeAppearance } from './theme';
import { parseColor } from './utils/color';
import { compositeColors, contrastOnBackground } from './utils/colorContrast';
import { getContrastTextStyles } from './utils/ui';

const { styles, root, themes } = collectThemeVariables(appCss);
const color = (theme: typeof APP_THEME_ORDER[number], token: string) => {
    const variables = themes.get(theme)!;
    const value = parseColor(`rgb(var(${token}))`, name => variables.get(name));
    expect(value, `${theme}: ${token} must resolve to paint`).not.toBeNull();
    return value!;
};

describe('Three-theme visual contract', () => {
    it('keeps the unlayered HTML backdrop semantic instead of overriding light CSS with fixed dark paint', () => {
        const inlineCss = [...appHtml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<style>([\s\S]*?)<\/style>/g)]
            .map(match => match[1]).join('\n');
        const bodyPaint: Record<string, string> = {};
        collectThemeVariables(inlineCss).styles.walkRules('body', rule => {
            rule.walkDecls(declaration => { bodyPaint[declaration.prop] = declaration.value; });
        });
        expect(bodyPaint['background-color']).toBe('rgb(var(--c-app-bg, var(--app-startup-bg, 15 23 42)))');
        expect(bodyPaint.color).toBe('rgb(var(--c-txt-primary))');
    });

    it('paints every stored theme before the app bundle loads', () => {
        for (const saved of [...APP_THEME_ORDER, 'invalid', null]) {
            const earlyDocument = new DOMParser().parseFromString(appHtml, 'text/html');
            const script = earlyDocument.head.querySelector('script');
            expect(script?.textContent).toBeTruthy();
            new Function('document', 'localStorage', script!.textContent!)(earlyDocument, { getItem: () => saved });

            const theme = saved === 'light' || saved === 'sage' ? saved : 'dark';
            const html = earlyDocument.documentElement;
            expect(html.dataset.theme).toBe(theme);
            expect(html.dataset.themeAppearance).toBe(getThemeAppearance(theme));
            expect(html.style.getPropertyValue('--app-startup-bg')).toBe(themes.get(theme)?.get('--c-app-bg'));
            const meta = earlyDocument.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
            expect(parseColor(meta!.content)).toEqual(color(theme, '--c-app-bg'));
        }
    });

    it('drives dark-only treatments from app selection and classifies sage as a light surface', () => {
        expect(config.darkMode).toEqual(['selector', '[data-theme-appearance="dark"]']);
        expect(APP_THEME_ORDER).toEqual(['dark', 'light', 'sage']);
        expect(getThemeAppearance('sage')).toBe('light');
        for (const theme of ['light', 'sage']) {
            let scheme: string | undefined;
            styles.walkRules(`html[data-theme='${theme}']`, rule => {
                rule.walkDecls('color-scheme', declaration => { scheme = declaration.value; });
            });
            expect(scheme).toBe('light');
        }
    });

    it('keeps compact text readable across new surfaces, tinted notices and solid controls', () => {
        const secondaryButton: Record<string, string> = {};
        styles.walkRules('.btn-modal-secondary', rule => {
            rule.walkDecls(declaration => { secondaryButton[declaration.prop] = declaration.value; });
        });
        expect(secondaryButton.color).toBe('rgb(var(--c-modal-btn-sec-text))');
        for (const theme of APP_THEME_ORDER.filter(id => id !== 'dark')) {
            const backgrounds = ['--c-app-bg', '--c-app-bg-deep', '--c-surface-bg', '--c-surface-bg-alt', '--c-surface-hover', '--c-modal-bg-recessed', '--c-grid-cell-bg', '--c-grid-cell-bg-alt'];
            for (const bg of backgrounds) {
                for (const ink of ['--c-txt-primary', '--c-txt-secondary', '--c-txt-tertiary', '--c-txt-muted']) {
                    expect(contrastOnBackground(color(theme, ink), color(theme, bg)), `${theme}: ${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
                }
            }
            for (const token of ['--c-brand-primary', '--c-brand-primary-deep', '--c-brand-secondary', '--c-status-danger', '--c-status-warning', '--c-status-info']) {
                const paint = color(theme, token);
                expect(contrastOnBackground(color(theme, '--c-txt-on-color'), paint), `${theme}: white on ${token}`).toBeGreaterThanOrEqual(4.5);
                const tinted = compositeColors({ ...paint, a: 0.2 }, color(theme, '--c-app-bg'));
                expect(contrastOnBackground(paint, tinted), `${theme}: ${token} on its notice tint`).toBeGreaterThanOrEqual(4.5);
            }
            for (const [ink, bg] of [
                ['--c-keypad-btn-text', '--c-keypad-btn-bg'],
                ['--c-modal-text-body', '--c-modal-bg'],
                ['--c-modal-btn-sec-text', '--c-modal-btn-sec-bg'],
                ['--c-btn-cloud-text', '--c-btn-cloud-bg'],
            ]) expect(contrastOnBackground(color(theme, ink), color(theme, bg)), `${theme}: ${ink}`).toBeGreaterThanOrEqual(4.5);
        }
    });

    it('keeps the corner symbols of score items readable on the cells they are drawn on', () => {
        for (const theme of APP_THEME_ORDER) {
            for (const ink of ['--c-brand-secondary', '--c-status-warning', '--c-status-info', '--c-txt-muted']) {
                for (const bg of ['--c-grid-cell-bg', '--c-grid-cell-bg-alt']) {
                    const backing = compositeColors(color(theme, bg), color(theme, '--c-grid-cell-bg'));
                    expect(contrastOnBackground(color(theme, ink), backing), `${theme}: ${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
                }
            }
        }
        // The dimmed backdrop stays dark in light themes, where status and brand inks are dark too.
        const sources = import.meta.glob<string>(['./**/*.tsx', '!./**/*.test.tsx'], { query: '?raw', import: 'default', eager: true });
        const mixed = Object.entries(sources).filter(([, source]) =>
            /(["'`])(?:(?!\1)[^\n])*bg-modal-backdrop(?:(?!\1)[^\n])*\stext-(?:status|brand|txt-(?:muted|primary|secondary))/.test(source));
        expect(mixed.map(([file]) => file)).toEqual([]);
    });

    it('sets auto results apart on a readable, still divided band in every theme', () => {
        for (const theme of APP_THEME_ORDER) {
            const band = color(theme, '--c-grid-auto-bg');
            const strength = theme === 'dark' ? 0.25 : 0.23;
            const tint = compositeColors({ ...color(theme, '--c-brand-primary'), a: strength }, color(theme, '--c-grid-cell-bg'));
            for (const channel of ['r', 'g', 'b'] as const) {
                expect(Math.abs(band[channel] - tint[channel]), `${theme}: band keeps the brand hue`).toBeLessThanOrEqual(1);
            }
            expect(color(theme, '--c-grid-auto-bg-alt')).toEqual(band);
            expect(contrastOnBackground(color(theme, '--c-grid-auto-border'), band), `${theme}: player dividers`).toBeGreaterThan(1.15);
            for (const row of ['--c-grid-cell-bg', '--c-grid-cell-bg-alt']) {
                const cell = compositeColors(color(theme, row), color(theme, '--c-grid-cell-bg'));
                expect(contrastOnBackground(band, cell), `${theme}: band beside ${row}`).toBeGreaterThan(1.3);
            }
            // Totals are large, bold digits; negative ones use the danger ink.
            expect(contrastOnBackground(color(theme, '--c-txt-primary'), band), theme).toBeGreaterThanOrEqual(4.5);
            expect(contrastOnBackground(color(theme, '--c-status-danger'), band), theme).toBeGreaterThanOrEqual(3);
        }
    });

    it('separates decorative gold from warning text and protects crowns and pins on light surfaces', () => {
        const crown: Record<string, string> = {};
        styles.walkRules('.winner-crown', rule => {
            rule.walkDecls(declaration => { crown[declaration.prop] = declaration.value; });
        });
        expect(crown.color).toBe('rgb(var(--c-winner-fill))');
        expect(crown.stroke).toBe('rgb(var(--c-winner-stroke))');
        for (const theme of ['light', 'sage'] as const) {
            const fill = color(theme, '--c-winner-fill');
            expect(fill.r).toBeGreaterThanOrEqual(240);
            expect(fill.g).toBeGreaterThanOrEqual(190);
            expect(fill.b).toBeLessThan(40);
            expect(fill).not.toEqual(color(theme, '--c-status-warning'));
            expect(color(theme, '--c-pin-fill')).toEqual(fill);
            for (const token of ['--c-app-bg', '--c-surface-bg', '--c-surface-bg-alt', '--c-surface-hover']) {
                const backing = color(theme, token);
                expect(contrastOnBackground(color(theme, '--c-pin-edge'), backing), `${theme}: ${token} pin edge`)
                    .toBeGreaterThanOrEqual(3);
                const winnerTint = compositeColors({ ...color(theme, '--c-status-warning'), a: 0.1 }, backing);
                for (const surface of [backing, winnerTint]) {
                    expect(contrastOnBackground(color(theme, '--c-winner-stroke'), surface), `${theme}: ${token} crown edge`)
                        .toBeGreaterThanOrEqual(3);
                }
            }
        }
        expect(color('dark', '--c-winner-fill')).toEqual(color('dark', '--c-status-warning'));
        expect(color('dark', '--c-winner-stroke')).toEqual(color('dark', '--c-winner-fill'));
        expect(color('dark', '--c-pin-fill')).toEqual(color('dark', '--c-status-warning'));
        expect(color('dark', '--c-pin-edge')).toEqual(color('dark', '--c-pin-fill'));
    });

    it('retains all player palette primitives and gives new themes the existing light-ink protection', () => {
        for (const theme of Object.keys(APP_THEMES) as typeof APP_THEME_ORDER) {
            for (const token of [...root.keys()].filter(name => name.startsWith('--c-p-'))) {
                expect(themes.get(theme)?.get(token)).toBe(root.get(token));
            }
        }
        for (const ink of ['rgb(var(--c-p-white))', 'rgb(var(--c-p-yellow))', 'rgb(var(--c-p-skin))', '#ffffcc']) {
            expect(getContrastTextStyles(ink, 'sage')).toEqual(getContrastTextStyles(ink, 'light'));
        }
        expect(getContrastTextStyles('rgb(var(--c-p-white))', 'sage').textShadow).toContain('1px 0 0 rgba(0,0,0,1)');
        expect(getContrastTextStyles('rgb(var(--c-p-yellow))', 'sage').textShadow).toBe('none');
        expect(getContrastTextStyles('rgb(var(--c-p-skin))', 'sage').textShadow).toBe('none');
        expect(getContrastTextStyles('#ffffcc', 'sage').textShadow).toContain('rgba(0,0,0,0.6)');
        expect(getContrastTextStyles('rgb(var(--c-p-black))', 'sage', { isTextureMode: true }))
            .toEqual(getContrastTextStyles('rgb(var(--c-p-black))', 'dark', { isTextureMode: true }));
    });

    it('separates quiet light table stripes from recessed panels and preserves dark tint strengths', () => {
        for (const theme of ['light', 'sage'] as const) {
            const stripeRatio = contrastOnBackground(color(theme, '--c-grid-cell-bg-alt'), color(theme, '--c-grid-cell-bg'))!;
            expect(stripeRatio, `${theme}: stripe must remain visible but understated`).toBeGreaterThan(1.03);
            expect(stripeRatio).toBeLessThan(1.08);
            expect(color(theme, '--c-grid-cell-bg-alt')).not.toEqual(color(theme, '--c-surface-bg-alt'));
            expect(Number(themes.get(theme)?.get('--player-surface-tint-opacity'))).toBeLessThanOrEqual(0.05);
        }
        expect(color('dark', '--c-grid-header-border')).toEqual(color('dark', '--c-surface-border'));
        expect(color('dark', '--c-player-header-neutral-bg')).toEqual(color('dark', '--c-surface-bg-alt'));
        expect(Number(root.get('--player-surface-tint-opacity'))).toBeCloseTo(32 / 255, 6);
        expect(Number(root.get('--player-surface-border-opacity'))).toBeCloseTo(64 / 255, 6);
    });

    it('pairs dark-overlay ink with the actual badge and hint paint, not light-theme body text', () => {
        for (const theme of APP_THEME_ORDER) {
            // White is the brightest possible photo/surface behind these dark overlays.
            const white = { r: 255, g: 255, b: 255, a: 1 };
            const backdrop = color(theme, '--c-modal-backdrop');
            const badge = compositeColors({ ...backdrop, a: 0.7 }, white);
            const hint = compositeColors({ ...backdrop, a: 0.9 }, white);
            expect(contrastOnBackground(color(theme, '--c-player-badge-ink'), badge), `${theme}: badge text`).toBeGreaterThanOrEqual(4.5);
            expect(contrastOnBackground(color(theme, '--c-player-badge-muted-ink'), badge), `${theme}: muted badge icon`).toBeGreaterThanOrEqual(3);
            expect(contrastOnBackground(color(theme, '--c-input-hint-ink'), hint), `${theme}: swipe hint`).toBeGreaterThanOrEqual(4.5);
        }
        expect(color('dark', '--c-player-badge-ink')).toEqual(color('dark', '--c-txt-primary'));
        expect(color('dark', '--c-player-badge-muted-ink')).toEqual(color('dark', '--c-txt-muted'));
        expect(color('dark', '--c-input-hint-ink')).toEqual(color('dark', '--c-brand-primary'));
    });

    it('uses the selected palette for mobile browser chrome without a second hardcoded palette', () => {
        const previous = document.documentElement.getAttribute('data-theme');
        const previousAppearance = document.documentElement.getAttribute('data-theme-appearance');
        const style = document.createElement('style');
        style.textContent = [...appCss.matchAll(/(?::root|html\[data-theme='(?:light|sage)'\])\s*\{[^}]*\}/g)]
            .map(match => match[0]).join('\n');
        const meta = document.createElement('meta');
        meta.name = 'theme-color';
        document.head.append(style, meta);
        try {
            for (const theme of APP_THEME_ORDER) {
                document.documentElement.removeAttribute('data-theme');
                applyAppTheme(theme);
                const expected = color(theme, '--c-app-bg');
                expect(parseColor(meta.content)).toEqual(expected);
            }
        } finally {
            style.remove();
            meta.remove();
            if (previous === null) document.documentElement.removeAttribute('data-theme');
            else document.documentElement.setAttribute('data-theme', previous);
            if (previousAppearance === null) document.documentElement.removeAttribute('data-theme-appearance');
            else document.documentElement.setAttribute('data-theme-appearance', previousAppearance);
        }
    });
});
