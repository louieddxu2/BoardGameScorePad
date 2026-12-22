import { db } from '../../../db';
import { BggGame, SavedListItem } from '../../../types';
import { parseCSV } from '../../../utils/csv';
import {
    BgStatsExport, BgStatsGame, ImportAnalysisReport, ImportCategoryData, ImportManualLinks
} from '../../bgstats/types';
import { bgStatsEntityService } from '../../bgstats/services/bgStatsEntityService';
import { integrationTranslations, IntegrationTranslationKey } from '../../../i18n/integration';

const EXPANSION_CELL_VALUES = new Set(['y', 'yes', 'true', '1', 'expansion', '是', '擴充']); // CSV 擴充欄中代表擴充的值

// Static translation helper for non-React context
const t = (key: IntegrationTranslationKey, params?: Record<string, string | number>): string => {
    const lang = (localStorage.getItem('app_language') || 'zh-TW') as 'zh-TW' | 'en';
    const dict = (integrationTranslations[lang] || integrationTranslations['zh-TW']) as any;
    let text = dict[key] || key;
    if (params) {
        Object.entries(params).forEach(([k, v]) => {
            text = text.replace(`{${k}}`, String(v));
        });
    }
    return text;
};

/**
 * Game-catalog CSV import: supported exports are BGG Collection and GeekGroup.
 * See ../importSources.ts for the source contract. File uploads, CSV URLs and
 * Google Sheets are delivery methods for that data, not additional sources.
 * BG Stats JSON / play history is handled by bgStatsImportService separately.
 * BgStatsGame / BgStatsExport below are reused as an internal staging model;
 * that reuse does not make this service a BG Stats file importer.
 */
