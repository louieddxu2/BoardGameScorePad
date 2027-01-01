# 多人計分的 Cloudflare 中繼

啟用備援時，房主同時註冊 PeerJS 與中繼。玩家先嘗試 WebRTC，遇到連線錯誤或 5 秒仍未連上時，再嘗試中繼。第一條完成雙向邀請驗證的連線負責傳分。連線中斷後會重新驗證。房主面板分開列出各路徑的裝置數，備援待命及驗證中的連線不計入人數。

每個新房間都會產生邀請金鑰。房主恢復缺少金鑰的舊房時會產生新邀請，玩家須更新至支援驗證的版本並重掃 QR Code。若裝置無法使用 Web Crypto，開房或加入會失敗。

房主仍負責確認分數。房主瀏覽器暫停時，新玩家可能無法加入。已加入玩家的未確認輸入會留在原裝置，待重連並取回玩家身分後再補送。關房後無法靠雲端還原對局。

## 本機驗證

在專案根目錄使用 Wrangler 4 啟動本機 Worker。

```powershell
wrangler dev --local --config multiplayer-relay/wrangler.jsonc --ip 127.0.0.1 --port 8797 --var ALLOWED_ORIGINS:http://localhost:5173
```

另一個 PowerShell 視窗可執行以下測試。一般 Vitest 使用記憶體內的 Workers 測試環境。設定測試變數時，連線測試改用實際的本機 WebSocket，略過依賴模擬時間及來源限制的案例。

```powershell
npx vitest run multiplayer-relay/room.test.js
$env:SCOREPAD_LOCAL_RELAY_TEST = '1'
npx vitest run multiplayer-relay/room.test.js
Remove-Item Env:SCOREPAD_LOCAL_RELAY_TEST
```

若要啟動前端，設定 `$env:VITE_MULTIPLAYER_RELAY_URL = 'ws://127.0.0.1:8797'` 後執行 `npm run dev`，使用 `http://localhost:5173` 開新房。

## 部署

1. 先在 Cloudflare 確認帳戶使用 Workers Free，並檢查同帳戶其他服務的用量。[Durable Objects 免費額度](https://developers.cloudflare.com/durable-objects/platform/pricing/)耗盡時，中繼可能失效。前端會繼續嘗試原有 WebRTC 連線。
2. 部署 `scorepad-room-relay` 時，列出正式站與兩個 V3test 網址。來源須包含通訊協定，省略路徑與結尾斜線。每次部署都要列出完整清單，遺漏的網站會連不上；設定檔的預設清單為空，會拒絕所有連線。
3. 中繼網址寫在 `.env.production`，正式站與 V3test 建置時都會讀取。建置環境若另外設定 `VITE_MULTIPLAYER_RELAY_URL`，以該設定為準；設成空值時只使用 WebRTC，仍會驗證邀請金鑰。

```powershell
wrangler deploy --config multiplayer-relay/wrangler.jsonc --var "ALLOWED_ORIGINS:https://board-game-score-pad.vercel.app,https://board-game-score-pad-v3test.vercel.app,https://board-game-score-pad-git-v3test-ddxu2s-projects.vercel.app"
```

## 安全及用量

- 玩家免登入。邀請連結等同加入權限，只分享給同桌玩家。每房的 AES-GCM 金鑰放在網址片段，加入時會從網址列移除。房主另持一組隨機憑證，經 WSS 驗證，不放入邀請。重連所需的憑證保留在裝置本機。請勿記錄邀請連結或 WebSocket 握手標頭。
- WebRTC 和中繼共用驗證流程。雙方以 HKDF 從邀請金鑰衍生該房間、該路徑專用的 HMAC 金鑰，用每次新產生的兩個隨機數與發送方角色驗證對方。驗證通過才會交換計分板資訊、玩家認領或分數。邀請驗證只確認雙方持有同一份邀請，無法識別玩家本人。
- Worker 只轉送加密封包。Durable Object 使用休眠 WebSocket 和連線附件，沒有寫入計分板、分數或金鑰的資料庫操作。服務商仍能看到來源 IP、連線時間及流量。
- 每個房間最多 32 台中繼玩家裝置，單一封包上限 1 MiB。Worker 限制握手頻率和每條連線的訊息量。來源檢查及限流無法完全防止外部程式消耗共用額度。

## 推算每日可用局數

用 `room.test.js` 的 40 KB 計分板在本機 Wrangler 實測，每台中繼玩家裝置從加入到認領共送入中繼 22 則訊息，結束另有 3 則。若有 N 台玩家走中繼，每次由中繼玩家修改分數會收到 1 則修改、1 則確認和 N−1 則同步訊息。由房主或直連玩家修改則只需 N 則。

以啟用中繼、房主與玩家都不重連、每局 H 小時、由中繼玩家改分 S 次來估算。

- [Workers](https://developers.cloudflare.com/workers/platform/pricing/) 每局計入 N+1 次 WebSocket 建連請求，包含房主待命。
- [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) 每局也計入 N+1 次建連，另按每 20 則傳入訊息折算一次請求。估計傳入訊息數為 `25N + S(N+1) + 360HN`，其中最後一項是每 20 秒一次的雙向加密心跳。
- 保守估算另加 `180H(N+1) + 15` 則由平台自動回應的保活訊息，包含房主結束後待命 5 分鐘。自動回應不增加計費執行時間。
- 例如 3 台中繼玩家、1 小時、100 次改分，保守估計每局約 118.5 次 Durable Objects 請求。每日 10 萬次約可支援 843 局。實際仍受有效執行時間、其他服務的用量、重連次數和計分板大小影響。
