import React from 'react';
import type { BoardPhotoMessage } from '../../../i18n/boardPhoto';
import { likeliest, type Option, type Question, type Translate } from '../photoGame';
import { WHITE, type Point, type Spot } from '../pictureParts';
import { KINDS } from './kinds';
import { ANIMALS, freePlaces, LANDS, mean, type Animal, type Tile } from './tiles';

type TileOption = Option<Tile[]>;
const NONE = 'none';
const PAIRS = LANDS.flatMap((a, n) => LANDS.slice(n + 1).map(b => [a, b]));

/** The tile as it lies in the photo, so that the dividing line runs the way it is seen there. */
function TileIcon({ hex, sides }: { hex: Point[]; sides: string }) {
    const middle = mean(hex);
    const reach = Math.max(...hex.flatMap(p => p.map((v, n) => Math.abs(v - middle[n]))));
    const at = (p: Point) => p.map((v, n) => (20 + (v - middle[n]) / reach * 18).toFixed(1)).join();
    const first = [0, 1, 2, 3, 4, 5].find(side => sides[side] !== sides[(side + 5) % 6]);
    const half = first === undefined ? [] : [5, 6, 7, 8].map(n => hex[(first + n) % 6]);
    return (
        <svg viewBox="0 0 40 40" className="w-10 h-10" aria-hidden="true">
            <polygon points={hex.map(at).join(' ')} fill={KINDS[first === undefined ? sides[0] : sides[(first + 3) % 6]].fill} />
            {!!half.length && <polygon points={half.map(at).join(' ')} fill={KINDS[sides[first!]].fill} stroke={WHITE} strokeWidth="1.5" />}
        </svg>
    );
}

const AnimalIcon = ({ animal }: { animal: Animal | '' }) => (
    <svg viewBox="0 0 40 40" className="w-10 h-10" aria-hidden="true">
        <circle cx="20" cy="20" r="14" fill={animal ? KINDS[animal].fill : 'none'} stroke="currentColor" strokeWidth={animal ? 0 : 1.5} strokeDasharray="4 3" />
    </svg>
);

/** The land and the animal of the tile at a place, or whether a tile lies there at all. `outline`: its hexagon as the player sees it. */
export function askTile(tiles: Tile[], { key: spot, outline }: Pick<Spot, 'key' | 'outline'>, t: Translate): Question<Tile[]>[] {
    const known = tiles.find(({ at }) => at.join() === spot);
    const free = known ? undefined : freePlaces(tiles).find(({ at }) => at.join() === spot);
    if (!known && !free) return [];
    const tile: Tile = known ?? { ...free!, sides: '', token: '', doubt: false, unsure: false, mid: mean(free!.hex), gone: true };
    const put = (more: Partial<Tile>) => (old: Tile[]) =>
        known ? old.map(other => other.at.join() === spot ? { ...other, ...more } : other) : [...old, { ...tile, ...more }];

    const name = (kind: string) => t(`label_${kind}` as BoardPhotoMessage);
    const land = (sides: string): TileOption => ({
        key: sides,
        label: LANDS.filter(kind => sides.includes(kind)).map(name).join(t('or')),
        icon: <TileIcon hex={outline} sides={sides} />,
        change: put({ sides, doubt: false, gone: false }),
    });
    const noTile: TileOption = { key: NONE, label: t('noTile'), change: put({ gone: true }) };
    const allLands = [
        ...LANDS.map(a => land(a.repeat(6))),
        ...PAIRS.map(([a, b]): TileOption => ({
            ...land(a.repeat(3) + b.repeat(3)),
            key: a + b,
            change: undefined,
            then: [0, 1, 2, 3, 4, 5].map(turn => land(Array.from({ length: 6 }, (_, side) => (side + turn) % 6 < 3 ? a : b).join(''))),
        })),
    ];
    const landNow = tile.gone ? NONE : tile.sides;
    const lands: Question<Tile[]> = {
        key: 'land',
        title: t('ask_land'),
        now: landNow,
        likely: known ? likeliest([...allLands, noTile], landNow, tile.lands ?? []) : [],
        all: [...allLands, ...(tile.gone ? [] : [noTile])],
    };
    if (tile.gone) return [lands];

    const animal = (kind: string): TileOption => {
        const token = kind === NONE ? '' : kind as Animal;
        return { key: kind, label: token ? name(token) : t('noAnimal'), icon: <AnimalIcon animal={token} />, change: put({ token, unsure: false }) };
    };
    const now = tile.token || NONE;
    const allAnimals = [...ANIMALS, NONE].map(animal);
    const animals: Question<Tile[]> = {
        key: 'animal',
        title: t('ask_animal'),
        now,
        likely: likeliest(allAnimals, now, [...tile.kinds ?? ANIMALS]),
        all: allAnimals,
    };
    return tile.unsure && !tile.doubt ? [animals, lands] : [lands, animals];
}
