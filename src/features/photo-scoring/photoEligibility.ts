import type { GameSession, GameTemplate, ScoreColumn } from '../../types';
import type { SessionCapabilities } from '../multiplayer/sessionCapabilities';

export function canReadPhoto(column: ScoreColumn) {
    return !column.isAuto && column.inputType !== 'auto' && column.displayMode !== 'hidden';
}

/** Cheap menu eligibility check using the already resolved template. The panel
 * builds the complete observation plan only after the user opens it. */
export function canOfferPhoto(session: GameSession, active: GameTemplate, capabilities: SessionCapabilities) {
    return capabilities.canUseMediaTools && session.status === 'active' && active.columns.some(column =>
        canReadPhoto(column) && session.players.some(player => capabilities.canEditScore(player.id, column)));
}
