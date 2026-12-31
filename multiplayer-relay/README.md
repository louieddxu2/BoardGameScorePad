# 多人計分的 Cloudflare 中繼

房主同時註冊 PeerJS 與中繼。玩家先嘗試 WebRTC，遇到連線錯誤或 5 秒仍未連上時，再嘗試中繼。第一條成功的連線負責傳分。連線中斷後會重新嘗試。房主面板分開列出各路徑的裝置數，備援待命不計入人數。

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

## 僅在 V3test 啟用

1. 先在 Cloudflare 確認帳戶使用 Workers Free，並檢查同帳戶其他服務的用量。[Durable Objects 免費額度](https://developers.cloudflare.com/durable-objects/platform/pricing/)耗盡時，中繼可能失效。前端會繼續嘗試原有 WebRTC 連線。
2. 獨立部署 `scorepad-room-relay`。將下例來源換成實際的 V3test 網站來源，包含通訊協定和必要的連接埠，省略路徑與結尾斜線。預設來源清單為空，所有連線都會被拒絕。
3. 僅在 V3test 前端建置環境設定 `VITE_MULTIPLAYER_RELAY_URL` 為部署後的 `wss://` 來源，重新建置。未設定時維持原有 WebRTC 模式。已開啟的舊房間沿用原設定。

```powershell
wrangler deploy --config multiplayer-relay/wrangler.jsonc --var ALLOWED_ORIGINS:https://v3test.example.com
```

## 安全及用量

- 玩家免登入。邀請連結等同加入權限，只分享給同桌玩家。每房的 AES-GCM 金鑰放在網址片段，加入時會從網址列移除。房主另持一組隨機憑證，經 WSS 驗證，不放入邀請。重連所需的憑證保留在裝置本機。請勿記錄邀請連結或 WebSocket 握手標頭。
- Worker 只轉送加密封包。Durable Object 使用休眠 WebSocket 和連線附件，沒有寫入計分板、分數或金鑰的資料庫操作。服務商仍能看到來源 IP、連線時間及流量。
- 每個房間最多 32 台中繼玩家裝置，單一封包上限 1 MiB。Worker 限制握手頻率和每條連線的訊息量。來源檢查及限流無法完全防止外部程式消耗共用額度。
