
import { getHumans } from '../utils/playerSeats';
import { db } from '../db';
import { getHistoryRecords } from './historySnapshots';
import { HistoryRecord, AnalyticsLog } from '../types';
import {
    weightAdjustmentEngine, PLAYER_WEIGHTS_ID, COUNT_WEIGHTS_ID, LOCATION_WEIGHTS_ID,
    SCORING_RULE_WEIGHTS_ID, COLOR_WEIGHTS_ID,
} from '../features/recommendation/WeightAdjustmentEngine';
import {
    DEFAULT_PLAYER_WEIGHTS, DEFAULT_COUNT_WEIGHTS, DEFAULT_LOCATION_WEIGHTS,
    DEFAULT_SCORING_RULE_WEIGHTS, DEFAULT_COLOR_WEIGHTS,
} from '../features/recommendation/types';

import { ResolvedEntity } from './relationship/types';
import { trainingContextResolver } from './relationship/TrainingContextResolver';
import { relationTrainer } from './relationship/RelationTrainer';
import { HistoryBatchProcessor } from './relationship/HistoryBatchProcessor';
import { createLifecycleBucketItems, gameTemporalContextResolver, sortHistoryRecordsStable } from './relationship/GameTemporalContextResolver';
import { predictionStrengthEvaluator } from './relationship/PredictionStrengthEvaluator';

class RelationshipService {

    public async clearStatistics(): Promise<void> {
        await db.transaction(
            'rw', [
                db.savedPlayers, db.savedLocations, db.savedGames, db.savedWeekdays,
                db.savedTimeSlots, db.savedPlayerCounts, db.savedGameModes,
                db.savedGameLifecycleContexts, db.analyticsLogs, db.savedCurrentSession,
            ],
            async () => {
                await Promise.all([
                    db.analyticsLogs.clear(),
                    db.savedPlayers.clear(),
                    db.savedLocations.clear(),
                    db.savedGames.clear(),
                    db.savedWeekdays.clear(),
                    db.savedTimeSlots.clear(),
                    db.savedPlayerCounts.clear(),
                    db.savedGameModes.clear(),
                    db.savedGameLifecycleContexts.clear(),
                    // Replay skips short-term memory. Its pre-correction rule must not vote
                    // against the rebuilt history. Leave all other session signals intact.
                    db.savedCurrentSession.update('current_session', {
                        'meta.relations.gameModes': undefined,
                        'meta.confidence.gameModes': undefined,
                        'meta.rankWeights.gameModes': undefined,
                    }),
                ]);
                await db.savedGameLifecycleContexts.bulkAdd(createLifecycleBucketItems());
            }
        );
    }

    public async rebuildAllModelsFromHistory(): Promise<void> {
        const records = sortHistoryRecordsStable(await getHistoryRecords());
        await this.clearStatistics();
        await Promise.all([
            weightAdjustmentEngine.resetWeightsExcept(PLAYER_WEIGHTS_ID, DEFAULT_PLAYER_WEIGHTS, ['sessionContext']),
            weightAdjustmentEngine.resetWeightsExcept(COUNT_WEIGHTS_ID, DEFAULT_COUNT_WEIGHTS, ['sessionContext']),
            weightAdjustmentEngine.resetWeightsExcept(LOCATION_WEIGHTS_ID, DEFAULT_LOCATION_WEIGHTS, ['sessionContext']),
            weightAdjustmentEngine.resetWeightsExcept(SCORING_RULE_WEIGHTS_ID, DEFAULT_SCORING_RULE_WEIGHTS, ['sessionContext']),
            weightAdjustmentEngine.saveWeights(COLOR_WEIGHTS_ID, DEFAULT_COLOR_WEIGHTS)
        ]);

        const processor = new HistoryBatchProcessor();
        const chunkSize = 200;
        for (let index = 0; index < records.length; index += chunkSize) {
            await processor.run(records.slice(index, index + chunkSize));
        }
    }

