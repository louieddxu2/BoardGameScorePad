import { GameSession, GameTemplate, HistoryRecord } from '../../types';
import { toHistoryPlayers } from '../../utils/playerSeats';
import { calculateWinners, isDisposableTemplate } from '../../utils/templateUtils';

const cloneJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export const createHistoryRecordFromFinalSnapshot = (options: {
  template: GameTemplate;
  session: GameSession;
  completedAt: number;
  location?: string;
}): HistoryRecord => {
  const rule = options.session.scoringRule || 'HIGHEST_WINS';
  const trimmedLocation = options.location !== undefined
    ? options.location.trim()
    : options.session.location?.trim();

  return {
    id: options.session.id,
    templateId: options.template.id,
    gameName: options.session.name || options.template.name,
    bggId: options.session.bggId || options.template.bggId,
    startTime: options.session.startTime,
    endTime: options.completedAt,
    updatedAt: options.completedAt,
    players: cloneJson(toHistoryPlayers(options.session.players)),
    winnerIds: calculateWinners(options.session.players, rule),
    snapshotTemplate: isDisposableTemplate(options.template) ? undefined : cloneJson(options.template),
    ...(options.session.enabledModeIds?.length ? { enabledModeIds: [...options.session.enabledModeIds] } : {}),
    location: trimmedLocation,
    locationId: options.session.locationId,
    note: options.session.note || '',
    photos: cloneJson(options.session.photos || []),
    photoContentIds: cloneJson(options.session.photoContentIds || {}),
    photoCloudIds: cloneJson(options.session.photoCloudIds || {}),
    cloudFolderId: options.session.cloudFolderId,
    scoringRule: rule,
  };
};
