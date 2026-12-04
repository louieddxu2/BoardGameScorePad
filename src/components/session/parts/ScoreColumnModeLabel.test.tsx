import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ScoreColumnModeLabel from './ScoreColumnModeLabel';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

function renderLabel(name: string, measuredWidth: number) {
    const label = { name, description: name };
    const view = render(<ScoreColumnModeLabel label={label} active={false} />);
    const text = view.getByText(name);
    const animation = { onfinish: null as (() => void) | null, cancel: vi.fn() };
    const animate = vi.fn(() => animation);
    Object.defineProperties(text, {
        clientWidth: { value: Math.min(64, measuredWidth) },
        scrollWidth: { value: measuredWidth },
        animate: { value: animate },
    });
    return {
        text, animation, animate,
        select: (active: boolean) => view.rerender(<ScoreColumnModeLabel label={label} active={active} />),
    };
}

it('keeps a fitting six-character name fixed even on selection', () => {
    const label = renderLabel('六個全形文字', 60);
    label.select(true);
    expect(label.animate).not.toHaveBeenCalled();
    expect(label.text).toHaveTextContent('六個全形文字');
});

it('scrolls only when selected and restores the ellipsis after one pass', () => {
    const label = renderLabel('七個全形的文字', 70);
    expect(label.animate).not.toHaveBeenCalled();

    label.select(true);
    expect(label.animate).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([
        expect.objectContaining({ transform: 'translateX(-6px)' }),
    ]), expect.any(Number));
    expect(label.text.style.overflow).toBe('visible');
    label.animation.onfinish?.();
    expect(label.text.style.overflow).toBe('');
    label.select(true);
    expect(label.animate).toHaveBeenCalledTimes(1);
    label.select(false);
    expect(label.animation.cancel).toHaveBeenCalledTimes(1);
});

it('keeps long labels static when reduced motion is enabled', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    const label = renderLabel('七個全形的文字', 70);
    label.select(true);
    expect(label.animate).not.toHaveBeenCalled();
});
