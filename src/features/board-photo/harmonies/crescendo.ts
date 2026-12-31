/** The rules of the expansion Crescendo: boards C and D, sanctuaries and whispers. */

/** The ten sanctuaries, by their two colours. From the top down. */
export const SANCTUARIES: Record<string, string> = {
    GR: 'GRNN', YG: 'YYGG', RB: 'RNBB', SY: 'SSYY', BY: 'BBBY', BS: 'BBSS', RY: 'RNNY', GS: 'GNSS', GB: 'GGNB', SR: 'SSRN',
};
const ORDINARY = /^(S{1,3}|N{1,2}|GN{0,2}|R[NSR]?|B|Y)$/;
/** Begun sanctuaries that are no ordinary stack any more. */
export const BEGUN = [...new Set(Object.values(SANCTUARIES).flatMap(stack => [stack.slice(2), stack.slice(1)]))]
    .filter(stack => !ORDINARY.test(stack));

/** The two colours of a finished sanctuary; undefined for one that is only begun. */
export const coloursOf = (stack: string) => Object.keys(SANCTUARIES).find(name => SANCTUARIES[name] === stack);

/** Points for every neighbour on top of which one of its colours lies, whatever stands there. */
export const PER_NEIGHBOUR = 3;
/** A whisper by itself, and one that shares its place with another cube. */
export const WHISPER = [0, 2, 5];

/** The cells of board D that are not dry from the start. */
const WET = [0, 1, 2, 4, 19, 23, 24];

/** What the side of the board changes. */
export interface SideRules {
    tree: number[];
    field: number;
    building: number;
    /** Different tokens a building needs around it. */
    around: number;
    /** Trees and fields only count off the dry ground. */
    wet?: number[];
}
const BASE: SideRules = { tree: [0, 1, 3, 7], field: 5, building: 5, around: 3 };
const SIDES: Record<string, SideRules> = {
    C: { ...BASE, building: 8, around: 4 },
    D: { ...BASE, tree: [0, 2, 4, 9], field: 6, wet: WET },
};
export const rulesOf = (side: string) => SIDES[side] ?? BASE;
