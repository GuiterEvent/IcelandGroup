# 冰島外籍遊客重大致命事故互動地圖（`iceland-safety-map`）建置計畫

本文件記錄 `IcelandGroup` 專案下獨立靜態子專案 `iceland-safety-map/` 的目錄結構、資料規格、自動化資料管線、前端設計與部署方式。

---

## 1. 既有 Repo 檢查與遵守規範

經檢查 `IcelandGroup`（`https://github.com/GuiterEvent/IcelandGroup.git`，分支 `main`）：

- **既有檔案**：`.gitignore`、`index.html`、`iceland_sun_time_lookup.html`、`line_join_tracker.html`、`data.enc.json`。目前 repo 內尚無既有 `.md` 規範文件。
- **部署架構**：純靜態網站，透過 GitHub Pages 直接自 repo 根目錄發佈至 `https://guiterevent.github.io/IcelandGroup/`，因此本子專案發佈路徑為 `https://guiterevent.github.io/IcelandGroup/iceland-safety-map/`。
  - 前端所有資源與資料讀取皆採用**相對路徑**（`./assets/style.css`、`./assets/app.js`、`./data/incidents.json`），無後端依賴。
- **`.gitignore` 規範**：已排除 `*.txt`、`raw_logs/`、`config.json`、`__pycache__/`、`.DS_Store`、`Thumbs.db`。本子專案不產生衝突檔名（例如不使用 `config.json` 或需追蹤的 `.txt`）。
- **視覺與社群一致性**：
  - 語系：`lang="zh-Hant"`（繁體中文）。
  - 主視覺色票：延續冰島研究社既有工具的極夜深藍風格（`#0b1120` 背景、`#1e293b` 卡片、`#0f172a` 內層底色、`#334155` 邊框、`#38bdf8` 冰藍強調色、`#10b981` 極光綠強調色），並同時提供地圖淺色／深色圖層切換。
  - 頁尾保留冰島研究社連結與社群資訊，並加入資料來源聲明與官方即時安全連結。
- **隔離與版本控制約束**：
  - 不修改 `IcelandGroup` 內任何既有檔案（包含根目錄 `index.html` 與 `.gitignore`）。
  - 不自動執行 `git commit` 或 `git push`。

---

## 2. 目錄結構

```text
iceland-safety-map/
├── PLAN.md
├── index.html
├── assets/
│   ├── style.css
│   └── app.js
├── data/
│   ├── incidents.json          # 前端讀取的最終統一資料（含 metadata 與 records）
│   ├── incidents_raw.csv       # 人工補充／審核用的主資料表（UTF-8 with BOM）
│   └── sources/
│       └── arcgis_raw.geojson  # ArcGIS Online 原始備份
└── scripts/
    ├── 01_fetch_arcgis.py      # 從 ArcGIS Online 抓取歷史資料
    └── 02_build_data.py        # 合併、轉換、去重、驗證座標與欄位並輸出 incidents.json
```

---

## 3. 統一資料欄位規格（Schema）

`data/incidents_raw.csv` 與 `data/incidents.json` 內的每一筆事故紀錄皆遵循以下 13 個欄位：

| 欄位 | 型別 | 說明 |
| :--- | :--- | :--- |
| `id` | string | 唯一識別碼（格式如 `YYYYMMDD-slug` 或日期加短雜湊） |
| `date` | string | 發生日期（`YYYY-MM-DD`，若僅知年月則標註 `YYYY-MM`，僅知年份則標註 `YYYY`） |
| `year` | integer | 西元年份（例如 `2013`–`2026`，供前端快速篩選） |
| `location_name` | string | 地點名稱（保留冰島文／英文原名，可附中文俗稱） |
| `lat` | float | 緯度（WGS84） |
| `lng` | float | 經度（WGS84） |
| `region` | string | 冰島分區：`南岸` / `黃金圈與西南` / `斯奈山與西部` / `西峽灣` / `北部` / `東部` / `高地` / `其他` |
| `category` | string | 事故類型：`溺水/海浪` / `車禍` / `墜落/失足` / `失溫/惡劣天候` / `飛航/冰河/其他` |
| `nationality` | string | 罹難者國籍（繁體中文國名，無法確認或未揭露者統一標示為 `未公開國籍`） |
| `summary_zh` | string | 繁體中文簡短摘要（1–2 句，客觀中性描述） |
| `source_title` | string | 原始新聞標題 |
| `source_url` | string | 原始新聞連結（RÚV、Vísir、mbl.is、Iceland Review 等） |
| `data_origin` | string | 資料來源標記：`arcgis_2022` 或 `manual_update` |
| `verified` | string | 人工核對狀態：`Y` 或 `N` |

