import React from 'react';
import type { BoardPhotoMessage } from '../../../i18n/boardPhoto';
import { likeliest, type Option, type Question, type Translate } from '../photoGame';
import { WHITE, type Spot } from '../pictureParts';
import { TOKENS } from './kinds';
import type { PhotographedBoard } from './readBoard';
import { BEGUN, coloursOf, SANCTUARIES } from './crescendo';
import type { Modules } from './modules';
import { EMPTY, HIGHEST, SPIRITS, type Card, type Cell, type Colour } from './rules';

type BoardOption = Option<PhotographedBoard>;
/** Every stack there can be, lowest first; a row for each colour that grows high. */
const ROWS = ['BY', 'S', 'G', 'NR'].map(row =>
    [...row].flatMap(colour => Array.from({ length: HIGHEST[colour as Colour] }, (_, n) => `${colour}${n + 1}`)));
ROWS[0].unshift(EMPTY);
/** Every number on the cards of this game. */
const NUMBERS = Array.from({ length: 19 }, (_, n) => n);

/** An ordinary stack from the top down. */
const stackOf = (colour: string, height: number) => colour + (colour === 'G' || colour === 'R' ? 'N' : colour).repeat(height - 1);

/** `stack`: from the top down. */
function StackIcon({ stack }: { stack: string }) {
    const height = stack.length;
    return (
        <svg viewBox="0 0 40 40" className="w-10 h-10" aria-hidden="true">
            {Array.from({ length: height }, (_, n) => {
                const y = 26 - n * (height > 3 ? 6.5 : 8);
                const fill = TOKENS[stack[height - 1 - n] as Colour];
                return (
                    <g key={n} stroke={WHITE} strokeWidth="1">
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

const changeCell = (i: number, change: Partial<Cell>): BoardOption['change'] => old =>
    ({ ...old, board: { ...old.board, cells: old.board.cells.map((cell, n) => n === i ? { ...cell, ...change } : cell) } });

function askCell({ f, h, stack, more = [] }: Cell, i: number, t: Translate, modules?: Modules): Question<PhotographedBoard> {
    const colour = (key: string) => t(`colour_${key}` as BoardPhotoMessage);
    const option = (key: string): BoardOption => {
        const [top, height] = key === EMPTY ? [EMPTY, 0] : [key[0], Number(key[1])];
        return {
            key,
            label: key === EMPTY ? t('emptyCell') : t('stack', { colour: colour(top), n: height }),
            icon: key === EMPTY ? <EmptyIcon /> : <StackIcon stack={stackOf(top, height)} />,
            change: changeCell(i, { f: top, h: height, stack: undefined, doubt: false }),
        };
    };
    const special = (key: string): BoardOption => ({
        key,
        label: [...coloursOf(key) ?? key].map(colour).join(t('and')),
        icon: <StackIcon stack={key} />,
        change: changeCell(i, { f: key[0], h: key.length, stack: key, doubt: false }),
    });
    const now = stack ?? (f === EMPTY ? EMPTY : `${f}${h}`);
    const all = ROWS.flatMap(row => row.map((key, n) => ({ ...option(key), row: !n })));
    if (modules?.sanctuaries) {
        all.push(
            { key: 'sanctuary', label: t('label_sanctuary'), icon: <StackIcon stack="BBSS" />, then: Object.values(SANCTUARIES).map(special), row: true },
            { key: 'begun', label: t('begun'), icon: <StackIcon stack="BSS" />, then: BEGUN.map(special), row: false },
        );
    }
    // Four high, it can only be one of the sanctuaries with that top.
    const ranked = more.flatMap(key => key[1] === '4' ? Object.values(SANCTUARIES).filter(name => name[0] === key[0]) : [key]);
    return { key: 'cell', title: t('ask_cell'), now, likely: likeliest(all, now, ranked), all };
}

function askWhisper({ whisper = 0 }: Cell, i: number, t: Translate): Question<PhotographedBoard> {
    const all = (['noWhisper', 'whisperAlone', 'whisperShared'] as const).map((label, n): BoardOption =>
        ({ key: String(n), label: t(label), change: changeCell(i, { whisper: n || undefined, whisperDoubt: false }) }));
    return { key: 'whisper', title: t('label_whisper'), now: String(whisper), likely: all, all };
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
    const numbers = NUMBERS.map(number);
    return { key: 'card', title: t('ask_card'), now, likely: likeliest(numbers, now, (card.more ?? []).map(String)), all: [...numbers, spirits] };
}

/** What stands on a cell, or what a card earns. */
export function askBoard({ board }: PhotographedBoard, { key }: Pick<Spot, 'key'>, t: Translate): Question<PhotographedBoard>[] {
    const i = Number(key.replace(/^\D+/, ''));
    if (key.startsWith('card')) return [askCard(board.cards[i], i, t)];
    const cell = board.cells[i];
    const questions = [askCell(cell, i, t, board.modules)];
    // A finished sanctuary holds no whisper.
    if (board.modules?.whispers && (cell.whisper || cell.f !== EMPTY && !cell.stack)) questions.push(askWhisper(cell, i, t));
    return cell.whisperDoubt && !cell.doubt ? questions.reverse() : questions;
}