    public async processGameEnd(record: HistoryRecord): Promise<void> {
        console.log(`[RelationshipService] Checking record: ${record.gameName} (${record.id})`);

        try {
            // 1. Check Log Status
            const log = await db.analyticsLogs.get(record.id);
            let mode: 'full' | 'location_only' | 'skip' = 'full';

            if (log) {
                if (log.status === 'processed') {
                    mode = 'skip';
                } else if (log.status === 'missing_location') {
                    if (record.location) {
                        mode = 'location_only';
                    } else {
                        mode = 'skip'; 
                    }
                }
            } else {
                mode = 'full';
            }

            if (mode === 'skip') {
                return;
            }

            console.log(`[RelationshipService] Processing mode: ${mode}`);

            // Transaction Scope
            await (db as any).transaction('rw', db.history, db.savedPlayers, db.savedGames, db.savedLocations, db.savedWeekdays, db.savedTimeSlots, db.savedPlayerCounts, db.savedGameModes, db.savedCurrentSession, db.savedGameLifecycleContexts, db.analyticsLogs, db.bggGames, db.weights, async () => {
                
                // --- 2. 解析實體 ---
                const resolvedEntities = await trainingContextResolver.resolve(record, mode as 'full' | 'location_only');
                if (mode === 'full') {
                    const resolvedGame = resolvedEntities.find(entity => entity.type === 'game')?.item;
                    const temporal = gameTemporalContextResolver.resolveFromSavedGameStats(resolvedGame, record.startTime);
                    resolvedEntities.push(...await gameTemporalContextResolver.resolveBucketEntities(temporal));
                }
                const newContextEntities = resolvedEntities.filter(e => e.isNewContext);

                // --- 3. 執行統計更新 ---
                
                // Load Current Global Weights (All types)
                const globalPlayerWeights = await weightAdjustmentEngine.getWeights(PLAYER_WEIGHTS_ID, DEFAULT_PLAYER_WEIGHTS);
                const globalCountWeights = await weightAdjustmentEngine.getWeights(COUNT_WEIGHTS_ID, DEFAULT_COUNT_WEIGHTS);
                const globalLocationWeights = await weightAdjustmentEngine.getWeights(LOCATION_WEIGHTS_ID, DEFAULT_LOCATION_WEIGHTS);
                const globalScoringRuleWeights = await weightAdjustmentEngine.getWeights(SCORING_RULE_WEIGHTS_ID, DEFAULT_SCORING_RULE_WEIGHTS);
                const globalColorWeights = await weightAdjustmentEngine.getWeights(COLOR_WEIGHTS_ID, DEFAULT_COLOR_WEIGHTS);
                
                let playerWeightsDirty = false;
                let countWeightsDirty = false;
                let locationWeightsDirty = false;
                let scoringRuleWeightsDirty = false;
                let colorWeightsDirty = false;

                const predictionStrength = mode === 'full' ? predictionStrengthEvaluator.evaluate(
                    record,
                    resolvedEntities,
                    await db.savedPlayers.toArray(),
                    await db.savedLocations.toArray(),
                    {
                        player: globalPlayerWeights,
                        count: globalCountWeights,
                        location: globalLocationWeights,
                        scoringRule: globalScoringRuleWeights,
                        color: globalColorWeights
                    }
                ) : log?.predictionStrength;

                if (resolvedEntities.length > 0) {
                    for (const source of resolvedEntities) {
                        let hasChanges = false;

                        // 3.1 基礎計數更新 (只針對 New Context)
                        if (source.isNewContext) {
                            source.item.usageCount = (source.item.usageCount || 0) + 1;
                            source.item.lastUsed = Math.max(source.item.lastUsed, record.endTime);
                            hasChanges = true;
                        }

                        // 3.2 關聯更新
                        let targetCandidates: ResolvedEntity[] = [];
                        if (source.isNewContext) {
                            targetCandidates = resolvedEntities.filter(t => t.item.id !== source.item.id);
                        } else {
                            targetCandidates = newContextEntities;
                        }

                        if (targetCandidates.length > 0) {
                            // [Refactor] 委派給 RelationTrainer
                            const result = await relationTrainer.trainRelations(
                                source, 
                                targetCandidates, 
                                globalPlayerWeights, 
                                globalCountWeights,
                                globalLocationWeights,
                                undefined,
                                globalScoringRuleWeights
                            );
                            
                            if (result.playerWeightsChanged) playerWeightsDirty = true;
                            if (result.countWeightsChanged) countWeightsDirty = true;
                            if (result.locationWeightsChanged) locationWeightsDirty = true;
                            if (result.scoringRuleWeightsChanged) scoringRuleWeightsDirty = true;
                            
                            hasChanges = true;
                        }
                        
                        // 3.3 顏色統計 
                        if (source.isNewContext && (source.type === 'game' || source.type === 'player')) {
                            // [Refactor] 委派給 RelationTrainer
                            const colorResult = await relationTrainer.trainColors(
                                source, 
                                getHumans(record.players),
                                globalColorWeights
                            );
                            if (colorResult.itemChanged) hasChanges = true;
                            if (colorResult.weightChanged) colorWeightsDirty = true;
                        }

                        if (hasChanges) {
                            await source.table.put(source.item);
                        }
                    }
                }

                // Save Global Weights if changed
                if (playerWeightsDirty) {
                    await weightAdjustmentEngine.saveWeights(PLAYER_WEIGHTS_ID, globalPlayerWeights);
                }
                if (countWeightsDirty) {
                    await weightAdjustmentEngine.saveWeights(COUNT_WEIGHTS_ID, globalCountWeights);
                }
                if (locationWeightsDirty) {
                    await weightAdjustmentEngine.saveWeights(LOCATION_WEIGHTS_ID, globalLocationWeights);
                }
                if (scoringRuleWeightsDirty) {
                    await weightAdjustmentEngine.saveWeights(SCORING_RULE_WEIGHTS_ID, globalScoringRuleWeights);
                }
                if (colorWeightsDirty) {
                    await weightAdjustmentEngine.saveWeights(COLOR_WEIGHTS_ID, globalColorWeights);
                }

                // --- 4. Update Log ---
                const newStatus: AnalyticsLog['status'] = record.location ? 'processed' : 'missing_location';
                await db.analyticsLogs.put({
                    historyId: record.id,
                    status: newStatus,
                    lastProcessedAt: Date.now(),
                    referenceStartTime: record.startTime,
                    predictionStrength
                });

            });
            console.log("[RelationshipService] Update complete.");

        } catch (error) {
            console.error("[RelationshipService] Failed:", error);
        }
    }
}

export const relationshipService = new RelationshipService();
