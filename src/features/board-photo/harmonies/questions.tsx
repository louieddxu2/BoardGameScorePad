import React from 'react';
import type { BoardPhotoMessage } from '../../../i18n/boardPhoto';
import { withNow, type Option, type Question, type Translate } from '../photoGame';
import type { Spot } from '../pictureParts';
import type { PhotographedBoard } from './readBoard';
import { COLOURS, HIGHEST, SPIRITS, type Card, type Cell, type Colour } from './rules';

type BoardOption = Option<PhotographedBoard>;
const EMPTY = '.';
/** The tokens themselves; the marks on the picture have the colours of the scores. */
const FILL: Record<Colour, string> = { B: '#2f8fd0', Y: '#e9bd2c', S: '#8f969e', N: '#7a4a2b', G: '#5f9e3a', R: '#c8373f' };
const STACKS = COLOURS.flatMap(colour => Array.from({ length: HIGHEST[colour] }, (_, n) => `${colour}${n + 1}`));
/** Every number on the cards of this game. */
const NUMBERS = Array.from({ length: 19 }, (_, n) => n);

/** What a stack can be; the reader also ranks heights the rules do not allow. */
const isPossible = (key: string) => key === EMPTY || STACKS.includes(key);

function StackIcon({ colour, height }: { colour: Colour; height: number }) {
    const under = colour === 'G' || colour === 'R' ? FILL.N : FILL[colour];
    return (
        <svg viewBox="0 0 40 40" className="w-10 h-10" aria-hidden="true">
            {Array.from({ length: height }, (_, n) => {
                const y = 26 - n * 8;
                const fill = n === height - 1 ? FILL[colour] : under;
                return (
                    <g key={n} stroke="#fff" strokeWidth="1">
                        <path d={`M5 ${y}v7a15 5.5 0 0 0 30 0v-7z`} fill={fill} />
                        <ellipse cx="20" cy={y} rx="15" ry="5.5" fill={fill} />
                    </g>
                );
            })}
        </svg>
    );
}

const EmptyIcon = () => (
    <svg viewBox="0 0 40 40" className="w-10 h-10" aria-hidden="true">
        <polygon points="20,5 34,13 34,27 20,35 6,27 6,13" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 3" />
    </svg>
);

function askCell({ f, h, more = [] }: Cell, i: number, t: Translate): Question<PhotographedBoard> {
    const option = (key: string): BoardOption => {
        const [colour, height] = key === EMPTY ? [EMPTY, 0] : [key[0] as Colour, Number(key[1])];
        return {
            key,
            label: key === EMPTY ? t('emptyCell') : t('stack', { colour: t(`colour_${colour}` as BoardPhotoMessage), n: height }),
            icon: key === EMPTY ? <EmptyIcon /> : <StackIcon colour={colour as Colour} height={height} />,
            change: old => ({ ...old, board: { ...old.board, cells: old.board.cells.map((cell, n) => n === i ? { ...cell, f: colour, h: height, doubt: false } : cell) } }),
        };
    };
    const now = f === EMPTY ? EMPTY : `${f}${h}`;
    return { key: 'cell', title: t('ask_cell'), now, likely: withNow(now, more.filter(isPossible)).map(option), all: [...STACKS, EMPTY].map(option) };
}

function askCard(card: Card, i: number, t: Translate): Question<PhotographedBoard> {
    const put = (more: Partial<Card>): BoardOption['change'] => old =>
        ({ ...old, board: { ...old.board, cards: old.board.cards.map((other, n) => n === i ? { ...other, sure: true, ...more } : other) } });
    const number = (score: number): BoardOption => ({ key: String(score), label: String(score), change: put({ score, name: undefined }) });
    const played = (placed: boolean, name = card.name): BoardOption =>
        ({ key: `${name}${placed}`, label: t(placed ? 'spiritCounts' : 'spiritOff'), change: put({ name, placed }) });
    const spirits: BoardOption = {
        key: 'spirit', label: t('label_spirit'),
        then: Object.keys(SPIRITS).map(name => ({ ...played(true, name), label: t(`spirit_${name}` as BoardPhotoMessage) })),
    };
    if (card.name) {
        return {
            key: 'spirit', title: `${t('ask_spirit')}${t('colon')}${t(`spirit_${card.name}` as BoardPhotoMessage)}`, now: `${card.name}${!!card.placed}`,
            likely: [played(true), played(false)], all: [{ ...spirits, label: t('otherSpirit') }, { key: 'number', label: t('label_card'), then: NUMBERS.map(number) }],
        };
    }
    const now = card.score == null ? '' : String(card.score);
    const ranked = [...new Set((card.more ?? []).map(String))].filter(value => value !== now);
    return {
        key: 'card', title: t('ask_card'), now,
        likely: (now ? [now, ...ranked] : ranked).slice(0, 3).map(Number).map(number), all: [...NUMBERS.map(number), spirits],
    };
}

/** What stands on a cell, or what a card earns. */
export function askBoard({ board }: PhotographedBoard, { key }: Pick<Spot, 'key'>, t: Translate): Question<PhotographedBoard>[] {
    const i = Number(key.replace(/^\D+/, ''));
    return [key.startsWith('card') ? askCard(board.cards[i], i, t) : askCell(board.cells[i], i, t)];
}
