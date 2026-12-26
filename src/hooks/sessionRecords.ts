import { countHumans, soloOpponentCount, opponentName, toHistoryPlayers } from '../utils/playerSeats';
import type { GameSession, GameTemplate, HistoryRecord, Player, ScoringRule } from '../types';
import { COLORS } from '../colors';
import { generateId } from '../utils/idGenerator';
import { isPlaceholderPlayerId } from '../utils/playContext';
import { calculateWinners, isDisposableTemplate } from '../utils/templateUtils';
import { isOfficialTemplateId, localOfficialVersion } from '../features/official-boards/officialBoards';

export interface NewSessionOptions {
    scoringRule: ScoringRule;
    opponentCount?: number;
    startTimeStr?: string;
    location?: string;
    locationId?: string;
    /** Expansions the play starts with. */
    enabledModeIds?: string[];
}

/** Today at "HH:MM", or now when the time is missing or malformed. */
export function parseStartTime(startTimeStr?: string): number {
    if (startTimeStr) {
        const [hours, minutes] = startTimeStr.split(':').map(Number);
        if (!isNaN(hours) && !isNaN(minutes)) {
            const date = new Date();
            date.setHours(hours);
            date.setMinutes(minutes);
            return date.getTime();
        }
    }
    return Date.now();
}

/** Default seats: the board's preferred colors first, then the rest; image boards start without ink. */
function createDefaultPlayers(template: GameTemplate, playerCount: number, defaultName: string): Player[] {
    const hasTexture = !!template.globalVisuals || !!template.hasImage;
    const preferred = template.supportedColors || [];
    const palette = [...preferred, ...COLORS.filter(c => !preferred.includes(c))];
    return Array.from({ length: playerCount }, (_, i) => ({
        id: `player_${i + 1}`,
        name: `${defaultName} ${i + 1}`,
        scores: {},
        totalScore: 0,
        color: hasTexture ? 'transparent' : palette[i % palette.length],
        isIdentityManuallySet: false,
        isColorManuallySet: false,
    }));
}

/** A new active game before player recommendations are applied. */
export function createNewSession(template: GameTemplate, playerCount: number, defaultName: string, options: NewSessionOptions): GameSession {
    return {
        id: generateId(),
        templateId: template.id,
        // Official boards may update later; resuming keeps the version this game started on.
        officialVersion: isOfficialTemplateId(template.id) ? localOfficialVersion(template) : undefined,
        name: template.name,
        bggId: template.bggId,
        startTime: parseStartTime(options.startTimeStr),
        lastUpdatedAt: Date.now(),
        players: createDefaultPlayers(template, playerCount + (playerCount === 1 ? soloOpponentCount(options.opponentCount) : 0), defaultName)
            .map((player, index) => index < playerCount ? player : {
                ...player, isVirtual: true, name: opponentName(index),
            }),
        status: 'active',
        scoringRule: options.scoringRule,
        cloudFolderId: undefined,
        photos: [],
        location: options.location || '',
        locationId: options.locationId,
        note: '',
        ...(options.enabledModeIds?.length
            ? { enabledModeIds: [...options.enabledModeIds], initialModeIds: [...options.enabledModeIds] } : {}),
    };
}

/**
 * Whether anything was played or entered: scores, player flags, named or linked players,
 * photos, a note or expansions changed from the ones the play started with. The location alone does not count.
 */
export function sessionHasPlayData(session: GameSession): boolean {
    const hasPlayerData = session.players.some(p =>
        Object.keys(p.scores).length > 0 ||
        (p.bonusScore || 0) !== 0 ||
        !!p.tieBreaker ||
        !!p.isForceLost ||
        !!p.isStarter ||
        !!p.linkedPlayerId ||
        // Virtual names are edited without creating a linked person.
        !!(p.isVirtual && p.isIdentityManuallySet) ||
        !!p.humanIdentity ||
        !isPlaceholderPlayerId(p.id)
    );
    const hasPhotos = !!session.photos && session.photos.length > 0;
    const hasNote = !!session.note && session.note.trim().length > 0;
    const initialModes = session.initialModeIds ?? [];
    const modes = session.enabledModeIds ?? [];
    const modesChanged = modes.length !== initialModes.length || modes.some(id => !initialModes.includes(id));
    return hasPlayerData || hasPhotos || hasNote || modesChanged;
}

/** The finished play saved to history, with winners and a scoreboard snapshot unless the board is disposable. */
export function createHistoryRecord(
    session: GameSession, template: GameTemplate, pinnedIds: string[], finalLocation: string | undefined, now: number,
): HistoryRecord {
    const effectiveLocation = finalLocation !== undefined ? finalLocation : session.location;
    const rule = session.scoringRule || 'HIGHEST_WINS';
    const snapshotTemplate = isDisposableTemplate(template, pinnedIds)
        ? undefined
        : JSON.parse(JSON.stringify({ ...template, lastPlayerCount: countHumans(session.players) }));
    return {
        id: session.id,
        templateId: template.id,
        gameName: session.name || template.name,
        bggId: session.bggId || template.bggId,
        startTime: session.startTime,
        endTime: now,
        updatedAt: now,
        players: toHistoryPlayers(session.players),
        winnerIds: calculateWinners(session.players, rule),
        snapshotTemplate,
        ...(session.enabledModeIds?.length ? { enabledModeIds: [...session.enabledModeIds] } : {}),
        location: effectiveLocation?.trim(),
        locationId: session.locationId,
        note: session.note || '',
        photos: session.photos || [],
        photoContentIds: session.photoContentIds,
        photoCloudIds: session.photoCloudIds,
        cloudFolderId: session.cloudFolderId,
        scoringRule: rule,
    };
}