export const gameCatalogImportService = {

    /**
     * 解析 CSV 並將其轉換為 "偽" BGStats 格式以供分析器使用
     */
    async analyzeData(csvText: string, onProgress?: (msg: string) => void): Promise<ImportAnalysisReport> {
        // 0. Safety Check: Is it HTML?
        if (csvText.trim().toLowerCase().startsWith('<!doctype html') || csvText.trim().toLowerCase().startsWith('<html')) {
            throw new Error(t('bgg_err_html_detected'));
        }

        const rows = parseCSV(csvText);
        if (rows.length < 2) throw new Error(t('bgg_err_empty_csv'));

        // 1. Parse Header
        // Skip empty lines at the beginning
        let headerRowIndex = 0;
        while (headerRowIndex < rows.length && rows[headerRowIndex].length <= 1) {
            headerRowIndex++;
        }

        if (headerRowIndex >= rows.length) throw new Error(t('bgg_err_no_header'));

        const header = rows[headerRowIndex].map(h => h.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '')); // 保留中文
        console.log("[BGG Import] Detected Headers:", header);

        const findIdx = (candidates: string[]) => {
            // 1. Strict cleaning match first
            for (const c of candidates) {
                const cleanCand = c.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
                const idx = header.indexOf(cleanCand);
                if (idx !== -1) return idx;
            }
            // 2. Fuzzy contains match (Fallback)
            for (const c of candidates) {
                const cleanCand = c.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]/g, '');
                if (cleanCand.length < 3) continue; // Avoid matching super short terms fuzzily
                const idx = header.findIndex(h => h.includes(cleanCand));
                if (idx !== -1) return idx;
            }
            return -1;
        };

        const idx = {
            // 支援中文欄位名稱
            id: findIdx(['Game ID', 'ObjectID', 'BGGID', 'id', 'gameid', '遊戲ID', '編號', 'bgg編號']),
            name: findIdx(['Name', 'ObjectName', 'Title', 'PrimaryName', 'objectname', '名稱', '遊戲名稱', '中文名稱']),
            altNames: findIdx(['altnames', 'alternate names', '別名', '其他名稱', '英文名稱']),
            year: findIdx(['YearPublished', 'Year', 'yearpublished', '年份', '出版年份']),
            minPlayers: findIdx(['Min Players', 'minplayers', '最小人數', '最少人數']),
            maxPlayers: findIdx(['Max Players', 'maxplayers', '最大人數', '最多人數']),
            minDuration: findIdx(['Min Duration', 'minduration', '最短時間']),
            maxDuration: findIdx(['Max Duration', 'MaxPlayTime', 'playingtime', 'duration', 'maxplaytime', '時間', '遊戲時間']),
            minAge: findIdx(['Min Age', 'age', 'minage', '年齡', '適用年齡']),
            rank: findIdx(['Rank', 'GameRank', 'rank', '排名']),
            rating: findIdx(['BGG Rating', 'bayesaverage', 'Rating', '評分']),
            weight: findIdx(['Weight', 'AverageWeight', 'Complexity', 'averageweight', '重度', '複雜度']),
            bestPlayers: findIdx(['Best Players', 'Recommended Players', 'BGGBestPlayers', '最佳人數', '推薦人數']),
            designers: findIdx(['Designers', 'Designer', '設計師']),
            mechanisms: findIdx(['Mechanics', 'Mechanisms', '機制', '遊戲機制']),
            categories: findIdx(['Categories', 'Category', '分類', '遊戲分類']),
            domains: findIdx(['Domain', 'Domains', '領域', '遊戲領域']),
            families: findIdx(['Family', 'Families', '家族', '系列']),
            // BGG's collection export has an Expansion column (Y / -); its other export an itemtype column (expansion / standalone).
            expansion: findIdx(['Expansion', 'itemtype', '擴充']),
        };

        if (idx.id === -1 || idx.name === -1) {
            throw new Error(t('bgg_err_format_mismatch'));
        }

        if (onProgress) onProgress(t('bgg_prog_parsing', { count: rows.length - 1 }));

        const importGames: BgStatsGame[] = [];
        const seenIds = new Set<number>();

        // 2. Convert CSV Rows to Pseudo-BgStatsGame objects
        for (let i = headerRowIndex + 1; i < rows.length; i++) {
            const row = rows[i];
            if (row.length < 2) continue;

            const getVal = (index: number) => (index !== -1 && index < row.length) ? row[index] : undefined;
            const idStr = getVal(idx.id);
            const name = getVal(idx.name);

            // [Strict Mode] 必須有 ID 且為有效正整數，否則跳過
            if (!idStr || !name) continue;

            const bggId = parseInt(idStr, 10);
            if (isNaN(bggId) || bggId <= 0) continue;

            if (seenIds.has(bggId)) continue;
            seenIds.add(bggId);

            const getNum = (index: number) => {
                const valStr = getVal(index);
                return valStr ? parseFloat(valStr.replace(/[^-0-9.]/g, '')) || 0 : 0;
            };

            // 解析別名：支援 | 或 , 分隔
            let altNames: string[] = [];
            const rawAltNames = getVal(idx.altNames);
            if (rawAltNames) {
                altNames = rawAltNames.split(/[|,;]/).map(s => s.trim()).filter(s => s && s.toLowerCase() !== name.toLowerCase());
            }

            // 解析最佳人數
            let bestPlayers: number[] = [];
            const bestPlayersStr = getVal(idx.bestPlayers);
            if (bestPlayersStr) {
                const matches = bestPlayersStr.match(/\d+/g);
                if (matches) {
                    bestPlayers = Array.from(new Set(matches.map(s => parseInt(s)))).sort((a, b) => a - b);
                }
            }

            // 解析機制與分類
            const parseTags = (raw: string | undefined, useSpaceFallback = false) => {
                if (!raw) return [];
                // 若含有明確分隔符，優先使用
                if (/[|,;]/.test(raw)) {
                    return raw.split(/[|,;]/).map(s => s.trim()).filter(Boolean);
                }
                // 若沒有顯式分隔符，但設定了 space fallback (用於 Domain / Family)
                if (useSpaceFallback) {
                    return raw.split(/\s+/).map(s => s.trim()).filter(Boolean);
                }
                // 只有單一項目
                return [raw.trim()].filter(Boolean);
            };

            const mechanisms = parseTags(getVal(idx.mechanisms));
            const categories = parseTags(getVal(idx.categories));
            const domains = parseTags(getVal(idx.domains), true); // 空間分隔
            const families = parseTags(getVal(idx.families), true); // 空間分隔
            // Only when the file has the column: a game it marks as a base game loses an earlier expansion mark.
            const expansionVal = getVal(idx.expansion)?.trim().toLowerCase();
            const isExpansion = idx.expansion === -1 ? undefined : EXPANSION_CELL_VALUES.has(expansionVal ?? '');
            const isCooperative = mechanisms.some(m => m.toLowerCase().includes('cooperative game'));

            const game: any = {
                id: bggId,
                uuid: `bgg:${bggId}`,
                name: name,
                bggId: bggId,
                bggName: name,
                altNames: altNames,
                bggYear: getNum(idx.year),
                designers: getVal(idx.designers),
                minPlayerCount: getNum(idx.minPlayers),
                maxPlayerCount: getNum(idx.maxPlayers),
                maxPlayTime: getNum(idx.maxDuration) || getNum(idx.minDuration),
                minAge: getNum(idx.minAge),
                averageWeight: getNum(idx.weight),
                rank: getNum(idx.rank),
                rating: getNum(idx.rating),
                bestPlayers: bestPlayers,
                modificationDate: new Date().toISOString(),
                cooperative: isCooperative,
                mechanisms: mechanisms,
                categories: categories,
                domains: domains,
                families: families,
                isExpansion
            };

            importGames.push(game);
        }

        // 3. Analyze against Local Database
        const savedGames = await db.savedGames.toArray();
        const matchedImportIds = new Set<number>();
        const matchedLocalIds = new Set<string>();

        const localByBggId = new Map<string, SavedListItem>();
        const localByName = new Map<string, SavedListItem>();

        savedGames.forEach(local => {
            if (local.bggId) localByBggId.set(local.bggId.toString(), local);
            const cleanName = local.name.trim().toLowerCase();
            if (cleanName) localByName.set(cleanName, local);
        });

        importGames.forEach(imp => {
            let matchFound = false;
            // BGG ID Match
            if (imp.bggId && imp.bggId > 0) {
                const match = localByBggId.get(imp.bggId.toString());
                if (match) {
                    matchedImportIds.add(imp.id);
                    matchedLocalIds.add(match.id);
                    matchFound = true;
                }
            }
            // Name Match
            if (!matchFound && imp.name) {
                const match = localByName.get(imp.name.trim().toLowerCase());
                if (match) {
                    matchedImportIds.add(imp.id);
                    matchedLocalIds.add(match.id);
                    matchFound = true;
                }
            }

            // [New] Alt Name Match (CSV provided aliases vs Local Name)
            // 這是為了解決 CSV 中有 "Catan" 且別名欄有 "卡坦島"，而本地遊戲只有 "卡坦島" (無 ID) 的情況
            if (!matchFound && imp.altNames && imp.altNames.length > 0) {
                for (const alt of imp.altNames) {
                    const match = localByName.get(alt.trim().toLowerCase());
                    if (match) {
                        matchedImportIds.add(imp.id);
                        matchedLocalIds.add(match.id);
                        matchFound = true;
                        break;
                    }
                }
            }
        });

        // [Update] Also filter out local games that already have a BGG ID
        const localUnmatched = savedGames.filter(l => !matchedLocalIds.has(l.id) && !l.bggId);

        const importUnmatched = importGames.filter(i => !matchedImportIds.has(i.id));
        const emptyCategory: ImportCategoryData = { localUnmatched: [], importUnmatched: [], matchedCount: 0 };

        return {
            games: {
                localUnmatched,
                importUnmatched,
                matchedCount: matchedImportIds.size
            },
            players: emptyCategory,
            locations: emptyCategory,
            sourceData: { games: importGames }
        };
    },

    /**
     * 執行匯入
     */
    async importData(
        sourceData: BgStatsExport,
        links: ImportManualLinks,
        onProgress?: (msg: string) => void
    ): Promise<number> {

        const sourceGames = sourceData.games || [];
        if (sourceGames.length === 0) return 0;

        if (onProgress) onProgress(t('bgg_prog_preparing', { count: sourceGames.length }));

        const gameLinks = links.games;
        let linkedCount = 0;
        const bggUpdates: BggGame[] = [];
        const savedGameUpdates: { id: string, bggId: string }[] = [];

        const allSavedGames = await db.savedGames.toArray();
        const allTemplates = await db.templates.toArray();
        const allBuiltins = await db.builtins.toArray();

        const savedGamesByName = new Map<string, string>();
        const savedGamesByBggId = new Map<string, string>();

        const localNamesByBggId = new Map<string, Set<string>>();

        const harvestLocalNames = (items: { bggId?: string, name: string }[]) => {
            items.forEach(item => {
                if (item.bggId && item.name) {
                    const bggId = item.bggId;
                    if (!localNamesByBggId.has(bggId)) {
                        localNamesByBggId.set(bggId, new Set());
                    }
                    localNamesByBggId.get(bggId)!.add(item.name.trim());
                }
            });
        };

        harvestLocalNames(allSavedGames);
        harvestLocalNames(allTemplates);
        harvestLocalNames(allBuiltins);

        allSavedGames.forEach(g => {
            savedGamesByName.set(g.name.toLowerCase(), g.id);
            if (g.bggId) savedGamesByBggId.set(g.bggId, g.id);
        });

        for (const srcGame of sourceGames) {
            if (!srcGame.bggId) continue;

            const bggIdStr = srcGame.bggId.toString();
            const csvAltNames = new Set<string>((srcGame as any).altNames || []);

            // [Check 1] 檢查是否有手動連結或自動配對的 SavedGame
            let targetLocalId: string | undefined = undefined;
            if (gameLinks.has(srcGame.id)) {
                targetLocalId = gameLinks.get(srcGame.id)!.targetId;
            } else {
                const cleanName = srcGame.name.toLowerCase();
                if (savedGamesByName.has(cleanName)) {
                    targetLocalId = savedGamesByName.get(cleanName);
                } else if (savedGamesByBggId.has(bggIdStr)) {
                    targetLocalId = savedGamesByBggId.get(bggIdStr);
                }

                // 反向別名搜尋
                if (!targetLocalId && srcGame.bggId > 0 && csvAltNames.size > 0) {
                    for (const alt of Array.from(csvAltNames)) {
                        const cleanAlt = (alt as string).trim().toLowerCase();
                        const potentialId = savedGamesByName.get(cleanAlt);
                        if (potentialId) {
                            const localGame = allSavedGames.find(g => g.id === potentialId);
                            if (localGame && !localGame.bggId) {
                                targetLocalId = potentialId;
                                break;
                            }
                        }
                    }
                }
            }

            if (targetLocalId) {
                savedGameUpdates.push({ id: targetLocalId, bggId: bggIdStr });
                const localGame = allSavedGames.find(g => g.id === targetLocalId);
                if (localGame && localGame.name.trim().toLowerCase() !== srcGame.name.trim().toLowerCase()) {
                    csvAltNames.add(localGame.name.trim());
                }
                linkedCount++;
            }

            const existingLocalNames = localNamesByBggId.get(bggIdStr);
            if (existingLocalNames) {
                existingLocalNames.forEach(name => {
                    if (name.toLowerCase() !== srcGame.name.trim().toLowerCase()) {
                        csvAltNames.add(name);
                    }
                });
            }

            const bggData: BggGame = {
                id: bggIdStr,
                name: srcGame.name,
                altNames: Array.from(csvAltNames),
                year: srcGame.bggYear,
                designers: srcGame.designers,
                minPlayers: srcGame.minPlayerCount,
                maxPlayers: srcGame.maxPlayerCount,
                playingTime: srcGame.maxPlayTime,
                minAge: srcGame.minAge,
                rank: srcGame.rank,
                rating: (srcGame as any).rating,
                complexity: srcGame.averageWeight,
                bestPlayers: (srcGame as any).bestPlayers,
                mechanisms: (srcGame as any).mechanisms,
                categories: (srcGame as any).categories,
                domains: (srcGame as any).domains,
                families: (srcGame as any).families,
                cooperative: (srcGame as any).cooperative,
                isExpansion: (srcGame as any).isExpansion,
                updatedAt: Date.now()
            };

            bggUpdates.push(bggData);
        }

        const CHUNK_SIZE = 2000;
        const totalBgg = bggUpdates.length;

        for (let i = 0; i < totalBgg; i += CHUNK_SIZE) {
            const chunk = bggUpdates.slice(i, i + CHUNK_SIZE);
            const currentProgress = Math.min(totalBgg, i + CHUNK_SIZE);
            if (onProgress) onProgress(t('bgg_prog_writing', { current: currentProgress, total: totalBgg }));

            await (db as any).transaction('rw', db.bggGames, async () => {
                const ids = chunk.map(g => g.id);
                const existingGames = await db.bggGames.bulkGet(ids);
                const finalChunk = chunk.map((newG, idx) => {
                    const oldG = existingGames[idx];
                    if (oldG) {
                        const oldAltNames = (oldG.altNames || []) as string[];
                        const newAltNames = (newG.altNames || []) as string[];
                        let altNames = new Set<string>([...oldAltNames, ...newAltNames]);

                        if (oldG.name && oldG.name !== newG.name) altNames.add(oldG.name);
                        altNames.delete(newG.name);

                        return {
                            ...newG,
                            altNames: Array.from(altNames),
                            year: newG.year || oldG.year,
                            minPlayers: newG.minPlayers || oldG.minPlayers,
                            maxPlayers: newG.maxPlayers || oldG.maxPlayers,
                            playingTime: newG.playingTime || oldG.playingTime,
                            rating: newG.rating || oldG.rating,
                            complexity: newG.complexity || oldG.complexity,
                            bestPlayers: newG.bestPlayers?.length ? newG.bestPlayers : oldG.bestPlayers,
                            mechanisms: newG.mechanisms?.length ? newG.mechanisms : oldG.mechanisms,
                            categories: newG.categories?.length ? newG.categories : oldG.categories,
                            domains: newG.domains?.length ? newG.domains : oldG.domains,
                            families: newG.families?.length ? newG.families : oldG.families,
                            cooperative: typeof newG.cooperative === 'boolean' ? newG.cooperative : oldG.cooperative,
                            isExpansion: typeof newG.isExpansion === 'boolean' ? newG.isExpansion : oldG.isExpansion
                        };
                    }
                    return newG;
                });
                await db.bggGames.bulkPut(finalChunk);
            });
            await new Promise(r => setTimeout(r, 0));
        }

        if (savedGameUpdates.length > 0) {
            if (onProgress) onProgress(t('bgg_prog_updating_links', { count: savedGameUpdates.length }));
            for (let i = 0; i < savedGameUpdates.length; i += CHUNK_SIZE) {
                const chunk = savedGameUpdates.slice(i, i + CHUNK_SIZE);
                await (db as any).transaction('rw', db.savedGames, async () => {
                    const promises = chunk.map(update => db.savedGames.update(update.id, { bggId: update.bggId }));
                    await Promise.all(promises);
                });
                await new Promise(r => setTimeout(r, 0));
            }
        }

        if (onProgress) onProgress(t('bgg_prog_propagating'));
        await this.propagateBggIds();
        return linkedCount;
    },

    async propagateBggIds() {
        try {
            const templates = await db.templates.toArray();
            const builtins = await db.builtins.toArray();
            const savedGames = await db.savedGames.toArray();
            const gameBggMap = new Map<string, string>();
            savedGames.forEach(g => {
                if (g.bggId && g.name) gameBggMap.set(g.name.trim().toLowerCase(), g.bggId);
            });

            const updates: Promise<any>[] = [];
            const processTemplates = async (list: any[], table: any) => {
                for (const t of list) {
                    if (!t.bggId) {
                        const cleanName = t.name.trim().toLowerCase();

                        let matchBggId = gameBggMap.get(cleanName);

                        if (!matchBggId) {
                            // A name several games share does not say which one this board is for.
                            const byName = await db.bggGames.where('name').equalsIgnoreCase(t.name.trim()).toArray();
                            const matches = byName.length
                                ? byName
                                : await db.bggGames.where('altNames').equals(t.name.trim()).toArray();
                            if (matches.length === 1) matchBggId = matches[0].id;
                        }

                        if (matchBggId) {
                            updates.push(table.update(t.id, { bggId: matchBggId }));
                            // [Critical Fix] 同時觸發歷史紀錄的回溯更新
                            // 確保當計分板被賦予 BGG ID 時，舊的歷史紀錄也能連結上
                            updates.push(bgStatsEntityService.updateHistoryByTemplateId(matchBggId, t.id));
                        }
                    }
                }
            };
            await processTemplates(templates, db.templates);
            await processTemplates(builtins, db.builtins);
            if (updates.length > 0) await Promise.all(updates);
        } catch (e) {
            console.warn("Failed to propagate BGG IDs", e);
        }
    },

    async clearBggDatabase() {
        await db.bggGames.clear();
    }
};
