
import { useState } from 'react';
import { db } from '../../../../db';
import Dexie from 'dexie';
import { relationshipService } from '../../../../services/relationshipService';
import { useToast } from '../../../../hooks/useToast';
import { useInspectorTranslation } from '../shared/InspectorCommon';

export const useMaintenance = () => {
    const [isProcessing, setIsProcessing] = useState(false);
    const [progress, setProgress] = useState(0);
    const t = useInspectorTranslation();
    const { showToast } = useToast();

    const executeResetStats = async () => {
        if (isProcessing) return;
        setIsProcessing(true);
        try {
            await relationshipService.clearStatistics();
            showToast({ message: t('toast_reset_success'), type: 'success' });
        } catch (error) {
            console.error("Reset failed", error);
            showToast({ message: t('toast_reset_failed'), type: 'error' });
        } finally {
            setIsProcessing(false);
        }
    };

    const executeReprocessHistory = async () => {
        if (isProcessing) return;
        setIsProcessing(true);
        setProgress(0);
        try {
            const total = await db.history.count();
            await relationshipService.rebuildAllModelsFromHistory();
            setProgress(100);

            showToast({ message: t('toast_reprocess_success', { count: total }), type: 'success' });
        } catch (error) {
            console.error("Reprocess failed", error);
            showToast({ message: t('toast_reprocess_failed'), type: 'error' });
        } finally {
            setIsProcessing(false);
            setProgress(0);
        }
    };

    const executeFactoryReset = async () => {
        if (isProcessing) return;
        setIsProcessing(true);
        try {
            (db as any).close();
            await Dexie.delete('BoardGameScorePadDB');
            localStorage.clear();
            window.location.reload();
        } catch (error) {
            console.error("Factory Reset failed", error);
            window.location.reload();
        }
    };

    return {
        isProcessing,
        progress,
        executeResetStats,
        executeReprocessHistory,
        executeFactoryReset
    };
};
