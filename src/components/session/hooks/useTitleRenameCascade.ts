import { useCallback, useRef } from 'react';
import type { GameTemplate } from '../../../types';
import { useOptionalConfirm } from '../../../hooks/useConfirm';
import { useSessionTranslation } from '../../../i18n/session';
import { isDisposableTemplate } from '../../../utils/templateUtils';
import {
  applyTitleRenameCascade,
  findTitleRenameMatch,
  resolveBoardTemplateIds,
  settleBoardLinks,
} from '../../../services/titleRenameCascade';

/** What a template save resolves to; a no-op update (read-only views) resolves to nothing. */
type TemplateSaveResult = { template?: GameTemplate } | void | undefined;

/**
 * After an active-session title rename is saved, offer to rename this board's
 * game-list entry and its history records that still use the old name
 * (UX-007, UX-009). The dialog appears only when there is something to rename
 * and its numbers are what "rename all" changes. Only an entry renamed to the
 * board's new name stays linked to the board (UX-011): declining, dismissing,
 * or having nothing to rename unlinks an entry that keeps another name, so it
 * becomes a separate game. Renames are handled one after another, so a quick second
 * rename sees the first one's result and never replaces its open dialog.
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
          templateIds: await resolveBoardTemplateIds(previous, saved),
          bggId: saved.bggId || previous.bggId,
        };
        const { savedGame, renameSavedGame, historyCount } = await findTitleRenameMatch(request);
        // A simple board (no columns) is cleaned up after the game, so entries
        // never link to it. Pinned IDs are not available here; an unpinned
        // check only means a pinned simple board is not linked either.
        const linkTemplateId = isDisposableTemplate(saved) ? undefined : saved.id;
        const keepBoardNameLinksOnly = () => settleBoardLinks(request.templateIds, newName, linkTemplateId, savedGame);
        if (!renameSavedGame && historyCount === 0) {
          await keepBoardNameLinksOnly();
          return;
        }
        const params = { newName, count: historyCount };
        const one = historyCount === 1 ? '_one' : '';
        const messageKey = !renameSavedGame
          ? `session_rename_cascade_msg_history${one}` as const
          : historyCount > 0 ? `session_rename_cascade_msg_game_history${one}` as const : 'session_rename_cascade_msg_game';
        const accepted = await confirm({
          title: t('session_rename_cascade_title', params),
          message: t(messageKey, params),
          confirmText: t('session_rename_cascade_confirm'),
          cancelText: t('session_rename_cascade_cancel'),
        });
        if (accepted) {
          await applyTitleRenameCascade(request, savedGame?.id ?? null, linkTemplateId);
        } else {
          await keepBoardNameLinksOnly();
        }
      } catch (error) {
        console.warn('[TitleRename] Game list/history follow-up failed', error);
      }
    };
    queueRef.current = queueRef.current.then(run);
  }, [confirm, enabled, t]);
};
