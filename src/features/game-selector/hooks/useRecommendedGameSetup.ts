
import { toHumanCount } from '../../../utils/playerSeats';
import { useState, useEffect, useRef } from 'react';
import { GameOption } from '../types';
import { recommendationService } from '../../recommendation/RecommendationService';
import { useRecommendedScoringRule } from './useRecommendedScoringRule';

// 定義鎖定狀態介面
interface FieldLocks {
    game: boolean; // 其實不太需要，因為遊戲總是當下的選擇
    location: boolean;
    count: boolean;
}

export const useRecommendedGameSetup = (activeGame: GameOption | null, selected = false) => {
  // --- Core State ---
  const [playerCount, setPlayerCountState] = useState(4);
  const [location, setLocationState] = useState('');
  const [locationId, setLocationId] = useState<string | undefined>(undefined);
  const gameKey = activeGame?.uid === '__CREATE_NEW__' ? 'new:' + activeGame.displayName : activeGame?.uid;
  const { scoringRule, setScoringRule, recommendScoringRule } = useRecommendedScoringRule({
      gameKey,
      savedGameId: activeGame?.savedGameId,
      gameName: activeGame?.displayName,
      bggId: activeGame?.bggId,
      defaultScoringRule: activeGame?.defaultScoringRule,
  });
  const [startTimeStr, setStartTimeStr] = useState('');

  // --- Lock State (User Intent Tracking) ---
  const [locks, setLocks] = useState<FieldLocks>({
      game: false,     
      location: false,
      count: false
  });

  // Refs for logic control
  const previousGame = useRef<{ key?: string; selected: boolean } | null>(null);
  const setupRequest = useRef(0);

  // 1. Initialize Time (Once)
  useEffect(() => {
      const now = new Date();
      const hours = String(now.getHours()).padStart(2, '0');
      const minutes = String(now.getMinutes()).padStart(2, '0');
      setStartTimeStr(`${hours}:${minutes}`);
  }, []);

  // =================================================================
  // 單元推薦邏輯 (Unit Recommendation Helpers)
  // =================================================================

  const recommendLocation = async (gameName?: string, bggId?: string, currentCount?: number): Promise<string | null> => {
      try {
          const suggestions = await recommendationService.getSuggestedLocations({
              gameName, bggId,
              playerCount: currentCount === undefined ? undefined : toHumanCount(currentCount),
              timestamp: Date.now()
          });
          return suggestions.length > 0 ? suggestions[0] : null;
      } catch (e) { console.warn("Loc Rec failed", e); return null; }
  };

  const recommendCount = async (gameName?: string, bggId?: string, currentLocationName?: string): Promise<number | null> => {
      try {
          const suggestions = await recommendationService.getSuggestedPlayerCounts({
              gameName, bggId,
              locationName: currentLocationName,
              timestamp: Date.now()
          });
          return suggestions.length > 0 ? suggestions[0] : null;
      } catch (e) { console.warn("Count Rec failed", e); return null; }
  };

  const recommendGame = async (locationName?: string, currentCount?: number): Promise<string | null> => {
      try {
          // [Future Implementation]
          // const suggestions = await recommendationService.getSuggestedGames({
          //    locationName, playerCount: currentCount, timestamp: Date.now()
          // });
          // return suggestions.length > 0 ? suggestions[0] : null;
          return null; 
      } catch (e) { console.warn("Game Rec failed", e); return null; }
  };

  // =================================================================
  // 完整流程定義 (Explicit Flows)
  // =================================================================

  /**
   * Flow 1: 冷處理 (Cold Start)
   * 順序: 環境 -> 地點 -> 遊戲 -> 人數 -> 勝負規則
   */
  const flowColdStart = async (game: GameOption, request: number) => {
      // 1. 推測地點 (Based on Time/Context)
      let nextLoc = await recommendLocation(undefined, undefined, undefined);
      if (request !== setupRequest.current) return;
      
      if (nextLoc) {
          setLocationState(nextLoc);
          setLocationId(undefined);
      } else {
          nextLoc = location; // Keep existing if no suggestion
      }

      // 2. 推測遊戲 (Based on Location + Time) - [Future]
      // const nextGameId = await recommendGame(nextLoc, undefined);
      // if (nextGameId) { onSwitchGame(nextGameId); } 
      // 目前因為 activeGame 是由上層傳入，這裡無法直接切換遊戲，僅保留邏輯位置。
      // 3. 推測人數 (Based on Game + Location)
      const nextCount = await recommendCount(game.displayName, game.bggId, nextLoc);
      if (request !== setupRequest.current) return;
      if (nextCount) setPlayerCountState(nextCount);
      await recommendScoringRule(nextCount ?? playerCount, nextLoc);
  };

  /**
   * Flow 2: 鎖定遊戲 (Lock Game)
   * 觸發: 使用者手動切換遊戲
   * 順序: 遊戲 -> 地點 -> 人數 -> 勝負規則
   */
  const flowGameLocked = async (game: GameOption, request: number) => {
      let nextLoc = location;

      // 1. 推測地點 (若未鎖定)
      if (!locks.location) {
          const suggestedLoc = await recommendLocation(game.displayName, game.bggId, undefined);
          if (request !== setupRequest.current) return;
          if (suggestedLoc) {
              nextLoc = suggestedLoc;
              setLocationState(nextLoc);
              setLocationId(undefined);
          }
      }

      // 2. 推測人數 (若未鎖定)
      let countForRule = playerCount;
      if (!locks.count) {
          const suggestedCount = await recommendCount(game.displayName, game.bggId, nextLoc);
          if (request !== setupRequest.current) return;
          if (suggestedCount) {
              setPlayerCountState(suggestedCount);
              countForRule = suggestedCount;
          }
      }
      await recommendScoringRule(countForRule, nextLoc);
  };

  /**
   * Flow 3: 鎖定地點 (Lock Location)
   * 觸發: 使用者手動輸入/選擇地點
   * 順序: 地點 -> 遊戲 -> 人數 -> 勝負規則
   */
  const flowLocationLocked = async (newLocation: string, newLocationId?: string) => {
      const request = ++setupRequest.current;
      // 0. Update State & Lock
      setLocationState(newLocation);
      setLocationId(newLocationId);
      
      // Update Locks locally for this flow context
      const currentLocks = { ...locks, location: true }; 
      setLocks(currentLocks); // Persist lock

      // 1. 推測遊戲 (若未鎖定 - 雖然目前 UI 很難鎖定遊戲以外的狀態) - [Future]
      // const nextGameId = await recommendGame(newLocation, undefined);
      // if (nextGameId && !currentLocks.game) { ... }
      const currentGame = activeGame;

      // 2. 推測人數 (若未鎖定)
      let countForRule = playerCount;
      if (!currentLocks.count && currentGame) {
          const suggestedCount = await recommendCount(currentGame.displayName, currentGame.bggId, newLocation);
          if (request !== setupRequest.current) return;
          if (suggestedCount) {
              setPlayerCountState(suggestedCount);
              countForRule = suggestedCount;
          }
      }
      await recommendScoringRule(countForRule, newLocation);
  };

  /**
   * Flow 4: 鎖定人數 (Lock Count)
   * 觸發: 使用者手動調整人數
   * 順序: 人數 -> 遊戲 -> 地點 -> 勝負規則
   */
  const flowCountLocked = async (newCount: number) => {
      const request = ++setupRequest.current;
      // 0. Update State & Lock
      setPlayerCountState(newCount);
      
      // Update Locks locally
      const currentLocks = { ...locks, count: true };
      setLocks(currentLocks); // Persist lock

      // 1. 推測遊戲 (若未鎖定) - [Future]
      // const nextGameId = await recommendGame(location, newCount);
      const currentGame = activeGame;

      // 2. 推測地點 (若未鎖定)
      let locationForRule = location;
      if (!currentLocks.location) {
          // 注意：這裡我們不傳入 Game，或者視策略而定。
          // 根據您的需求 "鎖定人數：遊戲、地點"，應該是根據人數推測遊戲，再根據人數+遊戲推測地點。
          const suggestedLoc = await recommendLocation(
              currentGame?.displayName, 
              currentGame?.bggId, 
              newCount
          );
          if (request !== setupRequest.current) return;
          if (suggestedLoc) {
              setLocationState(suggestedLoc);
              setLocationId(undefined);
              locationForRule = suggestedLoc;
          }
      }
      await recommendScoringRule(newCount, locationForRule);
  };

  // =================================================================
  // 事件監聽 (Event Listeners)
  // =================================================================

  // Trigger: Game Changed OR Cold Start
  useEffect(() => {
      const previous = previousGame.current;
      if (!activeGame && !previous) return;

      // Record the selection before any lookups finish. Tapping the suggested
      // row is also a selection, even if the game itself hasn't changed.
      previousGame.current = { key: gameKey, selected };
      const firstTap = selected && !previous?.selected;
      if (previous?.key === gameKey && !firstTap) return;

      const request = ++setupRequest.current;
      if (!activeGame) return;
      if (!previous && !selected) void flowColdStart(activeGame, request);
      else void flowGameLocked(activeGame, request);
  }, [activeGame, gameKey, selected]);

  // Trigger Wrappers
  const handleManualLocationChange = (val: string, id?: string) => {
      flowLocationLocked(val, id);
  };

  const handleManualCountChange = (val: number | ((prev: number) => number)) => {
      const nextVal = typeof val === 'function' ? val(playerCount) : val;
      flowCountLocked(nextVal);
  };

  return {
      playerCount, 
      setPlayerCount: handleManualCountChange,
      isPlayerCountManual: locks.count,
      
      location, 
      setLocation: handleManualLocationChange,
      isLocationManual: locks.location,
      
      locationId, setLocationId,
      scoringRule, setScoringRule,
      startTimeStr, setStartTimeStr
  };
};
