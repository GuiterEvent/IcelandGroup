# 冰島外籍遊客重大致命事故分布地圖（2013–2026）

純靜態互動地圖網頁，視覺化 2013 年至今冰島公開媒體報導之外籍遊客重大致命事故分布，隸屬「冰島研究社－吉特事件簿」工具集。

- **線上網址**：https://guiterevent.github.io/IcelandGroup/iceland-safety-map/ （短網址：https://pse.is/a3d2j9 ）
- **工具首頁**：https://guiterevent.github.io/IcelandGroup/

---

## 目錄結構

```text
iceland-safety-map/
├── README.md
├── index.html                  # 主頁面（Leaflet 1.9.4 + MarkerCluster 1.5.3）
├── assets/
│   ├── style.css               # 樣式與手機版 RWD 抽屜面板
│   └── app.js                  # 篩選、統計、國旗標籤、Esri/OSM 底圖切換
├── data/
│   ├── incidents.json          # 前端實際讀取之最終資料（由腳本產出，勿手改）
│   ├── incidents_raw.csv       # 人工補充／修正主資料表（UTF-8 with BOM）
│   └── sources/
│       └── arcgis_raw.geojson  # ArcGIS Online 原始歷史備份
└── scripts/
    ├── 01_fetch_arcgis.py      # 重新抓取 ArcGIS 歷史圖層（僅用 Python 標準函式庫）
    └── 02_build_data.py        # 合併 ArcGIS 與 CSV、去重驗證、輸出 incidents.json
```

---

## 日常維護與新增案例流程

1. **新增或修正紀錄**：直接編輯 `data/incidents_raw.csv`（請保持 **UTF-8 with BOM** 編碼，Excel 開啟才不會亂碼）。
   - **紀錄單位**：採 **1 點 ＝ 1 位罹難者**；若同起事故有多位罹難者，請分為多列並給不同 `id`（座標可微調錯開幾十公尺），共用相同 `source_url` 時前端 Popup 會自動提示同起多人事故。
   - **修正 ArcGIS 歷史資料**：填入與 `incidents.json` 相同的 `id` 即可覆寫該筆紀錄（例如補座標或改 `verified` 為 `Y`）。
2. **重新建置前端資料**（於 `iceland-safety-map/` 目錄執行，無需額外 `pip install`）：
   ```powershell
   python scripts/02_build_data.py
   ```
   - 預設納入 `2013`–`2026` 年（可用 `--min-year` / `--max-year` 調整）。
   - 若需重新抓 ArcGIS 原始檔，可先執行 `python scripts/01_fetch_arcgis.py`（支援 `--dry-run`）。
3. **本機預覽**（於 `IcelandGroup/` 根目錄啟動靜態伺服器）：
   ```powershell
   python -m http.server 8000 --bind 127.0.0.1
   ```
   開啟 `http://127.0.0.1:8000/iceland-safety-map/` 確認無誤後即可提交推送至 GitHub Pages。

---

## CSV / JSON 欄位規格（14 欄）

| 欄位 | 說明 |
| :--- | :--- |
| `id` | 唯一識別碼（建議格式：`YYYYMMDD-slug-01`） |
| `date` | 發生日期（`YYYY-MM-DD`，僅知年月填 `YYYY-MM`） |
| `year` | 西元年份整數（如 `2026`） |
| `location_name` | 地點名稱（保留冰島文／英文原名，可附中文俗稱） |
| `lat` / `lng` | WGS84 經緯度（腳本會檢查是否在冰島合理範圍 `lat 63–67`、`lng -25–-13`） |
| `region` | `南岸` / `黃金圈與西南` / `斯奈山與西部` / `西峽灣` / `北部` / `東部` / `高地` / `其他` |
| `category` | `溺水/海浪` / `車禍` / `墜落/失足` / `失溫/惡劣天候` / `飛航/冰河/其他` |
| `nationality` | 繁體中文國名（如 `美國`、`台灣`）；未揭露或無法確認統一填 `未公開國籍` |
| `summary_zh` | 繁體中文簡短摘要（1–2 句，客觀中性描述） |
| `source_title` | 原始新聞標題或出處 |
| `source_url` | 原始新聞連結（RÚV、Iceland Review、Iceland Monitor、mbl.is、Vísir 等） |
| `data_origin` | `arcgis_2022` 或 `manual_update` |
| `verified` | 是否已完成人工核對：`Y` 或 `N` |

---

## 資料來源與免責聲明

- **2013–2022 歷史基礎資料**：參考自 Kristján Hlynur Ingólfsson 公開建立於 ArcGIS Online 之圖層（2022 年更新，Item ID：`7405ae891a054eb58a369aae5972d481`）。
- **2023–2026 新增案例**：彙整自冰島公開媒體報導並經人工核對寫入 `data/incidents_raw.csv`。
- 本圖資僅收錄公開媒體與官方公開公告之案例，**非冰島官方完整統計**，僅供行前安全意識參考。
