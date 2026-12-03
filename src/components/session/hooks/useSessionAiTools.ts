import { useCallback, useEffect, useState } from 'react';
import { useAiGenerator } from '../../../features/ai-generator/hooks/useAiGenerator';
import { useAiSimpleGenerator } from '../../../features/ai-generator/hooks/useAiSimpleGenerator';

const isBusy = (status: string) => status === 'compressing' || status === 'generating';

/**
 * The toolbox's online search and AI generators for one session view: which dialog is open,
 * whether a generator is working and how many seconds it has run.
 */
export function useSessionAiTools() {
  const [isOnlineSearchOpen, setIsOnlineSearchOpen] = useState(false);
  const [isAiPromptOpen, setIsAiPromptOpen] = useState(false);
  const [isAdvancedAiOpen, setIsAdvancedAiOpen] = useState(false);
  const [advancedInitialFiles, setAdvancedInitialFiles] = useState<File[]>([]);

  // Kept here so a generation keeps running while its dialog is closed.
  const aiGenerator = useAiGenerator();
  const aiSimpleGenerator = useAiSimpleGenerator();
  const [elapsedTime, setElapsedTime] = useState<number>(0);

  const isAiWorking = isBusy(aiGenerator.status) || isBusy(aiSimpleGenerator.simpleStatus);

  // Restarts on every status change, so compressing and generating are timed separately.
  useEffect(() => {
    if (!isAiWorking) {
      setElapsedTime(0);
      return undefined;
    }
    const startTime = Date.now();
    const interval = setInterval(() => {
      setElapsedTime(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [aiGenerator.status, aiSimpleGenerator.simpleStatus]);

  /** Reopens whichever generator is running; the simple prompt when neither is. */
  const handleOpenActiveAiPrompt = useCallback(() => {
    if (aiSimpleGenerator.simpleStatus === 'idle' && aiGenerator.status !== 'idle') {
      setIsAdvancedAiOpen(true);
    } else {
      setIsAiPromptOpen(true);
    }
  }, [aiSimpleGenerator.simpleStatus, aiGenerator.status]);

  const aiStatus: string = aiSimpleGenerator.simpleStatus !== 'idle'
    ? aiSimpleGenerator.simpleStatus
    : aiGenerator.status;

  return {
    isOnlineSearchOpen, setIsOnlineSearchOpen,
    isAiPromptOpen, setIsAiPromptOpen,
    isAdvancedAiOpen, setIsAdvancedAiOpen,
    advancedInitialFiles, setAdvancedInitialFiles,
    aiGenerator, aiSimpleGenerator,
    elapsedTime, isAiWorking, aiStatus,
    handleOpenActiveAiPrompt,
  };
}
