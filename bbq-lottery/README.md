# 🇮🇸 冰島研究社・戶外烤肉即時同步抽獎系統

專為戶外烤肉活動打造的純靜態即時同步抽獎網頁系統（HTML / CSS / JavaScript + Firebase Realtime Database v10+ ESM CDN），無須自架後端伺服器、無須建置工具，可直接託管於 GitHub Pages 或 GitLab Pages。

- **觀眾端網址（參加者手機）**：https://guiterevent.github.io/IcelandGroup/bbq-lottery/
- **主持人控場端網址（手機操作）**：https://guiterevent.github.io/IcelandGroup/bbq-lottery/admin.html

> **💡 開箱即測「本機測試預覽模式」**
> 在尚未填入真實 Firebase 設定前，系統會自動以 `localStorage` + `BroadcastChannel` 模擬 Realtime Database。你可以在**同一部電腦或手機的同一個瀏覽器**同時開啟 `index.html` 與 `admin.html`（預設測試 PIN：`2026`），直接測試即時同步開獎、跳動動畫、全螢幕中獎閃爍、撒花、Web Audio 音效與震動！
> 當填入正式的 `firebaseConfig` 後，系統會自動切換為 Firebase Realtime Database 跨手機毫秒級同步。

---

## 1. 檔案結構

```text
bbq-lottery/
├── firebase-config.js   # Firebase v10+ ESM SDK 初始化、firebaseConfig、活動參數與資料同步層
├── index.html           # 觀眾端頁面（號碼記憶、音效解鎖、即時同步開獎、個人中獎強提醒）
├── admin.html           # 主持人控場頁面（PIN/Firebase 驗證、獎池設定、防誤觸抽獎、棄權重抽、清空重置）
└── README.md            # 本說明文件（JSON Schema、Firebase 建立步驟、安全規則與部署指南）
```

---

## 2. Firebase Realtime Database 資料結構（JSON Schema）

所有資料皆集中於根節點 `lottery`（可在 `firebase-config.js` 的 `EVENT_CONFIG.dbRootPath` 更改以區分不同場次）：

```json
{
  "lottery": {
    "meta": {
      "eventTitle": "冰島研究社・戶外烤肉抽獎",
      "padLength": 3,
      "updatedAt": 1735632000000
    },
    "state": {
      "status": "winner",
      "prizeName": "頭獎：冰島極光限定好禮",
      "currentNumber": "042",
      "drawId": "draw_1735632012345_k9p2a",
      "spinDurationMs": 2600,
      "spinStartedAt": 1735632009745,
      "drawnAt": 1735632012345,
      "remainingCount": 99,
      "totalPoolCount": 100,
      "padLength": 3,
      "displayMin": 1,
      "displayMax": 100,
      "previewSamples": ["001", "015", "028", "042", "077", "100"]
    },
    "pool": {
      "mode": "range",
      "rangeStart": 1,
      "rangeEnd": 100,
      "padLength": 3,
      "totalCount": 100,
      "originalNumbers": ["001", "002", "...", "100"],
      "remaining": ["001", "002", "...", "100"]
    },
    "history": {
      "draw_1735632012345_k9p2a": {
        "drawId": "draw_1735632012345_k9p2a",
        "round": 1,
        "prizeName": "頭獎：冰島極光限定好禮",
        "number": "042",
        "drawnAt": 1735632012345
      }
    }
  }
}
```

### 設計重點說明
- **觀眾端極輕量省流量**：`index.html` 只監聽 `lottery/state`、`lottery/history` 與 `.info/connected`，**不會下載整個 `lottery/pool`**，確保戶外 4G/5G 訊號不穩時也能百人毫秒級同步。
- **開獎原子寫入**：主持人開獎確認瞬間透過單次多路徑 `update()` 同時更新 `state`、`pool/remaining` 與 `history/{drawId}`，杜絕半套狀態與重複中獎。
- **智慧號碼比對**：純數字號碼會以數值語意比對（例如獎池為 `042`，參加者只輸入 `42` 依然能精準觸發個人中獎強提醒）。

---

## 3. Firebase 專案建立與串接步驟

Firebase 免費方案（Spark Plan）支援 **同時 100 人即時連線**（Realtime Database 免費額度為 100 同時連線數、10 GB/月下載量；若現場超過 100 支手機同時在線，可升級 Blaze 按量計費方案，一場 300 人烤肉活動花費通常低於台幣 5 元）。

