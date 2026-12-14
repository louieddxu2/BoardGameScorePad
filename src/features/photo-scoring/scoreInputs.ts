import type { GameSession, GameTemplate, Player, ScoreColumn, ScoreValue } from '../../types';
import { applyScoreInputValue } from '../../components/session/scoreInputUpdate';
import { applyStandardRate, hasSecondFactor, isSumPartsFormula } from '../../utils/scoreColumnFormula';
import { calculateScoreSession } from '../../utils/sessionScoring';
import { getScoringTemplate } from '../../utils/scoreboardModes';
import { resolveSelectedOptions } from '../../utils/scoring';
import { guideFor, type ObservationGuide } from './observationRules';
import { canReadPhoto } from './photoEligibility';

type InputKind = 'number' | 'list' | 'pair' | 'pairs' | 'choice' | 'choices';
type CanEdit = (playerId: string, column: ScoreColumn) => boolean;

export function inputKind(column: ScoreColumn): InputKind {
    if (isSumPartsFormula(column.formula)) return hasSecondFactor(column.formula) ? 'pairs' : 'list';
    if (column.formula === 'a1×a2') return 'pair';
    if (column.inputType === 'clicker') return column.isMultiSelect ? 'choices' : 'choice';
    return 'number';
}

export interface PhotoCell {
    player: Player;
    column: ScoreColumn;
    seat: number;
    field: number;
    guide?: ObservationGuide;
}

export interface PhotoPlan {
    game: string;
    cells: PhotoCell[];
    fingerprint: string;
}

/** Pin model-facing numbers to this snapshot. Only the app knows the storage IDs. */
export function planPhoto(session: GameSession, template: GameTemplate, target: string | null, canEdit: CanEdit): PhotoPlan {
    const active = getScoringTemplate(template, session.enabledModeIds);
    const cells: PhotoCell[] = [];
    session.players.forEach((player, i) => {
        if (target !== null && target !== player.id) return;
        active.columns.forEach((column, j) => {
            if (!canReadPhoto(column) || !canEdit(player.id, column)) return;
            // A shared input changes every player, even if sent through one player's column.
            if (column.isShared && (i !== 0 || (target !== null && session.players.length > 1) ||
                !session.players.every(p => canEdit(p.id, column)))) return;
            cells.push({ player, column, seat: i + 1, field: j + 1, guide: guideFor(active, column) });
        });
    });
    const game = active.name || session.name;
    const fingerprint = JSON.stringify([
        session.id, session.status, session.templateId, template.id, template.bggId, game, session.enabledModeIds,
        session.players.map(p => [p.id, p.name, p.color]), active.columns,
        cells.map(cell => [cell.seat, cell.field]),
    ]);
    return { game, cells, fingerprint };
}

export function observationKind(cell: PhotoCell) {
    return cell.guide?.sumPrintedValues ? 'list' : inputKind(cell.column);
}

export function describeCell(cell: PhotoCell) {
    const { player, column, seat, field, guide } = cell;
    const kind = observationKind(cell);
    const color = /--c-p-([a-z]+)/.exec(player.color)?.[1] ?? player.color;
    const options = kind === 'choice' || kind === 'choices'
        ? column.quickActions?.map(({ label, value }, i) => ({ index: i + 1, label, value })) : undefined;
    return {
        player: seat, name: player.name, color, field, item: column.name, kind,
        unit: column.unit, factors: column.subUnits, options, shared: column.isShared || undefined,
        measure: (kind === 'number' || kind === 'list') && /×c1|f\d+\(a1\)/.test(column.formula)
            ? 'Raw quantity before point conversion, including incomplete groups.' : undefined,
        lookFor: guide?.lookFor,
    };
}

/** Inputs are raw observations, never model-calculated totals. No string or null coercion. */
export function decodeInput(column: ScoreColumn, values: unknown) {
    if (!Array.isArray(values) || values.length > 256 ||
        !values.every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e9)) return null;
    const kind = inputKind(column);
    if (kind === 'number') return values.length === 1 ? values[0] as number : null;
    if (kind === 'pair') return values.length === 2 ? { factors: values as number[] } : null;
    if (kind === 'choice' || kind === 'choices') {
        const options = column.quickActions ?? [];
        if (!options.length || new Set(values).size !== values.length ||
            !values.every(n => Number.isInteger(n) && n >= 1 && n <= options.length)) return null;
        const ids = values.map(n => options[n - 1].id);
        if (kind === 'choice') return ids.length === 1 ? { optionId: ids[0] } : null;
        return { multiOptionIds: ids };
    }
    if (!values.length) return null;
    if (kind === 'list') return { history: values.map(n => String(applyStandardRate(column, n))) };
    if (values.length % 2) return null;
    const history: string[] = [];
    for (let i = 0; i < values.length; i += 2) history.push(String(values[i] * values[i + 1]));
    return { history };
}

export interface Reading {
    cell: PhotoCell;
    values: number[];
    evidence: string;
    centers?: [number, number][];
}

// Preserve separate items through both reads, even if the board stores only one subtotal.
export function decodeObservation(cell: PhotoCell, values: unknown) {
    if (!cell.guide?.sumPrintedValues) return decodeInput(cell.column, values);
    if (!Array.isArray(values) || !values.length || values.length > 256 ||
        values.some(value => decodeInput(cell.column, [value]) === null)) return null;
    return decodeInput(cell.column, [values.reduce((sum, value) => sum + value, 0)]);
}

export function existingInput(cell: PhotoCell, session: GameSession) {
    return session.players.some(p => (cell.column.isShared || p.id === cell.player.id) &&
        p.scores[cell.column.id] !== undefined);
}

export function describeInput(column: ScoreColumn, score?: ScoreValue) {
    const options = resolveSelectedOptions(column, score);
    if (options.length) return options.map(o => o.label || o.value).join(', ');
    return score?.parts.join(column.formula === 'a1×a2' ? ' × ' : ' + ') ?? '';
}

/** Recheck permissions, player identities, active modes and touched inputs after asynchronous reads. */
export function previewPhoto(
    original: PhotoPlan, latest: PhotoPlan, before: GameSession, current: GameSession,
    template: GameTemplate, selected: Reading[],
) {
    if (latest.fingerprint !== original.fingerprint || current.status !== 'active') return null;
    let next = current;
    for (const { cell, values } of selected) {
        if (!original.cells.includes(cell)) return null;
        const { column, player } = cell;
        if (current.players.some((p, i) => (column.isShared || p.id === player.id) &&
            JSON.stringify(p.scores[column.id]) !== JSON.stringify(before.players[i]?.scores[column.id]))) return null;
        const input = decodeObservation(cell, values);
        if (input === null) return null;
        next = applyScoreInputValue(next, column, player.id, input);
    }
    return calculateScoreSession(next, template);
}
