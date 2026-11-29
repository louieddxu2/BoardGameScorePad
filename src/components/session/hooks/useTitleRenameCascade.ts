import { useCallback } from 'react';
import type { GameTemplate } from '../../../types';
import { useOptionalConfirm } from '../../../hooks/useConfirm';
import { useSessionTranslation } from '../../../i18n/session';
import {
  applyTitleRenameCascade,
  findTitleRenameMatch,
  linkSavedGameToTemplate,
} from '../../../services/titleRenameCascade';

/** What a template save resolves to; a no-op update (read-only views) resolves to nothing. */
type TemplateSaveResult = { template?: GameTemplate } | void | undefined;

/**
 * After an active-session title rename is saved, offer to rename this board's
 * game-list entry and history records too (UX-007). Runs only after the save,
 * so the dialog never appears while the title is still being typed; dismissing
 * it keeps the board-only rename and links the entry to the board.
 */
export const useTitleRenameCascade = (enabled = true) => {
  const confirm = useOptionalConfirm();
  const { t } = useSessionTranslation();

  return useCallback((previous: GameTemplate, newName: string, pendingSave: unknown) => {
    if (!enabled || !confirm || !newName || newName === previous.name) return;
    void (async () => {
      try {
        const saved = ((await pendingSave) as TemplateSaveResult)?.template;
        if (!saved) return;
        const request = {
          oldName: previous.name,
          newName,
          templateIds: [previous.id, saved.id],
          bggId: saved.bggId || previous.bggId,
        };
        const match = await findTitleRenameMatch(request);
        if (match.kind === 'none') return;
        if (match.kind === 'linkOnly') {
          await linkSavedGameToTemplate(match.savedGame.id, saved.id);
          return;
        }
        const params = { oldName: previous.name, newName, count: match.historyCount };
        const messageKey = !match.savedGame
          ? 'session_rename_cascade_msg_history'
          : match.historyCount > 0 ? 'session_rename_cascade_msg_game_history' : 'session_rename_cascade_msg_game';
        const accepted = await confirm({
          title: t('session_rename_cascade_title'),
          message: t(messageKey, params),
          confirmText: t('session_rename_cascade_confirm'),
          cancelText: t('session_rename_cascade_cancel'),
        });
        if (accepted) {
          await applyTitleRenameCascade(request, match.savedGame?.id ?? null, saved.id);
        } else if (match.savedGame) {
          await linkSavedGameToTemplate(match.savedGame.id, saved.id);
        }
      } catch (error) {
        console.warn('[TitleRename] Game list/history follow-up failed', error);
      }
    })();
  }, [confirm, enabled, t]);
};
