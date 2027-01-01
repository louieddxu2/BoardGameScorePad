
import type { AppTheme } from './theme';

// --- Formula-based structure ---
export interface ScoreValue {
  parts: number[];
  optionId?: string; // [Legacy] Single select ID
  multiOptionIds?: string[]; // [New] Multi-select ID collection
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ContentLayout {
  x: number;      // 0-100 percentage
  y: number;      // 0-100 percentage
  width: number;  // 0-100 percentage
  height: number; // 0-100 percentage
}

export interface ColumnVisuals {
  headerRect?: Rect; // Crop coordinates for the header/label
  cellRect?: Rect;   // Crop coordinates for the input cell
}

export interface GlobalVisuals {
  aspectRatio?: number;    // [New] Width / Height ratio of the original rectified image. Used to enforce consistent geometry for other users.
  playerLabelRect?: Rect;  // Crop coordinates for the top-left label (usually says "Player" or empty)
  playerHeaderRect?: Rect; // Crop coordinates for the top row (Player Names)
  totalRowRect?: Rect;     // Crop coordinates for the bottom row (Total Score)
  totalLabelRect?: Rect;   // Crop coordinates for the "Total" label (bottom-left)

  // Mask Rects (Used for screenshot reconstruction)
  topMaskRect?: Rect;
  bottomMaskRect?: Rect;
  leftMaskRect?: Rect;
  rightMaskRect?: Rect;
}

export interface ScoreColumn {
  id: string;
  name: string;
  color?: string;
  /** The original name of a copy whose generated name has not been edited. */
  copySource?: { name: string; generatedName: string };

  // Core Calculation Logic
  formula: string; // e.g., "a1", "a1×c1", "[a1/c2]×c1", "a1+next", "f1(a1)", "a1×a2"
  constants?: {
    c1?: number;
    /** With "[a1/c2]×c1": how many of the unit make one step of c1 points. */
    c2?: number;
  };

  // 函數定義：支援 f1, f2... 多個函數
  f1?: MappingRule[]; // 保留舊欄位以相容舊資料
  functions?: Record<string, MappingRule[]>; // 新格式：{"f1": rules, "f2": rules}

  // Automatic Calculation Config
  isAuto?: boolean;
  variableMap?: Record<string, {
    id: string;
    name: string;
    mode?: 'value' | 'rank_score' | 'rank_player' | 'tie_count' | 'sum_all';
  }>; // Maps "x1" -> { id: "uuid", name: "Column Name", mode: "..." }

  // Input & UI Helpers
  inputType: InputMethod;
  quickActions?: QuickAction[];

  // Formatting & Display
  unit?: string;
  subUnits?: [string, string];
  rounding?: RoundingMode;
  showPartsInGrid?: boolean | 'parts_only';
  renderMode?: 'standard' | 'value_only' | 'label_only'; // For select/clicker columns
  isMultiSelect?: boolean; // [New] Whether multiple options can be selected simultaneously
  buttonGridColumns?: number;

  // Display Control
  displayMode?: 'row' | 'overlay' | 'hidden';
  isShared?: boolean; // [New] Whether this value is shared by all players
  showInPhoto?: boolean; // Include this item in shared photos


  // Visual Mapping
  visuals?: ColumnVisuals;

  // Layout Configuration
  contentLayout?: ContentLayout;

  // Meta
  isScoring: boolean;
}

export type RoundingMode = 'none' | 'round' | 'floor' | 'ceil';
export type InputMethod = 'keypad' | 'clicker' | 'auto';

export interface MappingRule {
  min?: number;
  max?: number | 'next';
  score: number;

  isLinear?: boolean;
  unitScore?: number;
  unit?: number;
}

export interface QuickAction {
  id: string;
  label: string;
  value: number;
  color?: string;
  isModifier?: boolean;
}

export interface Player {
  /** A seat scored for an automated opponent, not a person. See utils/playerSeats. */
  isVirtual?: boolean;
  /** Who sat here before the seat became virtual; kept only while the game is active. */
  humanIdentity?: Pick<Player, 'name' | 'linkedPlayerId' | 'isIdentityManuallySet'>;
  id: string;
  name: string;
  color: string;
  scores: Record<string, ScoreValue>;
  totalScore: number;
  hasImportedZeroScore?: boolean; // BG Stats supplied a numeric zero instead of leaving the score blank.
  isStarter?: boolean; // New: Starting player marker
  isIdentityManuallySet?: boolean; // Player identity was explicitly entered or selected by the user
  linkedPlayerId?: string; // [New] 指向歷史紀錄的 UUID，用於關聯分析
  isColorManuallySet?: boolean; // [New] 指示此顏色是否為使用者手動選擇 (用於過濾雜訊)