### `data/incidents.json` 頂層結構

```json
{
  "metadata": {
    "generated_at": "ISO-8601 UTC timestamp",
    "min_year": 2015,
    "max_year": 2026,
    "data_year_range": { "min": 2015, "max": 2026 },
    "total_records": 0,
    "counts_by_origin": { "arcgis_2022": 0, "manual_update": 0 },
    "counts_by_category": {},
    "counts_by_region": {},
    "attribution": "原始歷史資料參考自 Kristján Hlynur Ingólfsson（ArcGIS Online, 2022），後續由社群人工補充與核對。",
    "disclaimer": "本圖資僅收錄公開媒體報導之外籍遊客重大致命事故案例，非冰島官方完整統計，僅供旅遊風險認知與行前安全參考。"
  },
  "records": []
}
```

---

## 4. Python 資料管線設計

為確保跨平台零依賴執行，兩支腳本皆僅使用 Python 3 標準函式庫（`urllib.request`、`json`、`csv`、`argparse`、`pathlib`、`datetime`、`hashlib`、`math`、`re`）。

### 4.1 `scripts/01_fetch_arcgis.py`
1. 呼叫 ArcGIS Item Metadata Endpoint：
   `https://www.arcgis.com/sharing/rest/content/items/7405ae891a054eb58a369aae5972d481?f=json`
2. 解析回應中的 `url`（FeatureServer URL），並自動偵測圖層索引與分頁支援（處理 `exceededTransferLimit` 以免漏抓超過上限的點位）。
3. 呼叫 `<FeatureServer>/0/query?where=1=1&outFields=*&outSR=4326&f=geojson` 抓取完整 GeoJSON。
4. 支援 `--dry-run`（僅查詢與印出摘要，不寫入檔案）及清楚的網路／HTTP／JSON 錯誤處理。
5. 將完整資料存至 `data/sources/arcgis_raw.geojson`，並在終端機印出：
   - 屬性欄位名稱與範例值
   - 總點位筆數與有效幾何筆數
   - 年份分布與時間範圍（特別檢視 2015–2022 資料完整性）

### 4.2 `scripts/02_build_data.py`
1. 讀取 `data/sources/arcgis_raw.geojson` 與 `data/incidents_raw.csv`（若 CSV 不存在，先建立含完整 13 欄表頭之 UTF-8 with BOM 範本檔，或同步輸出可供人工審核與擴充的主表）。
2. 根據實際抓取到的 ArcGIS 屬性欄位進行標準化對應：
   - 解析日期與年份，並依 `--min-year`（預設 `2013`）過濾。
   - 依關鍵字與屬性規則將原始事故類型映射至 5 大標準類別。
   - 依經緯度多邊形／地理邊界框與地名關鍵字，自動推斷冰島 8 大分區。
   - 產出客觀中性的繁體中文摘要（人工在 `incidents_raw.csv` 補充或修正的內容具最高優先權，不會被覆蓋）。
3. 合併與去重：
   - 優先保留 `incidents_raw.csv` 中已核對／人工維護之紀錄（依 `id`、正規化 `source_url`、或「同日期 + 座標距離 ≤ 5 km」進行重複偵測與合併）。
