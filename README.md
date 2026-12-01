# ReelsTrip AI — Instagram Reels 自動匯入旅遊排程系統（全端串接指南）

本專案示範如何把 **Instagram 小飛機分享 Reels** 真正對接到你的旅遊排程網站。

## 系統架構流程
1. 使用者在 Instagram 看到喜歡的旅遊 Reels，點擊「小飛機分享」傳送給綁定的商業／創作者 IG 帳號。
2. Meta 伺服器即時發送 `POST /api/webhooks/instagram` 事件（包含 `ig_reel` 附件的 `url`、`title` 與 `reel_video_id`）。
3. 後端 `server.js` 驗證 `X-Hub-Signature-256` 後，呼叫 `services/reelAnalyzer.js`（Gemini API）將影片說明／字幕拆解成結構化「景點小卡」（含座標、區域、建議時段與停留時間）。
4. 景點小卡寫入資料庫並推播回前端網頁，使用者即可拖曳排入日期或透過 `services/itineraryRecommender.js` 依真實公里數推薦最佳安插日期。

## 快速啟動步驟

### 1. 設定 Meta Developer App
1. 前往 [Meta for Developers](https://developers.facebook.com/) 建立應用程式，新增 **Instagram** 產品。
2. 將你的目標 IG 帳號切換為 **專業帳號（商業或創作者）**，並完成帳號綁定與 `instagram_manage_messages` 權限授權。
3. 在 Webhooks 設定中訂閱 `messages` 欄位，Callback URL 填入：
   `https://<你的公開網域>/api/webhooks/instagram`（本機測試可用 `ngrok http 3000`）。
4. Verify Token 填入 `.env` 中的 `META_VERIFY_TOKEN`。

### 2. 安裝與執行
```bash
cp .env.example .env
# 填入 META_VERIFY_TOKEN, META_APP_SECRET, IG_ACCESS_TOKEN, GEMINI_API_KEY
npm install
npm start
```
