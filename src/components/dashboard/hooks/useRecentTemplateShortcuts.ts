import { useCallback } from 'react';
import type { GameTemplate } from '../../../types';
import type { RecentGameTemplateIdentity } from '../../../utils/recentTemplateResolution';
import { generateId } from '../../../utils/idGenerator';
import type { RecentTemplateShortcut } from './useDashboardData';

interface RecentTemplateShortcutOptions {
  onGetFullTemplate: (id: string, identity?: RecentGameTemplateIdentity) => Promise<GameTemplate | null>;
  onTemplateSelect: (template: GameTemplate, options?: { persistIfMissing?: boolean }) => void;
  onTemplateSave: (template: GameTemplate, options?: { skipCloud?: boolean }) => void | Promise<void>;
  onTogglePin: (id: string) => void | Promise<void>;
}

const findStoredTemplate = (shortcut: RecentTemplateShortcut, onGetFullTemplate: RecentTemplateShortcutOptions['onGetFullTemplate']) =>
  onGetFullTemplate(shortcut.template.id, {
    gameName: shortcut.template.name,
    bggId: shortcut.template.bggId,
    ambiguousName: shortcut.ambiguousName,
    nameMatchPending: shortcut.nameMatchPending
  });

/** A recent game whose board no longer exists locally becomes a new board built from its snapshot. */
const createFromShortcut = (shortcut: RecentTemplateShortcut): GameTemplate => ({
  ...shortcut.template,
  id: generateId(),
  createdAt: Date.now(),
  updatedAt: Date.now()
});

/** Starting or pinning a game from the dashboard's recent-games list. */
export function useRecentTemplateShortcuts({ onGetFullTemplate, onTemplateSelect, onTemplateSave, onTogglePin }: RecentTemplateShortcutOptions) {
  const handleRecentTemplateSelect = useCallback(async (shortcut: RecentTemplateShortcut) => {
    if (!shortcut.needsResolution) {
      onTemplateSelect(shortcut.template);
      return;
    }

    let storedTemplate: GameTemplate | null = null;
    try {
      storedTemplate = await findStoredTemplate(shortcut, onGetFullTemplate);
    } catch (error) {
      console.error('Failed to resolve recent game template:', error);
    }
    onTemplateSelect(storedTemplate ?? createFromShortcut(shortcut), {
      persistIfMissing: !storedTemplate
    });
  }, [onGetFullTemplate, onTemplateSelect]);

  const handleRecentTemplatePin = useCallback(async (shortcut: RecentTemplateShortcut) => {
    try {
      if (!shortcut.needsResolution) {
        await onTogglePin(shortcut.template.id);
        return;
      }

      const storedTemplate = await findStoredTemplate(shortcut, onGetFullTemplate);
      const templateToPin = storedTemplate ?? createFromShortcut(shortcut);
      if (!storedTemplate) {
        await onTemplateSave(templateToPin, { skipCloud: true });
      }
      await onTogglePin(templateToPin.id);
    } catch (error) {
      console.error('Failed to pin recent game:', error);
    }
  }, [onGetFullTemplate, onTemplateSave, onTogglePin]);

  return { handleRecentTemplateSelect, handleRecentTemplatePin };
}