  // New: Total Score Adjustment Logic
  bonusScore?: number; // Manually added bonus/penalty to total
  tieBreaker?: boolean; // Wins ties
  isForceLost?: boolean; // Cannot win regardless of score
}

export const SCORING_RULES = ['HIGHEST_WINS', 'LOWEST_WINS', 'COOP', 'COMPETITIVE_NO_SCORE', 'COOP_NO_SCORE'] as const;
export type ScoringRule = typeof SCORING_RULES[number];

// [New Interface] Separate preferences from template definition
export interface TemplatePreference {
  templateId: string;
  /** 最近一次成功加入歷史紀錄時的實際玩家人數。 */
  lastPlayerCount?: number;
  /** 最近一次成功加入歷史紀錄時開啟的擴充；新局會沿用。 */
  lastModeIds?: string[];
  /** 有擴充可選、但玩家全部關閉時為 true；沒有此標記的空清單視為尚未選過。 */
  modesTurnedOff?: boolean;
  defaultScoringRule?: ScoringRule;
  updatedAt?: number;
}

// [New Interface] Local Image Storage
export interface LocalImage {
  id: string;          // UUID
  relatedId: string;   // Template ID or Session ID
  relatedType: 'template' | 'session';
  blob: Blob;          // Binary data
  mimeType: string;
  createdAt: number;
  cloudId?: string;    // Google Drive File ID (for sync mapping)
  isSynced?: boolean;  // Whether it has been uploaded
  contentId?: string; // Revision of the actual photo blob, not a display transform
  rotationSource?: { blob: Blob; quarterTurns: 1 | 2 | 3 }; // Avoid cumulative JPEG loss while rotating
  photoScores?: PhotoScores; // Only on the first result picture of a photo the scores were read from
}

/** What was read from the photo of one player's board. Stays on this device, with its picture. */
export interface PhotoScores {
  playerId: string;
  /** Every result picture, this one first. */
  pictures: string[];
  /** Points by kind of score; null: not counted. */
  points: [string, number | null][];
  /** Places marked with a question. */
  doubts: number;
  /** What lies on the table, in the form of the game's photo scoring; with the photos it was read from, one for every picture, and the modes the points were filled in for. */
  reading?: unknown;
  originals?: string[];
  modes?: string[];
}

export interface OfflineBackupIssue {
  path: string;
  reason: 'missing' | 'checksum' | 'invalid';
  detail?: string;
}

/**
 * [Core Interface] 遊戲身分識別
 * 定義了「這是一個什麼遊戲」的最小資訊集。
 * 所有涉及遊戲實體的介面 (Template, Session, SavedItem) 都應繼承此介面。
 */
export interface GameIdentity {
  name: string;      // 遊戲顯示名稱
  bggId?: string;    // BoardGameGeek ID (外部關聯鍵)
}

export interface ScoreboardMode {
  id: string;
  name: string;
  /** Part of the base game: on in the base setup (what the base-game choice switches to). */
  inBase?: boolean;
  /** BoardGameGeek IDs of the published expansions this module stands for; none for variants and house rules. */
  bggIds?: string[];
  /** Modules sharing a group can be selected together up to groupPick. */
  group?: string;
  /** Maximum number of members per play (set on its members); 1 when unset. */
  groupPick?: number;
}

export interface ScoreboardModes {
  options: ScoreboardMode[];
  columns: { requiredModeIds: string[]; column: ScoreColumn }[];
  /**
   * One order for the whole item table, base and expansion rows together (column IDs).
   * Rows missing from it follow in their stored order.
   */
  order?: string[];
}

export interface GameTemplate extends GameIdentity {
  id: string;
  // name: string; // Inherited from GameIdentity
  // bggId?: string; // Inherited from GameIdentity

  description?: string;

  supportedColors?: string[]; // [New] Custom color palette sequence for this game
  columns: ScoreColumn[];
  scoreboardModes?: ScoreboardModes;
  createdAt: number;
  updatedAt?: number;
  lastSyncedAt?: number;
  // [Removed] isPinned is now managed externally by pinnedIds list
  hasImage?: boolean;
  imageId?: string;       // [Offline] ID pointing to LocalImage table
  cloudImageId?: string;  // [Cloud] ID pointing to Google Drive
  globalVisuals?: GlobalVisuals;
  lastPlayerCount?: number; // 兼容舊資料，優先使用 TemplatePreference
  defaultScoringRule?: ScoringRule; // 兼容舊資料，優先使用 TemplatePreference

  // [New Phase 1] Fork Mechanism
  sourceTemplateId?: string;

  /** Official cloud version of a Built-in-* board in this copy; absent means the bundled version 0. */
  officialVersion?: number;
}

export type PhotoQuarterTurns = 0 | 1 | 2 | 3;
export type PhotoContentIds = Record<string, string>;

export interface GameSession extends GameIdentity {
  id: string;
  templateId: string;
  /** Official board version the session started on, so resuming keeps that version. */
  officialVersion?: number;

