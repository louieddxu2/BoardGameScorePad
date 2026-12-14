import { kingdomTerrains as terrains, kingdomBonuses as bonuses } from '../../data/photoObservationGuides';
import type { GameTemplate } from '../../types';
import type { PhotoPlan, Reading } from './scoreInputs';
import { inputKind } from './scoreInputs';

export interface Tile {
    terrain: string;
    marks: number;
}

/** Group equal, edge-connected tiles. A diagonal or a second disconnected area
 * of the same terrain must not contribute to another area's multiplier. */
export function groupTerritories(tiles: Tile[], width: number) {
    const visited = new Set<number>();
    const groups: { terrain: string; count: number; marks: number }[] = [];
    for (let start = 0; start < tiles.length; start++) {
        if (visited.has(start)) continue;
        const terrain = tiles[start].terrain;
        const group = { terrain, count: 0, marks: 0 };
        const stack = [start];
        while (stack.length) {
            const i = stack.pop()!;
            if (visited.has(i) || tiles[i]?.terrain !== terrain) continue;
            visited.add(i);
            group.count++;
            group.marks += tiles[i].marks;
            if (i % width) stack.push(i - 1);
            if (i % width < width - 1) stack.push(i + 1);
            stack.push(i - width, i + width);
        }
        groups.push(group);
    }
    return groups;
}

// Bind the board's observation rules only when its identity AND active input schema match.
const compact = (value: string) => value.replace(/\s/g, '');

export function usesSquareKingdom(template: GameTemplate, plan: PhotoPlan) {
    if (template.bggId !== '204583' || !plan.cells.length) return false;
    const byPlayer = new Map<number, Set<string>>();
    for (const { column, seat } of plan.cells) {
        const names = byPlayer.get(seat) ?? new Set<string>();
        const name = compact(column.name);
        if (names.has(name) || column.isShared) return false;
        names.add(name);
        byPlayer.set(seat, names);
        if (terrains.has(name) && inputKind(column) === 'pairs') continue;
        const choices = column.quickActions;
        if (bonuses.has(name) && inputKind(column) === 'choice' && choices?.length === 2 &&
            choices.some(c => c.value === 0) && choices.some(c => c.value === bonuses.get(name)?.points)) continue;
        return false;
    }
    return [...byPlayer.values()].every(names => [...terrains.keys()].every(name => names.has(name)));
}

function readTiles(reply: unknown, seat: number) {
    const boards = (reply as { boards?: unknown } | null)?.boards;
    if (!Array.isArray(boards)) throw new Error('invalid');
    const matches = boards.filter(board => board?.player === seat);
    const rows: unknown = matches[0]?.rows;
    if (matches.length !== 1 || !Array.isArray(rows) || rows.length !== 5) return;
    const cells: string[] = [];
    for (const row of rows) {
        if (typeof row !== 'string') return;
        const squares = row.trim().split(/\s+/);
        if (squares.length !== 5 || !squares.every(x => /^(?:[WGFBLM][0-3]|C0|X0)$/.test(x))) return;
        cells.push(...squares);
    }
    if (cells.filter(value => value === 'C0').length !== 1) return;
    if (cells.filter(value => value === 'X0').length % 2) return;
    return cells;
}

/** Every occupied square except the castle must have a distinct edge-adjacent
 * partner. Test for a domino covering using a checkerboard bipartite matching. */
function canCover(board: string[]) {
    const pair = new Map<number, number>();
    const occupied = (i: number) => board[i] && !['C0', 'X0'].includes(board[i]);
    const match = (i: number, seen: Set<number>): boolean => {
        const neighbors = [i - 5, i + 5];
        if (i % 5) neighbors.push(i - 1);
        if (i % 5 < 4) neighbors.push(i + 1);
        for (const j of neighbors) {
            if (!occupied(j) || seen.has(j)) continue;
            seen.add(j);
            const other = pair.get(j);
            if (other === undefined || match(other, seen)) {
                pair.set(j, i);
                return true;
            }
        }
        return false;
    };
    let count = 0;
    for (let i = 0; i < board.length; i++) {
        if (!occupied(i)) continue;
        count++;
        if (i % 2 === 0 && !match(i, new Set())) return false;
    }
    return pair.size * 2 === count;
}

/** Two independent board reads, second from a half-turn. A single disputed tile can
 * change several connected components, so compare the actual cells before scoring. */
export function readKingdoms(plan: PhotoPlan, upright: unknown, inverted: unknown) {
    const readings: Reading[] = [];
    const seats = new Set(plan.cells.map(cell => cell.seat));
    const boards = [...seats].map(seat => ({ seat, board: readTiles(upright, seat) }));
    for (const { seat, board } of boards) {
        const other = readTiles(inverted, seat)?.reverse();
        if (!board || !other || board.some((value, i) => value !== other[i]) || !canCover(board)) continue;
        // With two identical transcriptions, the model may have reused a single visible board.
        if (boards.some(candidate => candidate.seat !== seat && candidate.board?.join() === board.join())) continue;
        const tiles = board.map(value => ({ terrain: value[0], marks: Number(value[1]) }));
        const connected = groupTerritories(tiles.map(tile => ({ ...tile, terrain: tile.terrain === 'X' ? 'empty' : 'land' })), 5);
        if (connected.filter(group => group.terrain === 'land').length !== 1) continue;
        const groups = groupTerritories(tiles, 5);
        for (const cell of plan.cells.filter(candidate => candidate.seat === seat)) {
            const name = compact(cell.column.name);
            const terrain = terrains.get(name);
            if (terrain) {
                const parts = groups.filter(group => group.terrain === terrain);
                const values = parts.flatMap(group => [group.count, group.marks]);
                readings.push({
                    cell, values: values.length ? values : [0, 0],
                    evidence: parts.map(group => `${group.count} × ${group.marks}`).join(' + ') || '0',
                });
            } else {
                const qualifies = bonuses.get(name)?.role === 'center' ? board[12] === 'C0' : !board.includes('X0');
                const option = cell.column.quickActions!.findIndex(action => action.value === (qualifies ? bonuses.get(name)?.points : 0));
                if (option >= 0) readings.push({ cell, values: [option + 1], evidence: cell.column.quickActions![option].label });
            }
        }
    }
    return readings;
}