4. 座標與欄位驗證：
   - 檢查經緯度是否在冰島合理範圍（緯度 `63.0`–`67.0`、經度 `-25.0`–`-13.0`），若有異常僅輸出明確警告至終端機而不直接丟棄。
   - 檢查必填欄位、合法 `category` / `region` / `verified` 值。
5. 依日期降冪排序後輸出 `data/incidents.json`（含 `metadata` 統計與來源聲明）。

---

## 5. 前端架構與互動功能（純靜態 Leaflet.js）

### 5.1 外部依賴（CDN）
- **Leaflet 1.9.4**（CSS / JS，經由 cdnjs）
- **Leaflet.markercluster 1.5.3**（CSS / JS，經由 cdnjs）

### 5.2 版面配置與 RWD
- **桌面版**：左側固定寬度側邊控制／統計面板（可捲動與折疊）＋右側全視窗互動地圖；頂部精簡導覽列含標題、篩選筆數徽章、圖層切換、資訊／免責彈窗按鈕。
- **手機版（`< 900px`）**：地圖滿版顯示，底部／頂部浮動操作列提供「開啟篩選與統計」抽屜面板，可隨時展開或收合不遮擋地圖操作。

### 5.3 核心功能
1. **底圖切換**：
   - OpenStreetMap（預設）
   - Esri World Light Gray Canvas（淺色簡約，含地名疊層，免 API Key）
   - Esri World Dark Gray Canvas（深色極夜，含地名疊層，免 API Key）
2. **事故類型篩選**：5 類多選 Checkbox，各類搭配高對比專屬色標與圖示，並提供全選／重設按鈕。
3. **年份區間篩選（2013–2026）**：支援起始／結束年份雙向區間滑桿，並輔以快速年份多選按鈕／區間捷徑（如全部、2013–2017、2018–2022、2023–2026）。
4. **分區快速定位與篩選**：點擊 8 大分區標籤即可篩選並透過 `map.fitBounds()` 平滑縮放至該區點位或預設地理範圍；支援「全冰島」快速復位。
5. **熱區聚合（MarkerCluster）**：縮小時自動依事故數量分級顯示聚合圓點，放大後展開個別標記並支援同座標 spiderfy。
6. **即時統計面板**：隨篩選條件即時重算「符合事故總數」、「年份範圍摘要」與「各事故類型數量與佔比水平長條圖」（純 HTML/CSS 繪製，零額外圖表套件依賴）。
7. **點位 Popup**：清楚呈現發生日期、地點名稱、分區與事故類型彩色標籤、資料核對狀態、繁體中文摘要，以及「查看原始新聞」按鈕（`target="_blank" rel="noopener noreferrer"`）。
8. **頁尾與資訊／免責彈窗（About / Disclaimer）**：
   - 註明原始歷史資料來源：Kristján Hlynur Ingólfsson（ArcGIS Online, 2022）。
   - 聲明本專案僅收錄公開媒體報導案例，非官方完整統計。
   - 提供冰島官方即時安全與路況網站連結：[SafeTravel.is](https://safetravel.is) 與 [Umferdin.is](https://umferdin.is)。

---

## 6. 執行與驗證步驟

1. 建立並執行 `scripts/01_fetch_arcgis.py`（先 `--dry-run` 再實際寫入 `data/sources/arcgis_raw.geojson`），確認欄位名稱、總筆數與年份分布。
2. 依據實際欄位設計並執行 `scripts/02_build_data.py --min-year 2015`，產生 `data/incidents_raw.csv`（UTF-8 with BOM）與 `data/incidents.json`。
3. 開發 `index.html`、`assets/style.css` 與 `assets/app.js`。
4. 啟動本地 Python 靜態伺服器（`python -m http.server`）於瀏覽器開啟並實測資料載入、類型／年份／分區篩選、底圖切換、聚合展開、Popup 外連與免責彈窗，確認無 Console 錯誤與 RWD 正常。