  // name: string; // Inherited from GameIdentity
  // bggId?: string; // Inherited from GameIdentity

  startTime: number;
  lastUpdatedAt?: number; // [New] 最後操作時間，用於排序與同步
  players: Player[];
  enabledModeIds?: string[];
  /** The expansions the play started with (carried from the last play); only changes from it count as play data. */
  initialModeIds?: string[];
  status: 'active' | 'completed';
  scoringRule?: ScoringRule; // 當次遊戲的勝利條件
  winnerIds?: string[]; // [New] 預計算的贏家列表，用於穩定渲染引用與防止無窮重新渲染
  photos?: string[]; // List of LocalImage IDs (Session Photos)
  photoContentIds?: PhotoContentIds; // Photo blob revisions, used for cloud backup/restore
  photoCloudIds?: Record<string, string>; // Map<photo ID (or ID@content revision), CloudFileID>
  cloudFolderId?: string; // [Cloud] 在 Google Drive 上的資料夾 ID (位於 _Active 或 _History)
  location?: string; // [New] 進行中遊戲的地點
  locationId?: string; // [New] 地點 ID
  note?: string; // [New] 進行中遊戲的備忘錄 (將同步至歷史紀錄的 note)
}

export interface MultiplayerRoomRecord {
  roomId: string;
  /** Device-only. Never part of GameSession, an export, or a bootstrap message. */
  localRelay?: { channel: string; key: string; owner?: string };
  /** Local page ownership only; never sent in the multiplayer protocol. */
  localOwnerId?: string;
  /** A fresh local write token for every host runtime, including same-tab resumes. */
  localHostGeneration?: string;
  sessionId: string;
  templateId: string;
  hostDeviceId: string;
  role: 'host' | 'player';
  status?: 'active' | 'completed';
  completedAt?: number;
  completedSession?: GameSession;
  completedTemplate?: GameTemplate;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

/** Transport bookkeeping for multiplayer rooms. It never changes score data. */
export interface MultiplayerDeviceRecord {
  id: 'local-device';
  deviceId: string;
  createdAt: number;
  updatedAt: number;
}

export interface MultiplayerSequenceRecord {
  id: string;
  nextSequence: number;
  updatedAt: number;
}

export interface MultiplayerOutboxRecord {
  id: string;
  roomId: string;
  sessionId: string;
  deviceId: string;
  opId: string;
  message: unknown;
  createdAt: number;
  updatedAt: number;
}

export interface MultiplayerPatchReceiptRecord {
  id: string;
  roomId: string;
  sessionId: string;
  deviceId: string;
  opId: string;
  acceptedRevision: number;
  updatedAt: number;
}

export interface MultiplayerParticipantBindingRecord {
  id: string;
  roomId: string;
  sessionId: string;
  deviceId: string;
  /** Legacy primary claim retained so existing local records remain readable. */
  playerId?: string;
  playerIds?: string[];
  updatedAt: number;
}

// [New Interface] History Record
// HistoryRecord 暫時保持 gameName 屬性以維持與舊資料的相容性，
// 但我們手動加上 bggId 使其在概念上與 GameIdentity 保持一致。
export interface HistoryRecord {
  id: string; // [Changed] 使用 UUID (與 Session ID 相同)，不再是 number
  templateId: string; // 原始模板 ID (用於關聯)

  gameName: string; // 當時的遊戲名稱 (快照)
  // [BGG Link] 記錄這場遊戲對應的 BGG ID
  bggId?: string;

  startTime: number;
  endTime: number;
  updatedAt?: number; // [New] 紀錄最後修改時間 (例如修改筆記)
  players: Player[]; // 包含最終分數的玩家資料 (快照)
  winnerIds: string[]; // 贏家 ID 列表
  snapshotTemplate?: GameTemplate;
  enabledModeIds?: string[];
  /** Set on a loaded play whose stored scoreboard snapshot is missing; never stored or backed up. */
  snapshotUnavailable?: true;
  location?: string; // 地點
  locationId?: string; // [New] 地點 ID (用於關聯分析)
  note?: string; // 筆記
  photos?: string[]; // List of LocalImage IDs
  photoContentIds?: PhotoContentIds;
  photoCloudIds?: Record<string, string>; // Map<photo ID (or ID@content revision), CloudFileID>
  cloudFolderId?: string; // [Cloud] 備份資料夾 ID

