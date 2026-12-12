import { birds, llama, llamaCards, llamaName, pointUnit, returnedAnimals, zoo, zooName } from '../../data/photoObservationGuides';
import type { GameTemplate, ScoreColumn } from '../../types';

/** These describe visible objects, never points. An inventory gives us a second,
 * independent way to observe a quantity, even when pieces in one pile overlap. */
export interface ObservationGuide {
    lookFor: string;
    sumPrintedValues?: boolean;
    inventory?: { total: number; elsewhere: string };
}

const returned = (animal: string): ObservationGuide => ({
    lookFor: `Physical ${animal} on the small return board beside this player's board. Count side-on pieces too.`,
    inventory: {
        total: 3,
        elsewhere: `Count only ${animal} remaining on the large personal board, including the outer gray starting stones. Exclude the separate small return board.`,
    },
});

export function guideFor(template: GameTemplate, column: ScoreColumn): ObservationGuide | undefined {
    const name = template.name.replace(/\s+/g, '');
    const field = column.name.replace(/\s+/g, '');
    const sumPrintedValues = column.inputType === 'keypad' && column.formula === 'a1' &&
        (pointUnit.test(column.unit?.trim() ?? '') || (llamaName.test(name) && llamaCards.test(field)));
    if (zooName.test(name) && column.inputType === 'keypad' && !column.formula.includes('+next') &&
        !column.formula.includes('×a2') && !pointUnit.test(column.unit ?? '')) {
        const animal = returnedAnimals.find(([pattern]) => pattern.test(field));
        if (animal) return returned(animal[1]);
    }
    const guides = zooName.test(name) ? zoo : llamaName.test(name) ? llama : template.bggId === '266192' ? birds : [];
    const match = guides.find(([pattern]) => pattern.test(field));
    if (sumPrintedValues) return {
        sumPrintedValues: true,
        lookFor: match?.[1] ?? 'Read the visible point value on each item separately or one explicit score on the score sheet.',
    };
    if (match) return { lookFor: match[1] };
}

/** Count object centers once. Reject repeated detections instead of rounding a noisy result. */
export function countCenters(raw: unknown) {
    if (!Array.isArray(raw) || raw.length % 2 || raw.length > 512 ||
        !raw.every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100)) return null;
    for (let i = 0; i < raw.length; i += 2) {
        for (let j = 0; j < i; j += 2) {
            if (Math.hypot(raw[i] - raw[j], raw[i + 1] - raw[j + 1]) < 1) return null;
        }
    }
    return [raw.length / 2];
}
