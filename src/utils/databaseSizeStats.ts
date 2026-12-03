import type { Table } from 'dexie';

export interface TableStats {
    name: string;
    count: number;
    size: number;
}

/** Approximate in-memory size shown by the database inspector. */
export const calculateObjectSize = (obj: any): number => {
    if (!obj) return 0;
    // For LocalImage records, count the blob size explicitly
    if (obj.blob instanceof Blob) {
        return obj.blob.size;
    }
    // Fallback: estimate using JSON string length * 2 (UTF-16)
    try {
        const str = JSON.stringify(obj);
        return str ? str.length * 2 : 0;
    } catch (e) {
        return 0;
    }
};

/** Per-table row counts and sizes, largest first. */
export async function analyzeDatabaseTables(tables: readonly Table[]): Promise<TableStats[]> {
    const results: TableStats[] = [];
    for (const table of tables) {
        const count = await table.count();
        let size = 0;

        if (count < 5000) {
            await table.each((item: any) => {
                size += calculateObjectSize(item);
            });
        } else {
            // Estimate for huge tables
            size = count * 100; // Rough average
        }

        results.push({ name: table.name, count, size });
    }
    // Sort by Size (Desc)
    return results.sort((a, b) => b.size - a.size);
}
