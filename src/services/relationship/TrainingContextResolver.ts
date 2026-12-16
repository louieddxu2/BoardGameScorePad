
import { countHumans, getHumans } from '../../utils/playerSeats';
import { db } from '../../db';
import { HistoryRecord, SavedListItem } from '../../types';
import { Table } from 'dexie';
import { entityService } from '../entityService';
import { getRecordBggId, getRecordScoringRule } from '../../utils/historyUtils';
import { ResolvedEntity, EntityType } from './types';
import { getSavedPlayerId, getTimeSlot, isUnfilledPlayer } from '../../utils/playContext';

export class TrainingContextResolver {

    /**
     * 解析歷史紀錄，回傳所有相關的實體
     */
    public async resolve(record: HistoryRecord, mode: 'full' | 'location_only'): Promise<ResolvedEntity[]> {
        const resolvedEntitiesMap = new Map<string, ResolvedEntity>();
        const isFull = mode === 'full';

        // Helper: 使用 EntityService 解析並快取結果
        const resolveAndCache = async (
            table: Table<SavedListItem>,
            name: string,
            type: EntityType,
            forceNewContext: boolean,
            preferredId?: string,
            externalIds?: { bggId?: string, bgStatsId?: string }
        ) => {
            if (!name) return;

            // 固定 ID 的實體 (時間、人數、模式、SessionContext) 不走複雜解析
            if (['weekday', 'timeslot', 'playerCount', 'gameMode', 'sessionContext'].includes(type)) {
                let item = await table.get(preferredId!);
                if (!item) {
                    item = {
                        id: preferredId!,
                        name: name,
                        lastUsed: 0,
                        usageCount: 0,
                        meta: { relations: {} }
                    };
                    await table.add(item);
                }
                if (!resolvedEntitiesMap.has(item.id)) {
                    resolvedEntitiesMap.set(item.id, { item, table, type, isNewContext: forceNewContext });
                }
                return;
            }

            // 一般實體使用 EntityService
            const item = await entityService.resolveOrCreate(table, name, type as any, preferredId, externalIds);

            if (item && !resolvedEntitiesMap.has(item.id)) {
                resolvedEntitiesMap.set(item.id, { item, table, type, isNewContext: forceNewContext });
            }
        };

        // A. Location
        if (record.location) {
            await resolveAndCache(
                db.savedLocations,
                record.location,
                'location',
                true, // Location is always a context provider
                record.locationId,
                { bgStatsId: undefined }
            );
        }

        // B. Game
        const bggId = getRecordBggId(record);

        await resolveAndCache(
            db.savedGames,
            record.gameName,
            'game',
            isFull,
            undefined,
            { bggId }
        );

        // C. Players
        for (const p of getHumans(record.players)) {
            if (isUnfilledPlayer(p)) continue;
            await resolveAndCache(db.savedPlayers, p.name, 'player', isFull, getSavedPlayerId(p));
        }

        // D. Time & Count & Game Mode
        const date = new Date(record.endTime);
        const dayIndex = date.getDay();
        const timeSlot = getTimeSlot(record.endTime);
        const playerCount = countHumans(record.players);
        const scoringRule = getRecordScoringRule(record);

        await resolveAndCache(db.savedWeekdays, dayIndex.toString(), 'weekday', isFull, `weekday_${dayIndex}`);
        await resolveAndCache(db.savedTimeSlots, timeSlot.name, 'timeslot', isFull, timeSlot.id);
        if (playerCount > 0) {
            await resolveAndCache(db.savedPlayerCounts, playerCount.toString(), 'playerCount', isFull, `count_${playerCount}`);
        }
        await resolveAndCache(db.savedGameModes, scoringRule, 'gameMode', isFull, scoringRule);

        // E. Current Session Context
        await resolveAndCache(db.savedCurrentSession, 'Current Session', 'sessionContext', true, 'current_session');

        return Array.from(resolvedEntitiesMap.values());
    }
}

export const trainingContextResolver = new TrainingContextResolver();
