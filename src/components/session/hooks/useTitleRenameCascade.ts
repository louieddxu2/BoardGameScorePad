import { useCallback, useRef } from 'react';
import type { GameTemplate } from '../../../types';
import { useOptionalConfirm } from '../../../hooks/useConfirm';
import { useSessionTranslation } from '../../../i18n/session';
import {
  applyTitleRenameCascade,
  backupRenamedBoards,
  findTitleRenameMatch,
  type TitleRenameMatch,
} from '../../../services/titleRenameCascade';

/** What a template save resolves to; a no-op update (read-only views) resolves to nothing. */
type TemplateSaveResult = { template?: GameTemplate } | void | undefined;

type Translate = ReturnType<typeof useSessionTranslation>['t'];

/** "Game record, 1 board with the same name and 5 history records", from the present parts. */
export const describeRenameParts = (t: Translate, match: TitleRenameMatch): string => {
  const parts: string[] = [];
  if (match.savedGameId) parts.push(t('session_rename_cascade_part_game'));
  if (match.boardCount > 0) {
    parts.push(t(match.boardCount === 1 ? 'session_rename_cascade_part_boards_one' : 'session_rename_cascade_part_boards',
      { count: match.boardCount }));
  }
  if (match.historyCount > 0) {
    parts.push(t(match.historyCount === 1 ? 'session_rename_cascade_part_history_one' : 'session_rename_cascade_part_history',
      { count: match.historyCount }));
  }
  // The game record always comes first, so a joined last part always starts with a count.
  if (parts.length <= 1) return parts[0] ?? '';
  if (parts.length === 2) return t('session_rename_cascade_join_two', { first: parts[0], last: parts[1] });
  return t('session_rename_cascade_join_list', { first: parts[0], middle: parts[1], last: parts[2] });
};

/**
 * After an active-session title rename is saved, offer to also rename what
 * still uses the old name (UX-012): the game-list entry, the user's other
 * boards and all history records. The dialog appears only when something
 * would change, and its numbers are what "Yes" changes. Renames are handled
 * one after another, so a quick second rename sees the first one's result
 * and never replaces its open dialog (UX-009).
 */
export const useTitleRenameCascade = (enabled = true) => {
  const confirm = useOptionalConfirm();
  const { t } = useSessionTranslation();
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  return useCallback((previous: GameTemplate, newName: string, pendingSave: unknown) => {
    if (!enabled || !confirm || !newName || newName === previous.name) return;
    const run = async () => {
      try {
        const saved = ((await pendingSave) as TemplateSaveResult)?.template;
        if (!saved) return;
        const request = {
          oldName: previous.name,
          newName,
          boardIds: [...new Set([previous.id, saved.id])],
          bggId: saved.bggId || previous.bggId,
        };
        const match = await findTitleRenameMatch(request);
        if (!match.savedGameId && match.boardCount === 0 && match.historyCount === 0) return;
        const accepted = await confirm({
          title: t('session_rename_cascade_title', { newName }),
          message: t('session_rename_cascade_msg', { items: describeRenameParts(t, match) }),
          confirmText: t('session_rename_cascade_confirm'),
          cancelText: t('session_rename_cascade_cancel'),
        });
        if (!accepted) return;
        const result = await applyTitleRenameCascade(request, match.savedGameId);
        backupRenamedBoards(result.renamedBoards);
      } catch (error) {
        console.warn('[TitleRename] Game list/board/history follow-up failed', error);
      }
    };
    queueRef.current = queueRef.current.then(run);
  }, [confirm, enabled, t]);
};