### 步驟一：建立 Firebase 專案
1. 前往 [Firebase Console](https://console.firebase.google.com/) 並使用 Google 帳號登入。
2. 點選 **「新增專案（Add project）」**，輸入名稱（例如 `iceland-bbq-lottery`），Google Analytics 可關閉以加快建立。

### 步驟二：啟用 Realtime Database
1. 左側選單點選 **「Build（建構）」 → 「Realtime Database」**。
2. 點選 **「建立資料庫（Create Database）」**。
3. 地區強烈建議選擇 **`asia-southeast1`（新加坡）**，台灣戶外行動網路延遲最低。
4. 初始規則可先選「以鎖定模式啟動（Locked mode）」，稍後於步驟五貼上安全規則。

### 步驟三：註冊 Web App 並取得 `firebaseConfig`
1. 點選左上角齒輪 **「專案設定（Project settings）」** → 下方 **「你的應用程式」** → 點選 Web 圖示 **`</>`**。
2. 輸入應用程式暱稱（例如 `bbq-lottery-web`），無需勾選 Firebase Hosting，點選「註冊應用程式」。
3. 複製畫面顯示的 `firebaseConfig` 物件內容（確認包含 `databaseURL`；若沒出現請到 Realtime Database 頁面頂端複製 `https://xxxx-default-rtdb.asia-southeast1.firebasedatabase.app`）。

### 步驟四：貼入 `firebase-config.js`
開啟 [`firebase-config.js`](./firebase-config.js)，替換 `firebaseConfig` 與 `EVENT_CONFIG`：

```js
export const firebaseConfig = {
  apiKey: "AIzaSy...",
  authDomain: "iceland-bbq-lottery.firebaseapp.com",
  databaseURL: "https://iceland-bbq-lottery-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "iceland-bbq-lottery",
  storageBucket: "iceland-bbq-lottery.firebasedatabase.app",
  messagingSenderId: "1234567890",
  appId: "1:1234567890:web:abcdef..."
};
```

> **安全提醒**：`firebaseConfig` 本身設計為前端公開識別參數（並非機密金鑰），真正的資料安全由下方 **Realtime Database Rules** 把關！

---

## 4. Realtime Database 安全規則（Rules）設定範例

前往 Firebase Console → **Realtime Database** → **「規則（Rules）」** 分頁貼上以下任一方案並點選「發布（Publish）」。

### 方案 A（正式活動強烈推薦）：搭配 Firebase Authentication
僅允許主持人單一帳號寫入，所有參加者免登入即可即時讀取開獎畫面與歷史紀錄。

1. 在 Firebase Console → **Build → Authentication → Sign-in method**，啟用 **「電子郵件/密碼（Email/Password）」**。
2. 切換到 **「Users（使用者）」** 分頁，手動新增 **1 組主持人帳號**（例如 `host@icelandgroup.local` 與自訂強密碼），並記下該使用者的 **UID**。
3. 在 `firebase-config.js` 中將 `EVENT_CONFIG.adminAuthMode` 改為 `"firebase"`。
4. 在 Realtime Database Rules 貼上以下規則（把 `REPLACE_WITH_HOST_UID` 換成主持人 UID）：

```json
{
  "rules": {
    "lottery": {
      "meta": {
        ".read": true,
        ".write": "auth != null && auth.uid === 'REPLACE_WITH_HOST_UID'"
      },
      "state": {
        ".read": true,
        ".write": "auth != null && auth.uid === 'REPLACE_WITH_HOST_UID'",
        ".validate": "newData.hasChildren(['status']) && (newData.child('status').val() === 'idle' || newData.child('status').val() === 'spinning' || newData.child('status').val() === 'winner')"
      },
      "history": {
        ".read": true,
        ".write": "auth != null && auth.uid === 'REPLACE_WITH_HOST_UID'"
      },
      "pool": {
        ".read": "auth != null && auth.uid === 'REPLACE_WITH_HOST_UID'",
        ".write": "auth != null && auth.uid === 'REPLACE_WITH_HOST_UID'"
      }
    }
  }
}
```

### 方案 B（快速測試／當日限時 PIN 模式）：免設帳號但設定自動過期時間
若只使用 `adminAuthMode: "pin"`（前端 PIN 碼鎖），請務必設定**自動過期時間戳（毫秒）**，確保活動結束後自動鎖定寫入權限，且切勿將寫入權限長期設為 `true`：

```json
{
  "rules": {
    "lottery": {
      ".read": true,
      ".write": "now < 1798732800000"
    }
  }
}
```
> 提示：可在瀏覽器 Console 執行 `new Date('2026-12-31T23:59:59+08:00').getTime()` 取得指定截止時間的毫秒數。
> 若使用公開 GitHub Repo 並採 PIN 模式，建議修改 `EVENT_CONFIG.adminPinSha256`（改存 SHA-256 雜湊並清空 `adminPin`）避免明碼 PIN 直接出現在原始碼中。

---

## 5. 部署說明（GitHub Pages / GitLab Pages）

本系統完全無須 `npm install` 或建置步驟：

### GitHub Pages（本專案目前方式）
1. 將更新後的 `bbq-lottery/` 推送至 `main` 分支：
   ```bash
   git add bbq-lottery/
   git commit -m "feat(bbq-lottery): 更新戶外烤肉抽獎系統與 Firebase 設定"
   git push origin main
   ```
2. 等待 GitHub Pages 自動建置完成（約 30–60 秒），即可透過以下網址使用：
   - 觀眾端：`https://guiterevent.github.io/IcelandGroup/bbq-lottery/`
   - 主持人：`https://guiterevent.github.io/IcelandGroup/bbq-lottery/admin.html`

### GitLab Pages
於儲存庫根目錄新增 `.gitlab-ci.yml`，將 `bbq-lottery/` 複製到 `public/` 即可直接發佈。

---

## 6. 戶外活動現場實戰檢查清單

1. **測試音效與靜音鍵**：請主持人開場時引導大家輸入號碼並點擊畫面上的「🔊 測試音效」，提醒 **iPhone 使用者將側邊靜音開關撥回響鈴模式**。
2. **QR Code 導流**：將觀眾端網址（`https://guiterevent.github.io/IcelandGroup/bbq-lottery/`）做成短網址與大張 QR Code 貼在報到桌與烤肉區。
3. **主持人單手控場**：建議由 1 支手機專責開啟 `admin.html` 操作（勿由兩人同時按抽獎），若要同步投放到現場螢幕，可將另一台平板或筆電開 `index.html` 全螢幕顯示。
4. **棄權重抽處理**：抽中號碼若現場叫號無人領獎，按下「↩️ 撤銷上一筆中獎（棄權重抽）」並選「號碼不回獎池」，原獎項名稱會自動保留，可直接再按「開始抽獎」。
