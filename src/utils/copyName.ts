const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Names a copy of an item without stacking suffixes: copying "Coins" or "Coins (Copy)" gives
 * "Coins (Copy)", then "Coins (Copy 2)", "Coins (Copy 3)" while those names are taken.
 * `numbered` is the suffix template with `{n}` for the number, e.g. " (Copy {n})".
 * Returns the name and the original name it was copied from (with any copy suffix removed).
 */
export function makeCopyName(name: string, taken: ReadonlySet<string>, suffix: string, numbered: string) {
    const [before, after = ''] = numbered.split('{n}');
    const trailing = new RegExp(`(?:${escape(suffix)}|${escape(before)}\\d+${escape(after)})$`);
    let base = name;
    while (trailing.test(base) && base.replace(trailing, '')) base = base.replace(trailing, '');
    let copy = `${base}${suffix}`;
    for (let n = 2; taken.has(copy); n++) copy = `${base}${before}${n}${after}`;
    return { name: copy, base };
}

/**
 * Default name for a new blank item: `format(n)` from `start` up, skipping names already taken
 * (module items included, since a module item with the same name would replace the new one).
 */
export function makeBlankItemName(taken: ReadonlySet<string>, start: number, format: (n: number) => string): string {
    let n = start;
    while (taken.has(format(n))) n++;
    return format(n);
}

/** Default "項目 N" / "Item N" names, which mark a board as unfinished for sharing. */
const DEFAULT_ITEM_NAME = new RegExp('^(\\u9805\\u76ee|Item)\\s*\\d+$', 'i');

export const isDefaultItemName = (name: string) => DEFAULT_ITEM_NAME.test(name);
