# 拍照計分的設計與實驗

目標是只選一張照片和玩家，由目前對局的計分板決定要填哪些格。驗收以**整張照片指定的所有原始輸入都正確，且沒有改動其他格子**為準。只讀對部分欄位、要求確認，或碰巧算出相同總分，都不算通過。

## 從特定遊戲抽出共通步驟

| 參考實作 | 可重用的方法 | 本次採用的範圍 |
| --- | --- | --- |
| [Carcassonne](https://github.com/adrientruong/carcassonne) | 先擬合棋盤格線，再辨識版塊。遊戲規則能排除不可能的局面 | 讓模型回傳格子，程式檢查是否合法，再搜尋相連地形 |
| [Double Double Dominoes](https://github.com/hutanmihai/Double-Double-Dominoes) | 透視校正後，從已知格位擷取區域並比對樣板 | 一般計分板沒有固定視角和樣板。先以影像邊緣找區塊，所有局部圖都由原始照片產生 |
| [Harmonies](https://github.com/ducktapegirl/game-scorer) | 跨手機、照明的留一張測試會暴露固定色票的弱點 | 分色圖只輔助找輪廓，同時保留原圖，未用單一顏色直接判分 |
| [Tablescope 的 Light Speed 開發紀錄](https://tablescopegames.com/computer-vision-board-games-flawed-assumptions/) | 定位與辨識分開做，專門設計的記號能降低辨識難度 | 支援既有桌遊，不要求更換卡片、增加標記或讓玩家手動框選 |

這些做法的共同前提是知道照片裡哪些東西能證明分數。計分板能描述輸入形狀、單位和算式，卻未必說明該看桌上哪一區。例如同一張牌上的數字可能代表價格，也可能代表得分。對陌生遊戲先用欄名和輸入型態取證，穩定可辨的遊戲可以增加物件提示、庫存關係或格局解法。這些規則不能包含測試照片的答案或固定座標。

## 目前的流程

1. 在進行中的對局打開右上角分享選單，選「拍照計分」。拍照、選圖或使用本局照片，選玩家或所有人。按「自動填分」前不送出辨識請求。
2. [輸入規劃](../src/features/photo-scoring/scoreInputs.ts)依當前擴充、玩家權限與欄位類型建立清單。跳過隱藏及自動欄。多人局選單一玩家時會跳過共用欄。傳給模型的座位與欄位編號只在本次辨識有效。
3. [影像處理](../src/features/photo-scoring/photoViews.ts)先做低解析度邊緣分群，編號最多 20 個候選區。模型選區與方向。程式裁出高解析度細節，依物件附上分色圖或計分軌刻度。沒有可用的區塊時仍能選整張圖。
4. [讀取與核對](../src/features/photo-scoring/photoReadings.ts)分開取得兩組證據。局部圖可要求逐件中心點、軌道上兩個已知刻度及棋子位置、逐張牌值、成對因數或選項序號。複核看整張圖及放大圖，保留相鄰物件，不提供第一次的答案。回傳的一串分數須逐項吻合，重複值也須同次數。散落物件的中心點要從旋轉裁圖換回全圖，一對一比對，容許距離暫設為百分比座標中的 3 個單位。這是保守的啟發式檢查，還沒有跨裝置校準。相同模型仍可能兩次讀錯。
5. [計分板既有輸入與公式](../src/components/session/scoreInputUpdate.ts)負責算分。所有格子均吻合且原來都空白時才自動套用。部分成功時進入核對畫面，已有分數（含 0）或只有一份證據的候選格子須主動勾選。兩次有衝突、散落物件只有一組位置時保留原值。玩家、權限、照片、模式或要寫入的格子改變時拒絕舊結果。
6. [服務端](../api/_photoScoring.js)只呼叫 `gemini-2.5-flash-lite`，沿用原有 Turnstile 和圖片限制，不接受切換模型或自動升級。每次掃描計入既有 AI 使用次數，最多 12 個請求。傳送重新編碼的 JPEG、遊戲名、必要的欄位與選項、所選玩家名稱和顏色。整張照片可能仍有旁人或私人資訊。需原服務的 Gemini 與 Turnstile 設定。[Google 的模型說明](https://aistudio.google.com/docs/models/gemini-2.5-flash-lite)列有既有用戶的存取限制。

### 兩種可延伸的遊戲規則

- [觀察提示](../src/data/photoObservationGuides.ts)把棋子、牌值和既有的欄位對上。以 [Night at the Zoo 配件與設置](https://albi.cz/data/files/products/61335/1778504658-albi-night-at-the-zoo-rules.pdf#page=4)為例，可從回園區正面數狼，再從個人板上仍未回園的狼反推。看不清剩餘棋子時不可直接填滿庫存。[羊駝山谷的結算](https://www.lookout-spiele.de/upload/en_llamaland.html_LlamaLand_Regeln_EN_WEB.pdf#page=7)還需要檢查目標卡條件，單看玩家標記可能多算分。
- [多米諾王國解法](../src/features/photo-scoring/territories.ts)僅對符合內建欄位的 BGG 204583 啟用。用原圖與旋轉 180° 的照片各讀一次 5 × 5，反轉後逐格核對。檢查唯一城堡、連通性和非空格能否成對鋪放。按[規則](https://blueorangegames.eu/wp-content/uploads/2020/04/Kingdomino-Free-Sample-EN.pdf#page=2)只連接上下左右相同地形，每區分別交付面積和皇冠數。7 × 7、難以決定邊界的殘局，以及自訂欄位都不能直接套用這個解法。

## Luna 6 Max 實驗

按需求以 Luna 6 Max 在隔離的上下文讀圖，模型看不到參考答案。未呼叫 Google 辨識，API 測試使用模擬回覆。以下包含開發期間調整提示與視角的試驗，沒有保留獨立測試集。兩張合成圖和兩張既有實拍照不足以估算一般使用時的準確率。

| 案例 | 實際觀察 | 是否整張完成 |
| --- | --- | --- |
| [Harbor 合成圖](photo-scoring/harbor.jpg)與[計分板](photo-scoring/harbor.json) | 兩位玩家的箱子數、三張牌與等級都讀對。以讀值重播，Mia 得 4 × 2 + 8 + 1 + 6 + 3 = 26，Noah 得 7 × 2 + 4 + 4 + 9 + 6 = 37 | 6 格通過 |
| [地形合成圖](photo-scoring/kingdom.jpg)與[內建板設定](photo-scoring/kingdom.json) | 圖上有英文地形字樣。兩方向各 25 格相符，套用內建計分板得到 4 + 5 + 2 + 4 + 5 + 6 + 10 + 5 = 41 | 8 格通過 |
| Night at the Zoo 實拍，右下紅色玩家 | 過去多次漏掉第 3 隻狼。這次局部圖及分色圖辨認出 3 隻狼和 3 隻獵豹，但把蝴蝶拆成 5 件，超過庫存而拒收。直線刻度法曾把轉角附近的 17 讀成 19。全圖無法確認剩餘動物與每隻蝴蝶的花粉。依舊測試答案及[動物分數規則](https://albi.cz/data/files/products/61335/1778504658-albi-night-at-the-zoo-rules.pdf#page=11)，不含花粉的小計為 78 | 未完成 |
| 羊駝山谷實拍，右下深藍玩家 | 局部讀出 8 張牌合計 79，初版全景只讀出 6 張。以選定的放大圖複核可讀對 8 張。作物在分步試驗有 3 和 4 的分歧。高度及目標達成狀態仍不明 | 未完成 |

兩次合成圖試驗是在開發過程中分階段盲讀，再用相同的數值重播程式流程。真實照片沿用先前的測試欄位重建計分板。版本庫只收錄合成範例，沒有加入私人照片、裁圖或玩家資料。

### 為什麼把物件位置拆出來驗證

以羊駝山谷的舊照從定位開始盲測。第一次定位把作物選到公共供應區，局部讀取回傳未知。全圖曾把兩塊綠色地形當成作物，也曾在同時要求座標時漏掉一整疊牌，只讀到 4 張。不能把「指定正確裁圖後讀得出來」當作整張照片自動成功。

最後版本把定位、讀取與全圖複核分開，散落物件只有兩次數量都讀到且吻合才另做位置驗證。用完全相同提示和影像的盲讀回覆重播，只有羊駝牌的 8 個數值一致，合計 79。作物、硬幣及目標都保留空白，整局不自動寫入。這一例未進入獨立的座標請求，該步驟用模擬回覆測過相符位置、不同位置與旋轉座標。

## 如何重跑

一般測試用 `npx vitest run src/features/photo-scoring api/photoScoring.test.js`，涵蓋盲讀數字的重播、欄位驗證、非同步寫入、API 限制及使用者操作。要重新做視覺盲測，可在專案根目錄執行以下 PowerShell 指令。繪圖套件只安裝在 Git 忽略的實驗目錄。

```powershell
npm install --no-audit --no-fund --ignore-scripts --no-save --prefix scratch/photo-test.local @napi-rs/canvas@1.2.1
New-Item -ItemType Directory -Force scratch/photo-test.local/harbor | Out-Null
Copy-Item docs/photo-scoring/harbor.jpg scratch/photo-test.local/harbor/input.jpg
Copy-Item docs/photo-scoring/harbor.json scratch/photo-test.local/harbor/case.json
node scripts/photo-score-trial.mjs harbor
```

[離線工具](../scripts/photo-score-trial.mjs)會輸出下一個請求資料夾和回覆檔名，不會呼叫外部 AI。每一步只把該資料夾的 `prompt.json` 和依序編號的 JPEG 提供給全新上下文的 Luna 6 Max。將它的 JSON 原樣存到指定位置，重跑最後一行，直到出現 `filled` 和各欄狀態。提示或 JPEG 改變會產生新的雜湊，防止誤用舊回覆。把指令中的 `harbor` 換成 `kingdom` 即可跑第二組。

後續評估要用未參與開發的照片，把「整張自動完成且完全正確」、「有自動填錯的格子」和「需要人工核對」分開統計。同一局換手機、光源、角度或玩家座位的照片應整組保留做測試。若不同的遊戲狀態在同一角度拍出來完全相同，例如另一面藏著分數，單張圖就無法判定這一格。
