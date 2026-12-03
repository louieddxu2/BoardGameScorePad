import { db } from '../../db';
import { getLocalHistoryVersions } from '../historySnapshots';

/**
 * Local ID -> version maps for deciding which cloud backups a restore downloads.
 * Reads only the fields it compares, so damaged local plays cannot block the restore.
 */
export async function getLocalRestoreVersions() {
    const templates = new Map<string, number>();
    const sessions = new Map<string, number>();
    await db.templates.each(template => templates.set(template.id, template.updatedAt || 0));
    await db.sessions.each(session => sessions.set(session.id, session.lastUpdatedAt || session.startTime || 0));
    return { templates, history: await getLocalHistoryVersions(), sessions };
}