  // [v25 Migration] 提升為頂層屬性，減少對 snapshotTemplate 的依賴
  scoringRule?: ScoringRule;
}

export type HistorySnapshotMetadata = Pick<GameTemplate, 'lastPlayerCount' | 'updatedAt' | 'lastSyncedAt' | 'bggId'>;

/** Local storage fields. Backups and history views use a resolved HistoryRecord. */
export interface StoredHistoryRecord extends HistoryRecord {
  snapshotId?: string;
  snapshotMetadata?: HistorySnapshotMetadata;
}

/** Shared scoreboard for plays; the ID is derived from the content (see historySnapshots.ts). */
export interface HistoryTemplateSnapshot {
  id: string;
  template: Omit<GameTemplate, keyof HistorySnapshotMetadata>;
}

// [New Type] 資料處理狀態
export type AnalyticsStatus = 'processed' | 'missing_location';

export type PredictionModelKey = 'player' | 'count' | 'location' | 'scoringRule' | 'color';

export interface PredictionModelOutcome {
  hits: number;
  total: number;
}

// [New Interface] 統計處理記錄表 (Local Only)
export interface AnalyticsLog {
  historyId: string; // PK
  status: AnalyticsStatus;
  lastProcessedAt: number;
  referenceStartTime?: number;
  predictionStrength?: Partial<Record<PredictionModelKey, PredictionModelOutcome>>;
}

// [New Interface] Dedicated BGG Game Data Storage
// 這是您要求的獨立架構，專門用來儲存 BGG 資料
export interface BggGame {
  id: string; // BGG ID (Primary Key)
  name: string; // Official Name (from BGG)
  altNames?: string[]; // [New] Aliases / Alternative Names (e.g. Chinese Name)
  /** The names above that the synced game catalog added; it may take them back. */
  catalogNames?: string[];
  year?: number;
  designers?: string;

  // Game Specs
  minPlayers?: number;
  maxPlayers?: number;
  playingTime?: number;
  minAge?: number;

  // Advanced Stats
  rank?: number; // BGG Rank
  rating?: number; // [New] BGG Bayesian Average Rating
  complexity?: number; // Weight (1-5)
  bestPlayers?: number[]; // Community voted best player counts

  // [New Phase 3] Derived/Advanced Info
  mechanisms?: string[]; // e.g. ["Cooperative Game", "Card Drafting"]
  categories?: string[]; // e.g. ["Card Game", "Fantasy"]
  domains?: string[]; // [New] e.g. ["Strategy Games", "Party Games"]
  families?: string[]; // [New] e.g. ["Series: Pocket Games"]
  cooperative?: boolean; // Direct flag for easier filtering
  /** An expansion, as marked by an imported game list. Scoreboards are per base game, so it stays out of search. */
  isExpansion?: boolean;

  updatedAt: number; // Last cache update
}

// [New Interface] Generic Saved List Item (for Players, Locations, etc.)
export interface SavedListItem extends GameIdentity {
  id: string; // Internal 8-char ID (Base62) OR UUID

  // name: string; // Inherited from GameIdentity
  // bggId?: string; // Inherited from GameIdentity (Only used if this item IS a game)

  lastUsed: number;
  usageCount: number;

  meta?: {
    uuid?: string; // Legacy field
    stats?: {
      weekDays?: number[]; // 0-6 (Sun-Sat)
      timeSlots?: number[]; // 0-11 (2-hour buckets)
    };
    // Generic container for relations
    // key: 'players' | 'locations' | 'games' | 'colors' ...
    relations?: Record<string, any>;
    confidence?: Record<string, number>;
    rankWeights?: Record<string, number[]>;

    // 注意：BGG Metadata 應優先從 bggGames 資料表讀取
    // 這裡僅保留作為快取或舊資料相容
    [key: string]: any;
  };
}

// [v24 New] System Weight Configuration
// 儲存全域的推薦權重設定，支援未來擴充不同類型的投票系統
export interface SystemWeightConfig {
  id: string; // e.g., 'player_recommendation'
  weights: Record<string, number>; // e.g., { location: 1.2, game: 0.8 }
  updatedAt: number;
}

export interface SystemPreferences {
  updatedAt: number;
  appSettings: {
    theme: AppTheme;
    zoomLevel: number;
    isEditMode: boolean;
  };
  uiState: {
    pinnedTemplateIds: string[];
    newBadgeIds: string[];
  };
}

export interface SystemLibrary {
  updatedAt: number;
  savedPlayers: SavedListItem[];
  savedLocations: SavedListItem[];
}

export interface TemplateShareCache {
  templateId: string;
  templateUpdatedAt: number;
  cloudId: string;
}

export enum AppView {
  DASHBOARD = 'DASHBOARD',
  TEMPLATE_CREATOR = 'TEMPLATE_CREATOR',
  ACTIVE_SESSION = 'ACTIVE_SESSION',
  HISTORY_REVIEW = 'HISTORY_REVIEW',
}
