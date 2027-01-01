// User-facing release notes shown in Settings → About.
// One entry per main release. Before every V3test publish, keep the undated first entry
// current with changes not yet in main; set its date before merging into main.
// Follow the Release Notes rules in AGENTS.md.

export type ReleaseNoteKind = 'new' | 'improved' | 'fixed';

export interface ReleaseNoteItem {
  kind: ReleaseNoteKind;
  zh: string;
  /** Omit when the item should not appear in English. */
  en?: string;
}

export interface ReleaseNote {
  /** Main release date (YYYY-MM-DD); omitted until the entry is ready to merge into main. */
  date?: string;
  /** Version name used in earlier announcements, when there was one. */
  version?: string;
  items: ReleaseNoteItem[];
}

export const RELEASE_NOTES: ReleaseNote[] = [
  {
    items: [
      { kind: 'new', zh: '和諧之森和卡斯卡迪亞可以拍照計分：輸入總分時按「拍照計分」拍照，就會自動填入分數，看錯的地方可以點照片修正；卡斯卡迪亞的動物要選好計分卡才會算，和諧之森的擴充要先開啟擴充模組。',
        en: 'Score Harmonies and Cascadia from a photo: tap “Photo score” while entering a total, and the scores are filled in; tap the photo to correct anything misread. For Cascadia, wildlife counts once its scoring cards are chosen; for the Harmonies expansion, turn its modules on first.' },
      { kind: 'new', zh: '新增內建計分板「天燈谷」。' },
      { kind: 'new', zh: '選好遊戲後，開局面板會依遊玩紀錄預選勝負規則，例如合作模式。',
        en: 'When you select a game, the setup panel uses your play history to preselect a win condition, such as co-op mode.' },
      { kind: 'new', zh: '多人計分可在直連失敗時自動改用加密的雲端中繼，房間視窗會顯示實際連線方式。',
        en: 'Multiplayer scoring can fall back to an encrypted cloud relay, and the room panel shows how devices are connected.' },
      { kind: 'improved', zh: '加入多人房間時會驗證邀請，續玩舊房間若提示缺少金鑰，請重掃房主的 QR Code。',
        en: 'Multiplayer rooms now verify invitations, so scan the host’s QR code again if prompted when resuming an older game.' },
      { kind: 'improved', zh: '無法加入多人房間時，會提示和房主連上同一個 Wi-Fi 或手機熱點再試。',
        en: 'If joining a room fails, the app now suggests using the same Wi-Fi or phone hotspot as the host.' },
      { kind: 'fixed', zh: '模組分組中沒有專屬計分項目的選項（例如圖板 A 面）現在會顯示，也能設為開局預設。',
        en: 'Options in a module group that have no scoring items of their own, such as side A of a board, now appear and can be the starting default.' },
      { kind: 'fixed', zh: '多人計分時，配對服務中斷或其他玩家連線失敗不再影響既有直連，房主和玩家回到畫面或網路恢復時也會立即嘗試重連。',
        en: 'Direct connections survive matchmaking outages and failed joins, and hosts and players retry lost connections as soon as they return to the app or regain network access.' },
      { kind: 'fixed', zh: '在另一個分頁續玩房主的對局時，原分頁會斷線，避免兩邊的分數互相覆蓋。',
        en: 'Resuming a hosted game in another tab disconnects the original tab so the two tabs cannot overwrite each other’s scores.' },
      { kind: 'fixed', zh: '多人計分重連或更換認領玩家時，會等房主確認身分再送出分數，關房時若仍有未確認的輸入也會提醒。',
        en: 'After reconnecting or changing players, scores wait for the host to confirm your selection, and a warning appears if entries remain unconfirmed when the room closes.' },
      { kind: 'fixed', zh: '多人房間就緒後才會顯示 QR Code，連線較慢時也有更充裕的時間加入。',
        en: 'The QR code appears once the room is ready, and players on slower connections have more time to join.' },
      { kind: 'fixed', zh: '續玩多人遊戲時，加入的玩家會收到該局原本使用的內建計分板版本。',
        en: 'Players joining a resumed game receive the version of the built-in score sheet used for that game.' },
      { kind: 'fixed', zh: '輸入總分時，上方的數字不再蓋住其他視窗。',
        en: 'The number shown while entering a total no longer covers other windows.' },
      { kind: 'fixed', zh: '相機無法開啟時，原因不再被相機畫面蓋住。',
        en: 'When the camera cannot open, the camera screen no longer hides the reason.' },
    ],
  },
  {
    date: '2026-12-26',
    items: [
      { kind: 'improved', zh: '「小城市」計分板改放在雲端，連結雲端資料庫後，開局時會自動下載。' },
      { kind: 'fixed', zh: '自動補上 BGG 編號後，計分項目不再消失，捨棄本局也會保留你的計分板。',
        en: 'Automatically filling in the BGG ID no longer clears your scoring items or causes your scoreboard to disappear when you discard the game.' },
    ],
  },
  {
    date: '2026-12-25',
    items: [
      { kind: 'new', zh: '單人遊玩可以加入虛擬對手，一起比勝負。',
        en: 'Add virtual opponents to solo games and play to beat their scores.' },
      { kind: 'new', zh: '新增內建計分板「魔幻傳奇」。卡斯卡迪亞、超擠停車場、失落的阿納克遺跡和貓島奇緣可選用模組。' },
      { kind: 'improved', zh: '從遊戲庫開局最多可設定 20 人。',
        en: 'Games started from the library can have up to 20 players.' },
      { kind: 'improved', zh: '自動計分的列更容易和要填寫的列區分。',
        en: 'Auto-scored rows are easier to tell apart from rows you fill in.' },
      { kind: 'improved', zh: '更多項目會在名稱下顯示換算方式，例如「3枚 → 1分」，分享的圖片也看得到。',
        en: 'More items show their rate under the name, such as “3 coins → 1 pt”, and shared images show it too.' },
      { kind: 'improved', zh: '自己的計分板在開局時，會依遊戲名稱自動補上 BGG 編號。',
        en: 'Starting a game with your own scoreboard fills in a missing BGG ID from the game’s name.' },
      { kind: 'fixed', zh: '修正卡斯卡迪亞兩人局的棲地加分，以及 Coffee Traders 英文版的合作社分數。',
        en: 'Fixed habitat bonuses in two-player Cascadia and co-op scores in Coffee Traders.' },
    ],
  },
  {
    date: '2026-12-16',
    items: [
      { kind: 'new', zh: '每局可選用同組的多個模組，也能留空。',
        en: 'You can use multiple modules from one group or leave the group empty.' },
      { kind: 'improved', zh: '編輯項目時可設定模組分組、可選數量和開局預設。',
        en: 'Set up module groups, selection limits and starting defaults while editing an item.' },
      { kind: 'improved', zh: '刪除模組會保留計分項目。沒有其他模組限制的項目會始終顯示。',
        en: 'Deleting a module keeps its scoring items. Items with no other module requirements stay visible.' },
      { kind: 'improved', zh: '分享照片時，多排玩家的排列更均勻。',
        en: 'Shared photos distribute players more evenly across rows.' },
    ],
  },
  {
    date: '2026-12-08',
    items: [
      { kind: 'new', zh: '模組化計分板：項目可以分成模組，例如擴充或變體，每局選要用哪些；同一組的模組每局只選一個，例如輪換的計分卡。',
        en: 'Modular scoreboards: split items into modules, such as expansions or variants, and choose which ones each game uses; a game uses one module per group, such as rotating scoring cards.' },
      { kind: 'improved', zh: '標準計分可以設定「每 5 元得 2 分」這類換算，不滿 5 元的部分不計分。',
        en: 'Standard scoring can count in groups, such as 2 pts per 5 coins; leftovers score nothing.' },
      { kind: 'improved', zh: '範圍查表更好設定：新的查表會先填好第一列，第一列也能設成「每 a 加 b」。',
        en: 'Lookup tables are easier to set up: a new one starts with its first row filled in, and that row can add points per step.' },
      { kind: 'improved', zh: '項目名稱下會用小圖示標出列表選單和自動計分，範圍查表則顯示換算方式。',
        en: 'Small icons under item names mark list items and auto-scored items, and lookup items show their conversion.' },
      { kind: 'improved', zh: '複製項目會依序編號，例如「金幣 (複製 2)」。',
        en: 'Copied items are numbered, such as “Coins (Copy 2)”.' },
      { kind: 'improved', zh: '首頁搜尋也會篩選進行中遊戲。',
        en: 'Searching on the home screen also filters games in progress.' },
      { kind: 'improved', zh: '歷史紀錄更省空間；舊紀錄可匯出再匯入 ZIP 備份來轉換。',
        en: 'History takes less storage; earlier records are converted when you export and re-import a ZIP backup.' },
      { kind: 'fixed', zh: 'iPhone 上計分表滑到底再往上滑可以開啟工具箱；「展示」直向開啟時不再切掉分數。',
        en: 'On iPhone, swiping up at the bottom of the score sheet opens the toolbox, and Display no longer cuts off scores in portrait.' },
      { kind: 'fixed', zh: '截圖印的是這一局的日期，不再是截圖當天的日期。',
        en: 'Screenshots show the game’s date instead of the day they were taken.' },
      { kind: 'fixed', zh: '首頁收起的分區，切換分頁再回來時會保持收起。',
        en: 'Collapsed home sections stay collapsed when you switch tabs and come back.' },
      { kind: 'fixed', zh: '修正多人連線、雲端還原與匯入備份時的幾個問題。',
        en: 'Fixed several issues in multiplayer, cloud restore and backup import.' },
    ],
  },
  {
    date: '2026-12-02',
    items: [
      { kind: 'fixed', zh: '修正欄位切回一般數值輸入後，右側仍可能顯示舊查表規則的問題。',
        en: 'Fixed the input sidebar sometimes showing old lookup rules after a field was switched back to standard numeric input.' },
      { kind: 'improved', zh: '歷史紀錄的「詳細資訊設定」有未儲存的修改時，點背景、按 ✕ 或返回鍵會先詢問是否放棄修改。',
        en: 'In history Record Details, tapping outside, the close button, or Back with unsaved changes now asks before discarding them.' },
      { kind: 'improved', zh: '「詳細資訊設定」不再列出「updatedAt (Auto-Detected)」這類自動偵測的欄位；完整資料仍可在原始資料中查看。',
        en: 'Record Details no longer lists auto-detected fields such as "updatedAt (Auto-Detected)"; the full data is still available under raw data.' },
    ],
  },
  {
    date: '2026-11-30',
    items: [
      { kind: 'new', zh: '小工具新增「展示」，把手機橫放在桌上，兩側都能查看分數。畫面也會顯示勾選「照片分享」的選項標籤。',
        en: 'The Display tool shows scores to both sides of the table when you set your phone down in landscape. It also shows selected option labels from fields marked Photo.' },
      { kind: 'improved', zh: '列表選單新增項目時，預設數值為 0。',
        en: 'New list options default to a value of 0.' },
      { kind: 'improved', zh: '起始玩家決定器直接鋪滿 App 畫面，省去瀏覽器的全螢幕提示。',
        en: 'The First Player Picker fills the app window and skips the browser’s fullscreen prompt.' },
      { kind: 'improved', zh: '起始玩家決定器只保留在計分板或決定器裡手選的顏色，讓玩家可以直接交換自動分配的顏色。',
        en: 'The First Player Picker only reserves colors chosen by hand on the score sheet or in the picker, so players can swap automatically assigned colors directly.' },
      { kind: 'fixed', zh: '改計分板名稱時，點表格、標題列的按鈕、按返回鍵或用返回鍵收起鍵盤，都會保留新名稱並結束編輯；點表格的那一下只結束改名，不會同時打開輸入。「點按可直接輸入總分」提示也不再擋住表格。',
        en: 'When renaming a scoreboard, tapping the score sheet or a header button, pressing Back, or closing the keyboard with Back now keeps the new name and ends editing; that tap on the score sheet only ends the rename and does not also open score input. The "Tap to enter totals directly" hint no longer covers the grid.' },
      { kind: 'fixed', zh: '在計分中改計分板名稱時，若遊戲記錄、你其他同名的計分板或歷史紀錄仍使用舊名稱，會詢問是否一同改名；選「是」後，首頁近期遊戲仍會開啟原本的計分板。',
        en: 'When you rename a scoreboard during a game and the game record, your other scoreboards with the same name, or history records still use the old name, you are asked whether to rename them too. Choosing Yes keeps its recent games shortcut opening the same board.' },
      { kind: 'fixed', zh: '歷史紀錄工具箱的截圖會依畫面上的欄寬與列高排版，與分享選單的截圖一致。',
        en: 'Screenshots from the history toolbox now use the on-screen column widths and row heights, matching screenshots from the share menu.' },
      { kind: 'improved', zh: '從歷史紀錄還原計分板至遊戲庫後，會顯示成功或失敗提示。',
        en: 'Restoring a scoreboard from history to the Library now shows whether it succeeded.' },
    ],
  },
  {
    date: '2026-11-28',
    items: [
      { kind: 'new', zh: '設定新增「連結雲端資料庫」，預設關閉。開啟後可搜尋更多遊戲、下載或更新雲端內建計分板，並在部分遊戲的計分表下方查看「玩錯規則」。' },
      { kind: 'new', zh: '新增《River Valley Glassworks》內建計分板。' },
      { kind: 'improved', zh: 'BGG 清單中標為擴充的遊戲會從開局搜尋隱藏。舊清單需重新匯入才會套用。',
        en: 'Start search hides games marked as expansions in imported BGG lists. Re-import older lists to apply this change.' },
      { kind: 'improved', zh: '減少開啟 App 時的底色閃爍和首頁版面跳動。',
        en: 'Reduced background flashes and home screen layout shifts on startup.' },
      { kind: 'fixed', zh: '修正《咖啡商人》計分板連到錯誤 BGG 遊戲的問題。',
        en: 'Fixed the Coffee Traders scoreboard linking to the wrong BGG game.' },
      { kind: 'fixed', zh: '對局標題太長時會顯示省略號，讓右側按鈕保持可見。',
        en: 'Long game titles end with an ellipsis so the session header buttons stay visible.' },
      { kind: 'fixed', zh: 'BGG 和 BG Stats 的匯入確認畫面可捲動長清單，確認按鈕保持可見。',
        en: 'Long lists scroll in the BGG and BG Stats import review screens, keeping the Confirm button visible.' },
    ],
  },
  {
    date: '2026-11-18',
    items: [
      { kind: 'new', zh: '項目可透過進階設定「照片分享」添加到分享照片成績的圖裡。',
        en: 'Items can be added to the results in shared photos with the Photo option in advanced settings.' },
      { kind: 'improved', zh: '分享照片的成績底色會隨照片明暗調整。',
        en: 'The results background in shared photos adjusts to the photo’s brightness.' },
      { kind: 'improved', zh: '內建的黃色與膚色加深，在淺色背景上更好辨識，舊紀錄也會套用。',
        en: 'The built-in yellow and skin tone colors are deeper for easier reading on light backgrounds, including in existing records.' },
      { kind: 'fixed', zh: '同一款遊戲存有多個名稱時，遊戲選單只顯示一次。',
        en: 'The game picker shows a game once, even when it is saved under several names.' },
      { kind: 'fixed', zh: '系統資料檢視器從歷史紀錄重建時，會補上遊戲缺少的 BGG 編號。',
        en: 'Rebuilding from history in the System Data Inspector fills in missing BGG IDs for games.' },
      { kind: 'fixed', zh: '清空紀錄的開始或結束時間後儲存，紀錄不會再從歷史清單消失。',
        en: 'Clearing a record’s start or end time and saving no longer removes it from history.' },
      { kind: 'fixed', zh: '自動公式可使用極小或極大的數值，除以零等無效結果以 0 分計。',
        en: 'Automatic formulas handle very small or very large values, and invalid results such as division by zero count as 0.' },
      { kind: 'fixed', zh: '截圖與 BG Stats 匯出的檔名改用本地日期。',
        en: 'Screenshot and BG Stats export file names use the local date.' },
      { kind: 'fixed', zh: '再次匯入 BG Stats 時會沿用先前的玩家、地點與遊戲配對，並保留原檔的修改時間。',
        en: 'Repeated BG Stats imports reuse earlier player, location and game matches and keep the source file’s modification times.' },
      { kind: 'fixed', zh: '修正 BG Stats 匯出的名次、勝負、空白分數與首次遊玩標記。匯出時會對應回原本的玩家、地點與遊戲，使用預設名稱的玩家合併為一位匿名玩家。',
        en: 'Fixed ranks, winners, blank scores and first-play marks in BG Stats exports. Exports map back to existing players, locations and games, and players with default names become one anonymous player.' },
      { kind: 'fixed', zh: '「無勝負」場次匯出到 BG Stats 後不列入統計，匯回後仍是「無勝負」。BG Stats 中不記分的遊戲匯入後不再被誤設為「無勝負」。',
        en: 'Plays without win or loss are excluded from BG Stats statistics and stay that way when imported back. BG Stats games without points are no longer imported as plays without win or loss.' },
    ],
  },
  {
    date: '2026-11-08',
    items: [
      { kind: 'fixed', zh: '修正「和諧之森」河流 A 面計分。1 個水板塊不計分，各得分級距所需的水板塊數都增加 1 個。',
        en: 'Fixed Side A river scoring in Harmonies. One water token scores 0 points, and each scoring tier now requires one more water token.' },
    ],
  },
  {
    date: '2026-11-07',
    items: [
      { kind: 'new', zh: '新增設定頁，集中介面設定、備份與匯入。',
        en: 'Settings brings appearance, language, backup and imports together.' },
      { kind: 'new', zh: 'ZIP 備份含照片；還原覆蓋本機資料，略過缺損項目。',
        en: 'ZIP backups include photos. Restoring replaces local data and skips missing or damaged items.' },
      { kind: 'new', zh: '還原前預覽備份，本機紀錄較新時提醒。',
        en: 'Preview backups before restoring, with a warning about newer local records.' },
      { kind: 'new', zh: '設定頁新增更新日誌。', en: 'Update history is available in Settings.' },
      { kind: 'new', zh: '歷史清單、統計與照片回顧可依年月日或範圍篩選。',
        en: 'Filter history, statistics and photo recaps by day, month, year or range.' },
      { kind: 'new', zh: '照片回顧標示日期範圍與精選數量，單款可選多場照片。',
        en: 'Recaps show dates and selection counts; one-game views can use multiple plays.' },
      { kind: 'improved', zh: '搜尋先保留明顯較相關的結果，再優先顯示近期遊戲。',
        en: 'Search keeps clear leading matches first, then prioritizes recently played games.' },
      { kind: 'improved', zh: '下一步改為向下，移除方向設定。',
        en: 'Next advances downward; the direction setting is removed.' },
      { kind: 'improved', zh: '手機版系統資料檢視器加寬關聯名稱欄。',
        en: 'Widened the relation name column in the mobile System Data Inspector.' },
      { kind: 'fixed', zh: '儲存遊戲紀錄後，才記住結束時的人數。',
        en: 'Remember the final player count only after saving to history.' },
      { kind: 'fixed', zh: '搜尋結果缺少人數資料時，不再預設為 4 人。',
        en: 'Search no longer assumes four players when player-count data is missing.' },
      { kind: 'fixed', zh: '長圖預覽可完整捲看。', en: 'Tall previews scroll fully.' },
      { kind: 'fixed', zh: '長確認訊息可捲動，按鈕保持可見。',
        en: 'Long confirmations scroll while buttons stay visible.' },
      { kind: 'fixed', zh: '首頁按鈕縮放時間距固定。', en: 'Home button spacing stays fixed while zoomed.' },
      { kind: 'fixed', zh: '離開遊戲時取消未完成的雲端背景圖下載。',
        en: 'Leaving a game cancels unfinished cloud background downloads.' },
    ],
  },
  // main: 235a6aa..59dd1ab (fast-forward on 2026-10-28).
  {
    date: '2026-10-28',
    items: [
      { kind: 'new', zh: '新增暖紙淺色與鼠尾草綠色系。', en: 'Added Warm paper and Sage themes.' },
      { kind: 'improved', zh: '調整淺色文字與表格樣式，簡化首頁層次。',
        en: 'Refined light-theme text, tables and home sections.' },
      { kind: 'improved', zh: '照片名牌依明暗切換深淺樣式，皇冠移至右上角。',
        en: 'Photo brightness selects dark or light name plates; crowns sit at the top right.' },
      { kind: 'fixed', zh: '一般介面與分享照片保留自選文字色。',
        en: 'Standard UI and shared photos preserve chosen text colors.' },
      { kind: 'fixed', zh: '單款回顧省略款數。', en: 'Recaps omit redundant game counts.' },
      { kind: 'fixed', zh: '修正白色總分預覽難以辨識。', en: 'Fixed unreadable white total previews.' },
    ],
  },
  // main: 7ee54b6..235a6aa (fast-forward on 2026-10-19).
  {
    date: '2026-10-19',
    items: [
      { kind: 'new', zh: '分享照片可標示合作遊戲結果。', en: 'Shared photos can show cooperative outcomes.' },
      { kind: 'new', zh: '照片瀏覽支援滑動預覽，並保存旋轉。',
        en: 'Swipe between photo previews; rotations are saved.' },
      { kind: 'new', zh: '計分板修改會自動同步給房間成員。',
        en: 'Board edits sync to participants automatically.' },
      { kind: 'improved', zh: '分享版面依照片調整標題與配色。',
        en: 'Shared photo titles and colors adapt to the photo.' },
      { kind: 'improved', zh: '建立房間前顯示說明並確認。',
        en: 'Room creation includes an explanation and confirmation.' },
      { kind: 'improved', zh: '多人連線狀態統一為角落徽章。', en: 'Multiplayer status uses corner badges.' },
      { kind: 'fixed', zh: '修正多人輸入順序、重連與離開房間問題。',
        en: 'Fixed multiplayer input ordering, reconnects and room exits.' },
      { kind: 'fixed', zh: '修正 Google Drive 同時備份造成的錯誤。',
        en: 'Fixed conflicts between concurrent Google Drive backups.' },
      { kind: 'fixed', zh: 'BG Stats 匯入補上 BGG 編號。', en: 'BG Stats imports fill missing BGG IDs.' },
      { kind: 'fixed', zh: '計分表空白處可拖曳。', en: 'Score grids can pan from empty space.' },
    ],
  },
  // main: 8d345e0..9727c61 (two merges on 2026-10-02; 2026-10-03 only updated tooling/cache).
  {
    date: '2026-10-02',
    items: [
      { kind: 'improved', zh: '按鈕與選項文字依空間調整字級，縮放時間距固定。',
        en: 'Button and option text fits available space; zoom keeps spacing fixed.' },
      { kind: 'improved', zh: '調整甜蜜國度選項版面。' },
      { kind: 'fixed', zh: '修正雙指縮放誤觸，以及照片縮放與拖曳衝突。',
        en: 'Fixed pinch-triggered taps and photo zoom/drag conflicts.' },
      { kind: 'fixed', zh: '拖曳排序依插入線位置放下。', en: 'Reordering follows the insertion line.' },
    ],
  },
  // main: b35011d..8d345e0 (merged on 2026-09-30).
  {
    date: '2026-09-30',
    items: [
      { kind: 'new', zh: '快速開始列出最近遊戲，最多五款。', en: 'Quick start lists up to five recent games.' },
      { kind: 'new', zh: '內建計分板新增甜蜜國度。' },
      { kind: 'improved', zh: '開局時推薦地點與人數。', en: 'Setup suggests location and player count.' },
      { kind: 'improved', zh: '進行中與釘選遊戲改為整列可點。',
        en: 'Active and pinned games are clickable across the row.' },
      { kind: 'fixed', zh: '備忘錄在鍵盤開啟時保持可見。', en: 'Memos stay visible above the keyboard.' },
      { kind: 'fixed', zh: '快速返回可關閉多層視窗。', en: 'Rapid back presses close stacked dialogs.' },
      { kind: 'fixed', zh: '簡易計分板儲存後保留釘選。', en: 'Simple boards stay pinned after saving.' },
    ],
  },
  // main: 78437d1..b35011d (merged on 2026-09-02).
  {
    date: '2026-09-02',
    items: [
      { kind: 'new', zh: '統計面板可搜尋。', en: 'Search statistics.' },
      { kind: 'new', zh: '工具箱顯示本局照片。', en: 'Session photos in the toolbox.' },
      { kind: 'improved', zh: '競爭遊戲全員零分時顯示勝負。',
        en: 'Competitive games show outcomes when all scores are zero.' },
      { kind: 'improved', zh: '加大玩家名稱建議按鈕。', en: 'Larger player name suggestions.' },
      { kind: 'fixed', zh: '修正 iPhone 與 Android 的輸入面板遮擋與跑位。',
        en: 'Fixed toolbar overlap and score-panel positioning on iPhone Safari and Android.' },
    ],
  },
  // main: 9f8c367..78437d1 (merged on 2026-08-21; the tip also includes a documentation commit).
  {
    date: '2026-08-21',
    items: [
      { kind: 'improved', zh: '玩家、人數與地點推薦納入近期習慣與名次。',
        en: 'Player, count and location suggestions use recent habits and rankings.' },
      { kind: 'improved', zh: '抽起始玩家優先採用手動確認人選，並區分同名玩家。',
        en: 'Starter draws favor manually confirmed candidates and distinguish same-name players.' },
      { kind: 'fixed', zh: '滑動後點擊數字鍵盤更穩定。', en: 'Keypad taps after a swipe are more reliable.' },
      { kind: 'fixed', zh: '單人競爭遊戲顯示勝利皇冠。', en: 'Solo competitive games show the winner crown.' },
    ],
  },
  // main: 2269814..9f8c367 (fast-forward on 2026-08-07).
  {
    date: '2026-08-07',
    items: [
      { kind: 'new', zh: '多人同步計分：掃 QR Code 加入，各自輸入，由房主保存。',
        en: 'Multiplayer scoring via QR code; the host saves the result.' },
      { kind: 'new', zh: '歷史統計含勝率、最高分與玩家紀錄，支援日期、地點及人數篩選。',
        en: 'History stats show win rates, high scores and player records, with date, location and player-count filters.' },
      { kind: 'new', zh: '照片回顧拼貼支援裁切、換圖與分享。',
        en: 'Photo recaps: crop, replace photos and share.' },
      { kind: 'new', zh: '多人觸碰螢幕抽順位，並推薦玩家與顏色。',
        en: 'Touch-based turn-order draws, with player and color suggestions.' },
      { kind: 'new', zh: '線上計分板庫支援批次匯入，遊戲中可升級完整計分板。',
        en: 'Online scoreboards support batch import and upgrades during play.' },
      { kind: 'new', zh: 'AI 簡易產生器提供結果預覽與等待狀態。',
        en: 'Simple AI generation with result previews and wait status.' },
      { kind: 'new', zh: '計分表滑到底開啟工具箱。', en: 'Scroll below the grid to open the toolbox.' },
      { kind: 'improved', zh: '雲端還原支援釘選與介面設定。', en: 'Cloud restores pins and UI settings.' },
      { kind: 'fixed', zh: '修正 iPhone 全螢幕安全區域。', en: 'Fixed iPhone fullscreen safe areas.' },
    ],
  },
  // main: bac3b5a..2269814. The scanner commit followed the May 12 merge.
  {
    date: '2026-05-18',
    items: [
      { kind: 'new', zh: 'AI 依規則書照片產生計分板。',
        en: 'AI generates scoreboards from rulebook photos.' },
      { kind: 'fixed', zh: '修正合作模式皇冠與歷史總分列重疊。',
        en: 'Fixed cooperative crowns overlapping history totals.' },
    ],
  },
  // main: e6b1d5b..bac3b5a (two merges on 2026-05-12).
  {
    date: '2026-05-12',
    items: [
      { kind: 'new', zh: '進階搜尋支援人數與情境篩選、模糊比對及排序。',
        en: 'Advanced search adds player-count and scenario filters, fuzzy matching and ranking.' },
      { kind: 'improved', zh: '標示 BGG 資料來源。', en: 'BGG data attribution.' },
      { kind: 'fixed', zh: 'BGG 匯入保留西元前年份。', en: 'BGG imports preserve BC years.' },
    ],
  },
  // main: 506dd97..e6b1d5b.
  {
    date: '2026-05-04',
    items: [
      { kind: 'new', zh: '新增 iOS 安裝教學。', en: 'Added an iOS install guide.' },
      { kind: 'improved', zh: '人數鎖定與遊戲搜尋整合。', en: 'Player-count locks filter game search.' },
    ],
  },
  // main: 8a2deb2..506dd97.
  {
    date: '2026-05-03',
    items: [
      { kind: 'new', zh: '內建瀏覽器開啟時，提示改用一般瀏覽器。',
        en: 'In-app browsers prompt users to open a standard browser.' },
    ],
  },
  // main: a8590c4..8a2deb2.
  {
    date: '2026-04-30',
    items: [
      { kind: 'improved', zh: '搜尋提示可從 BG Stats 或 BGG 匯入遊戲。',
        en: 'Search suggests importing games from BG Stats or BGG.' },
      { kind: 'fixed', zh: '歷史回顧備忘錄可保存與顯示。', en: 'History memos save and display correctly.' },
    ],
  },
  // main: 97a9349..a8590c4.
  {
    date: '2026-04-28',
    items: [
      { kind: 'improved', zh: '玩家編輯整合顏色與名稱，精簡手機鍵盤版面。',
        en: 'Combined player name/color editing and compact mobile keypads.' },
    ],
  },
  // main: 2b47296..7e6c415. Later color fixes do not make light mode a new April 30 feature.
  {
    date: '2026-04-24',
    items: [
      { kind: 'new', zh: '支援淺色模式。', en: 'Light mode support.' },
    ],
  },
  // main: 18a0dbc..9a0983d (three merges on 2026-04-11).
  {
    date: '2026-04-11',
    items: [
      { kind: 'fixed', zh: '修正 iOS 鍵盤偵測。', en: 'Fixed iOS keyboard detection.' },
    ],
  },
  // main: 67cf393..18a0dbc.
  {
    date: '2026-04-02',
    items: [
      { kind: 'new', zh: '計分項目支援多選，舊資料自動轉換。',
        en: 'Multi-select score items with automatic data migration.' },
      { kind: 'improved', zh: '輸入面板加入滑動提示。', en: 'The input panel shows a swipe hint.' },
    ],
  },
  // main: ffbbf87..67cf393.
  {
    date: '2026-03-29',
    items: [
      { kind: 'new', zh: '新增跨玩家加總。', en: 'Cross-player sums.' },
      { kind: 'improved', zh: '統一視窗返回鍵操作。', en: 'Unified dialog back-button handling.' },
      { kind: 'fixed', zh: '修正歷史紀錄當機及項目設定未保存。',
        en: 'Fixed a history crash and unsaved item settings.' },
    ],
  },
  // main: b0f01ee..b866264.
  {
    date: '2026-03-15',
    items: [
      { kind: 'improved', zh: '截圖支援英文長字斷字。', en: 'English hyphenation in screenshots.' },
      { kind: 'fixed', zh: '修正計分規則與勝者判定。', en: 'Fixed scoring rules and winner selection.' },
    ],
  },
  // main: 37d20cc..a62dfb9.
  {
    date: '2026-03-12',
    items: [
      { kind: 'fixed', zh: '修正雲端同步略過項目與計分板刪除問題。',
        en: 'Fixed skipped sync items and cloud scoreboard deletion.' },
    ],
  },
  // main: cd13d18..a91431a (two merges on 2026-03-08).
  {
    date: '2026-03-08',
    items: [
      { kind: 'fixed', zh: '保留開局選擇，修正簡易計分板釘選。',
        en: 'Preserved setup selections and fixed simple-board pinning.' },
    ],
  },
  // main: 037244c..cd13d18.
  {
    date: '2026-03-04',
    items: [
      { kind: 'new', zh: '計分板可透過連結分享匯入，並顯示下載次數。',
        en: 'Share and import scoreboards by link, with download counts.' },
      { kind: 'new', zh: '支援共用變數與合併儲存格。', en: 'Shared variables and merged cells.' },
      { kind: 'improved', zh: '調整單位、倍數與快速按鈕文字空間。',
        en: 'Refined units, multipliers and quick-button text space.' },
      { kind: 'improved', zh: '英文長字自動斷字。', en: 'English words hyphenate automatically.' },
    ],
  },
  // main: f533726..037244c.
  {
    date: '2026-02-28',
    items: [
      { kind: 'new', zh: '支援中英雙語。', en: 'Chinese and English UI.' },
      { kind: 'fixed', zh: '修正搜尋別名與更新後畫面未刷新。',
        en: 'Fixed search aliases and stale screens after updates.' },
    ],
  },
  // main: 9af4cb1..f533726; these fixes followed the V3.5 announcement on February 21.
  {
    date: '2026-02-22',
    items: [
      { kind: 'improved', zh: '點選清單選項後不再自動跳項。', en: 'List selections no longer auto-advance.' },
      { kind: 'fixed', zh: '修正橫向照片上下顛倒。', en: 'Fixed upside-down landscape photos.' },
    ],
  },
  // main: bfa3c46..9af4cb1; date/version confirmed by the original introduction document.
  {
    date: '2026-02-21',
    version: 'V3.5',
    items: [
      { kind: 'new', zh: '匯入 BG Stats 紀錄，也可匯出 BG Stats 格式。',
        en: 'Import BG Stats records; export in BG Stats format.' },
      { kind: 'new', zh: '匯入 BGG／GeekGroup 收藏供搜尋。',
        en: 'Search games from imported BGG or GeekGroup collections.' },
      { kind: 'new', zh: '自動推薦地點、人數、玩家與顏色。',
        en: 'Automatic location, count, player and color suggestions.' },
      { kind: 'new', zh: '工具箱收納遊戲工具，可從計分板下方開啟。',
        en: 'Game tools in a toolbox below the scoreboard.' },
      { kind: 'new', zh: '目錄右下角可快速搜尋並開始計分。',
        en: 'Quick search at the library’s bottom right starts scoring.' },
      { kind: 'new', zh: '分享照片可隱藏玩家名稱。', en: 'Shared photos can hide player names.' },
    ],
  },
  // main: 5aa9d13..bfa3c46. V3 features are also described in the original introduction.
  {
    date: '2026-01-27',
    version: 'V3',
    items: [
      { kind: 'new', zh: '以實體計分紙照片當背景，劃分計分格。',
        en: 'Use a paper score-sheet photo as a background and mark its cells.' },
      { kind: 'new', zh: '公式支援排名與乘積累加，也可直接輸入總分。',
        en: 'Rank formulas, summed products and direct total entry.' },
      { kind: 'new', zh: '保存遊戲紀錄與地點。', en: 'Save game records with locations.' },
      { kind: 'new', zh: 'Google Drive 備份與還原。', en: 'Google Drive backup and restore.' },
      { kind: 'fixed', zh: '修正重複的新遊戲提示與清單標籤。',
        en: 'Fixed repeated new-game notices and list labels.' },
    ],
  },
  // main: dff89b8..5aa9d13. Storage fixes followed the initial V2 release.
  {
    date: '2025-12-27',
    items: [
      { kind: 'fixed', zh: '修正計分板存檔。', en: 'Fixed scoreboard saving.' },
    ],
  },
  // main: d0331e4..4db6bf1; the original introduction confirms V2 and 23 built-in boards.
  {
    date: '2025-12-21',
    version: 'V2',
    items: [
      { kind: 'new', zh: '分項累加可記多筆輸入，並撤回最後一筆。',
        en: 'Running totals keep multiple entries and undo the last.' },
      { kind: 'new', zh: '線性查表：可設定「超過幾個後，每多幾個加幾分」。',
        en: 'Linear lookups such as "after 3, every 2 more adds 5 points".' },
      { kind: 'new', zh: '快速按鈕可自訂標籤、數值、顏色及排列，並支援累加修正值。',
        en: 'Custom button labels, values, colors and layouts, plus additive modifiers.' },
      { kind: 'new', zh: '簡潔截圖隱藏單位與累加細項。', en: 'Simple captures hide units and entry details.' },
      { kind: 'improved', zh: '內建計分板增加到 23 款。', en: 'Built-in scoreboards increased to 23.' },
      { kind: 'fixed', zh: '修正 iOS 截圖下載與玩家改名。',
        en: 'Fixed iOS captures/downloads and player renaming.' },
    ],
  },
  {
    date: '2025-12-07',
    version: 'V1',
    items: [
      { kind: 'new', zh: '首次推出可安裝的桌遊計分板。',
        en: 'First release: an installable board game score pad.' },
      { kind: 'new', zh: '自訂數量、排名與勾選計分，支援倍率、查表與總分加總。',
        en: 'Custom count, rank or checkbox scoring, with multipliers, lookups and totals.' },
      { kind: 'new', zh: '內建桌遊計分板，並可分享自製計分板。',
        en: 'Built-in scoreboards and shareable custom boards.' },
      { kind: 'new', zh: '記住玩家名稱，下次開局一點即加入；截圖保存結果。',
        en: 'Player names are remembered for quick setup; save results as screenshots.' },
    ],
  },
];
