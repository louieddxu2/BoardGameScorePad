/** Split a list into consecutive rows, putting any extra items in the first rows. */
export function balancedRows(count: number, maxColumns: number) {
    if (count < 1 || maxColumns < 1) return [];
    const rows = Math.ceil(count / maxColumns);
    const base = Math.floor(count / rows);
    const extra = count % rows;
    return Array.from({ length: rows }, (_, index) => ({
        offset: index * base + Math.min(index, extra),
        size: base + Number(index < extra),
    }));
}
