(() => {
  "use strict";

  // =========================================================================
  // Constants & Configuration
  // =========================================================================

  const DATA_URL = "./data/incidents.json";
  const UNKNOWN_NATIONALITY = "未公開國籍";
  const MIN_YEAR = 2013;
  const MAX_YEAR = 2026;

  // ISO 3166-1 alpha-2 codes + emoji fallbacks for crisp flags across Windows, macOS, and mobile
  const NATIONALITY_FLAGS = {
    "美國": { iso: "us", emoji: "🇺🇸" },
    "中國": { iso: "cn", emoji: "🇨🇳" },
    "德國": { iso: "de", emoji: "🇩🇪" },
    "加拿大": { iso: "ca", emoji: "🇨🇦" },
    "波蘭": { iso: "pl", emoji: "🇵🇱" },
    "英國": { iso: "gb", emoji: "🇬🇧" },
    "印度": { iso: "in", emoji: "🇮🇳" },
    "法國": { iso: "fr", emoji: "🇫🇷" },
    "以色列": { iso: "il", emoji: "🇮🇱" },
    "喬治亞": { iso: "ge", emoji: "🇬🇪" },
    "拉脫維亞": { iso: "lv", emoji: "🇱🇻" },
    "斯洛維尼亞": { iso: "si", emoji: "🇸🇮" },
    "日本": { iso: "jp", emoji: "🇯🇵" },
    "比利時": { iso: "be", emoji: "🇧🇪" },
    "澳洲": { iso: "au", emoji: "🇦🇺" },
    "瑞士": { iso: "ch", emoji: "🇨🇭" },
    "羅馬尼亞": { iso: "ro", emoji: "🇷🇴" },
    "義大利": { iso: "it", emoji: "🇮🇹" },
    "荷蘭": { iso: "nl", emoji: "🇳🇱" },
    "西班牙": { iso: "es", emoji: "🇪🇸" },
    "台灣": { iso: "tw", emoji: "🇹🇼" },
    "韓國": { iso: "kr", emoji: "🇰🇷" },
    "奧地利": { iso: "at", emoji: "🇦🇹" },
    "挪威": { iso: "no", emoji: "🇳🇴" },
    "瑞典": { iso: "se", emoji: "🇸🇪" },
    "丹麥": { iso: "dk", emoji: "🇩🇰" },
    "芬蘭": { iso: "fi", emoji: "🇫🇮" },
    "捷克": { iso: "cz", emoji: "🇨🇿" },
    "紐西蘭": { iso: "nz", emoji: "🇳🇿" },
    "新加坡": { iso: "sg", emoji: "🇸🇬" },
    "香港": { iso: "hk", emoji: "🇭🇰" },
    "馬來西亞": { iso: "my", emoji: "🇲🇾" },
    "愛爾蘭": { iso: "ie", emoji: "🇮🇪" },
    "葡萄牙": { iso: "pt", emoji: "🇵🇹" },
    "俄羅斯": { iso: "ru", emoji: "🇷🇺" },
    "烏克蘭": { iso: "ua", emoji: "🇺🇦" },
  };
  const ICELAND_BOUNDS = [
    [63.25, -24.6],
    [66.6, -13.4],
  ];

  const CATEGORY_CONFIG = {
    "溺水/海浪": { color: "#0ea5e9", icon: "🌊", shortLabel: "溺水/海浪" },
    "車禍": { color: "#ef4444", icon: "🚗", shortLabel: "車禍" },
    "墜落/失足": { color: "#f59e0b", icon: "⛰️", shortLabel: "墜落/失足" },
    "失溫/惡劣天候": { color: "#a855f7", icon: "❄️", shortLabel: "失溫/天候" },
    "飛航/冰河/其他": { color: "#10b981", icon: "🧭", shortLabel: "飛航/冰河/其他" },
  };
  const CATEGORY_ORDER = Object.keys(CATEGORY_CONFIG);

  const REGION_ORDER = [
    "南岸",
    "黃金圈與西南",
    "斯奈山與西部",
    "西峽灣",
    "北部",
    "東部",
    "高地",
    "其他",
  ];

  // Fallback geographic bounds per region when 0 points exist in the current filter
  const REGION_FALLBACK_BOUNDS = {
    "南岸": [[63.35, -20.25], [64.38, -15.0]],
    "黃金圈與西南": [[63.80, -22.75], [64.38, -19.95]],
    "斯奈山與西部": [[64.38, -24.05], [65.25, -20.85]],
    "西峽灣": [[65.35, -24.60], [66.50, -21.05]],
    "北部": [[65.30, -21.00], [66.55, -15.40]],
    "東部": [[64.45, -15.55], [65.75, -13.45]],
    "高地": [[63.65, -20.85], [65.25, -16.10]],
    "其他": ICELAND_BOUNDS,
  };

  const BASEMAPS = {
    osm: {
      name: "OpenStreetMap",
      layers: [
        {
          url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
          options: {
            maxZoom: 18,
            attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
          },
        },
      ],
    },
    light: {
      name: "Esri Light Gray Canvas",
      layers: [
        {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
          options: {
            maxNativeZoom: 16,
            maxZoom: 18,
            zIndex: 1,
            attribution: 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a> — Esri, HERE, Garmin, OpenStreetMap',
          },
        },
        {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
          options: {
            maxNativeZoom: 16,
            maxZoom: 18,
            zIndex: 2,
          },
        },
      ],
    },
    dark: {
      name: "Esri Dark Gray Canvas",
      layers: [
        {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
          options: {
            maxNativeZoom: 16,
            maxZoom: 18,
            zIndex: 1,
            attribution: 'Tiles &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a> — Esri, HERE, Garmin, OpenStreetMap',
          },
        },
        {
          url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
          options: {
            maxNativeZoom: 16,
            maxZoom: 18,
            zIndex: 2,
          },
        },
      ],
    },
  };

  // =========================================================================
  // Application State
  // =========================================================================

  const state = {
    allRecords: [],
    metadata: null,
    allNationalities: [],
    sharedUrlCounts: new Map(),
    selectedCategories: new Set(CATEGORY_ORDER),
    selectedYears: new Set(rangeYears(MIN_YEAR, MAX_YEAR)),
    selectedRegion: "ALL",
    selectedNationalities: new Set(), // empty Set === ALL nationalities
    activeBasemapKey: "osm",
  };

  let map = null;
  let activeTileLayer = null;
  let clusterGroup = null;

  // =========================================================================
  // DOM References
  // =========================================================================

  const dom = {
    workspace: document.querySelector(".workspace"),
    headerCountValue: document.getElementById("headerCountValue"),
    statFilteredCount: document.getElementById("statFilteredCount"),
    statTotalCount: document.getElementById("statTotalCount"),
    statYearRangeText: document.getElementById("statYearRangeText"),
    unmappedNotice: document.getElementById("unmappedNotice"),
    categoryBarChart: document.getElementById("categoryBarChart"),
    categoryFilterList: document.getElementById("categoryFilterList"),
    selectAllCategoriesBtn: document.getElementById("selectAllCategoriesBtn"),
    clearCategoriesBtn: document.getElementById("clearCategoriesBtn"),
    yearStartSlider: document.getElementById("yearStartSlider"),
    yearEndSlider: document.getElementById("yearEndSlider"),
    yearRangeFill: document.getElementById("yearRangeFill"),
    yearSelectionLabel: document.getElementById("yearSelectionLabel"),
    yearChipsContainer: document.getElementById("yearChipsContainer"),
    dataCoverageHint: document.getElementById("dataCoverageHint"),
    regionFilterGrid: document.getElementById("regionFilterGrid"),
    fitIcelandBtn: document.getElementById("fitIcelandBtn"),
    nationalitySelect: document.getElementById("nationalitySelect"),
    nationalitySelectionLabel: document.getElementById("nationalitySelectionLabel"),
    nationalityChipsContainer: document.getElementById("nationalityChipsContainer"),
    selectAllNationalitiesBtn: document.getElementById("selectAllNationalitiesBtn"),
    excludeUnknownNationalityBtn: document.getElementById("excludeUnknownNationalityBtn"),
    resetAllFiltersBtn: document.getElementById("resetAllFiltersBtn"),
    mapLegend: document.getElementById("mapLegend"),
    mapStatusOverlay: document.getElementById("mapStatusOverlay"),
    mapStatusCard: document.getElementById("mapStatusCard"),
    mapStatusText: document.getElementById("mapStatusText"),
    footerUpdatedAt: document.getElementById("footerUpdatedAt"),
    modalDataSummary: document.getElementById("modalDataSummary"),
    aboutModal: document.getElementById("aboutModal"),
    openAboutBtn: document.getElementById("openAboutBtn"),
    footerAboutBtn: document.getElementById("footerAboutBtn"),
    closeAboutModalBtn: document.getElementById("closeAboutModalBtn"),
    confirmAboutModalBtn: document.getElementById("confirmAboutModalBtn"),
    mobileDrawerToggle: document.getElementById("mobileDrawerToggle"),
    closeDrawerBtn: document.getElementById("closeDrawerBtn"),
    drawerBackdrop: document.getElementById("drawerBackdrop"),
    desktopSidebarToggle: document.getElementById("desktopSidebarToggle"),
    desktopSidebarToggleIcon: document.getElementById("desktopSidebarToggleIcon"),
  };

  // =========================================================================
  // Utility Helpers
  // =========================================================================

  function rangeYears(start, end) {
    const arr = [];
    for (let y = start; y <= end; y += 1) arr.push(y);
    return arr;
  }

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSafeHttpUrl(url) {
    if (!url || typeof url !== "string") return false;
    return /^https?:\/\//i.test(url.trim());
  }

  function normalizeSourceUrl(url) {
    if (!url || typeof url !== "string") return "";
    return url
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\/(www\.)?/, "")
      .replace(/\/+$/, "");
  }

  function getNationalityEmoji(nat) {
    if (!nat || nat === UNKNOWN_NATIONALITY) return "🌐";
    const meta = NATIONALITY_FLAGS[nat];
    return meta ? meta.emoji : "🏳️";
  }

  function renderNationalityFlagHtml(nat) {
    if (!nat || nat === UNKNOWN_NATIONALITY) {
      return '<span class="nat-flag-globe" aria-hidden="true">🌐</span>';
    }
    const meta = NATIONALITY_FLAGS[nat];
    if (!meta) {
      return '<span class="nat-flag-globe" aria-hidden="true">🏳️</span>';
    }
    const iso = meta.iso;
    const emoji = meta.emoji;
    return `<img class="nat-flag" src="https://flagcdn.com/w40/${iso}.png" srcset="https://flagcdn.com/w80/${iso}.png 2x" alt="" loading="lazy" data-fallback-emoji="${emoji}">`;
  }

  function hasValidCoordinates(rec) {
    return (
      typeof rec.lat === "number" &&
      typeof rec.lng === "number" &&
      Number.isFinite(rec.lat) &&
      Number.isFinite(rec.lng)
    );
  }

  function formatYearSelection(yearSet) {
    const sorted = Array.from(yearSet).sort((a, b) => a - b);
    if (sorted.length === 0) return "未選年份";
    if (sorted.length === 1) return `${sorted[0]}`;
    const isContiguous = sorted[sorted.length - 1] - sorted[0] + 1 === sorted.length;
    if (isContiguous) {
      return `${sorted[0]}–${sorted[sorted.length - 1]}`;
    }
    if (sorted.length <= 3) {
      return sorted.join("、");
    }
    return `已選 ${sorted.length} 年`;
  }

  function formatIsoTimestamp(isoStr) {
    if (!isoStr) return "未知";
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return isoStr;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const min = String(d.getMinutes()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
  }

  // =========================================================================
  // Map Initialization
  // =========================================================================

  function initMap() {
    map = L.map("map", {
      center: [64.96, -18.85],
      zoom: 7,
      minZoom: 5,
      maxZoom: 18,
      zoomControl: false,
    });

    L.control.zoom({ position: "topright" }).addTo(map);
    L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);

    switchBasemap(state.activeBasemapKey);

    clusterGroup = L.markerClusterGroup({
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      spiderfyDistanceMultiplier: 1.35,
      maxClusterRadius: 46,
      disableClusteringAtZoom: 13,
      iconCreateFunction: (cluster) => {
        const count = cluster.getChildCount();
        let sizeClass = "safety-cluster-sm";
        let dim = 34;
        if (count >= 15) {
          sizeClass = "safety-cluster-lg";
          dim = 50;
        } else if (count >= 6) {
          sizeClass = "safety-cluster-md";
          dim = 42;
        }
        return L.divIcon({
          html: `<div class="safety-cluster-bubble ${sizeClass}">${count}</div>`,
          className: "safety-cluster",
          iconSize: [dim, dim],
        });
      },
    });

    map.addLayer(clusterGroup);
    map.fitBounds(ICELAND_BOUNDS, { padding: [24, 24] });
  }

  function switchBasemap(key) {
    const cfg = BASEMAPS[key] || BASEMAPS.osm;
    state.activeBasemapKey = key;
    if (activeTileLayer && map) {
      map.removeLayer(activeTileLayer);
    }
    const tileLayers = cfg.layers.map((layerDef) => L.tileLayer(layerDef.url, layerDef.options));
    activeTileLayer = tileLayers.length === 1 ? tileLayers[0] : L.layerGroup(tileLayers);
    activeTileLayer.addTo(map);

    document.querySelectorAll(".basemap-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.basemap === key);
    });
  }

  function createIncidentIcon(category) {
    const cfg = CATEGORY_CONFIG[category] || CATEGORY_CONFIG["飛航/冰河/其他"];
    return L.divIcon({
      className: "incident-marker-wrapper",
      html: `<div class="incident-pin" style="background:${cfg.color};" title="${escapeHtml(category)}">${cfg.icon}</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
      popupAnchor: [0, -14],
    });
  }

  function buildPopupHtml(rec) {
    const cfg = CATEGORY_CONFIG[rec.category] || CATEGORY_CONFIG["飛航/冰河/其他"];
    const originText = rec.data_origin === "manual_update" ? "社群補充" : "ArcGIS 2022";
    const verifiedText = rec.verified === "Y" ? "已核對" : "待核對";
    const safeUrl = isSafeHttpUrl(rec.source_url) ? rec.source_url.trim() : "";

    const actionHtml = safeUrl
      ? `<a class="popup-news-btn" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">查看原始新聞 ↗</a>`
      : `<span class="popup-no-link">原始資料未附新聞連結</span>`;

    const sourceTitleHtml = rec.source_title
      ? `<div class="popup-source-title">出處：${escapeHtml(rec.source_title)}</div>`
      : "";

    const coordsText = hasValidCoordinates(rec)
      ? `${rec.lat.toFixed(4)}, ${rec.lng.toFixed(4)}`
      : "座標未提供";

    const normUrl = normalizeSourceUrl(rec.source_url);
    const sameIncidentCount = normUrl ? (state.sharedUrlCounts.get(normUrl) || 1) : 1;
    const multiNoteHtml = sameIncidentCount > 1
      ? `<div class="popup-multi-note">👥 同起多人事故：此事件共 ${sameIncidentCount} 位外籍遊客罹難（1 點代表 1 位罹難者，鄰近標記為同事件其他罹難者）。</div>`
      : "";

    const natText = rec.nationality || UNKNOWN_NATIONALITY;
    const natUnknownClass = natText === UNKNOWN_NATIONALITY ? " is-unknown" : "";
    const natFlagHtml = renderNationalityFlagHtml(natText);

    return `
      <div class="popup-card">
        <div class="popup-badges">
          <span class="popup-cat-badge" style="background:${cfg.color};">${cfg.icon} ${escapeHtml(rec.category)}</span>
          <span class="popup-region-badge">${escapeHtml(rec.region)}</span>
          <span class="popup-nat-badge${natUnknownClass}">${natFlagHtml}<span>${escapeHtml(natText)}</span></span>
        </div>
        <h3 class="popup-title">${escapeHtml(rec.location_name)}</h3>
        <div class="popup-meta-row">
          <span>📅 ${escapeHtml(rec.date)}</span>
          <span>📍 ${escapeHtml(coordsText)}</span>
        </div>
        <p class="popup-summary">${escapeHtml(rec.summary_zh || "暫無中文摘要。")}</p>
        ${multiNoteHtml}
        ${sourceTitleHtml}
        <div class="popup-footer">
          ${actionHtml}
          <span class="popup-origin-tag">${escapeHtml(originText)} · ${escapeHtml(verifiedText)}</span>
        </div>
      </div>
    `;
  }

  // =========================================================================
  // Filtering & Derived Counts
  // =========================================================================

  function getFilteredRecords(options = {}) {
    const ignoreCategory = Boolean(options.ignoreCategory);
    const ignoreRegion = Boolean(options.ignoreRegion);
    const ignoreYear = Boolean(options.ignoreYear);
    const ignoreNationality = Boolean(options.ignoreNationality);

    return state.allRecords.filter((rec) => {
      if (!ignoreCategory && !state.selectedCategories.has(rec.category)) {
        return false;
      }
      if (!ignoreYear && !state.selectedYears.has(rec.year)) {
        return false;
      }
      if (!ignoreRegion && state.selectedRegion !== "ALL" && rec.region !== state.selectedRegion) {
        return false;
      }
      if (!ignoreNationality && state.selectedNationalities.size > 0) {
        const nat = rec.nationality || UNKNOWN_NATIONALITY;
        if (!state.selectedNationalities.has(nat)) {
          return false;
        }
      }
      return true;
    });
  }

  // =========================================================================
  // Render UI Controls & Map Markers
  // =========================================================================

  function renderLegend() {
    const rows = CATEGORY_ORDER.map((cat) => {
      const cfg = CATEGORY_CONFIG[cat];
      return `
        <div class="legend-row">
          <span class="legend-dot" style="background:${cfg.color};"></span>
          <span>${escapeHtml(cat)}</span>
        </div>
      `;
    }).join("");
    dom.mapLegend.innerHTML = `<div class="legend-title">事故類型圖例</div>${rows}<div class="legend-unit-note">每 1 點 ＝ 1 位罹難者</div>`;
  }

  function renderCategoryFilters() {
    const baseRecords = getFilteredRecords({ ignoreCategory: true });
    const counts = {};
    CATEGORY_ORDER.forEach((cat) => { counts[cat] = 0; });
    baseRecords.forEach((rec) => {
      if (counts[rec.category] !== undefined) counts[rec.category] += 1;
    });

    dom.categoryFilterList.innerHTML = CATEGORY_ORDER.map((cat) => {
      const cfg = CATEGORY_CONFIG[cat];
      const checked = state.selectedCategories.has(cat);
      return `
        <label class="category-item ${checked ? "" : "unchecked"}">
          <span class="category-left">
            <input type="checkbox" data-category="${escapeHtml(cat)}" ${checked ? "checked" : ""}>
            <span class="cat-swatch" style="background:${cfg.color};" aria-hidden="true">${cfg.icon}</span>
            <span class="cat-name">${escapeHtml(cat)}</span>
          </span>
          <span class="cat-count">${counts[cat]}</span>
        </label>
      `;
    }).join("");
  }

  function syncYearSliderVisuals() {
    const sorted = Array.from(state.selectedYears).sort((a, b) => a - b);
    const start = sorted.length ? sorted[0] : MIN_YEAR;
    const end = sorted.length ? sorted[sorted.length - 1] : MAX_YEAR;

    dom.yearStartSlider.value = String(start);
    dom.yearEndSlider.value = String(end);

    const span = MAX_YEAR - MIN_YEAR;
    const leftPct = ((start - MIN_YEAR) / span) * 100;
    const rightPct = ((MAX_YEAR - end) / span) * 100;
    dom.yearRangeFill.style.left = `${leftPct}%`;
    dom.yearRangeFill.style.right = `${rightPct}%`;

    dom.yearSelectionLabel.textContent = formatYearSelection(state.selectedYears);
  }

  function renderYearChips() {
    const baseRecords = getFilteredRecords({ ignoreYear: true });
    const countsByYear = {};
    const totalByYear = {};
    rangeYears(MIN_YEAR, MAX_YEAR).forEach((y) => {
      countsByYear[y] = 0;
      totalByYear[y] = 0;
    });
    baseRecords.forEach((rec) => {
      if (countsByYear[rec.year] !== undefined) countsByYear[rec.year] += 1;
    });
    state.allRecords.forEach((rec) => {
      if (totalByYear[rec.year] !== undefined) totalByYear[rec.year] += 1;
    });

    dom.yearChipsContainer.innerHTML = rangeYears(MIN_YEAR, MAX_YEAR).map((year) => {
      const isActive = state.selectedYears.has(year);
      const isEmptyDataset = totalByYear[year] === 0;
      return `
        <button
          type="button"
          class="year-chip ${isActive ? "active" : ""} ${isEmptyDataset ? "empty-year" : ""}"
          data-year="${year}"
          aria-pressed="${isActive}"
          title="${year} 年（符合其他條件共 ${countsByYear[year]} 位）"
        >
          <span class="yc-year">${year}</span>
          <span class="yc-count">${countsByYear[year]} 位</span>
        </button>
      `;
    }).join("");

    syncYearSliderVisuals();
  }

  function renderRegionFilters() {
    const baseRecords = getFilteredRecords({ ignoreRegion: true });
    const counts = {};
    REGION_ORDER.forEach((r) => { counts[r] = 0; });
    baseRecords.forEach((rec) => {
      if (counts[rec.region] !== undefined) counts[rec.region] += 1;
    });

    const allBtn = `
      <button
        type="button"
        class="region-btn region-all ${state.selectedRegion === "ALL" ? "active" : ""}"
        data-region="ALL"
        aria-pressed="${state.selectedRegion === "ALL"}"
      >
        <span>🗺️ 全冰島（全部區域）</span>
        <span class="region-count">${baseRecords.length}</span>
      </button>
    `;

    const regionBtns = REGION_ORDER.map((region) => {
      const active = state.selectedRegion === region;
      return `
        <button
          type="button"
          class="region-btn ${active ? "active" : ""}"
          data-region="${escapeHtml(region)}"
          aria-pressed="${active}"
        >
          <span>${escapeHtml(region)}</span>
          <span class="region-count">${counts[region]}</span>
        </button>
      `;
    }).join("");

    dom.regionFilterGrid.innerHTML = allBtn + regionBtns;
  }

  function formatNationalitySelection() {
    const sel = state.selectedNationalities;
    if (sel.size === 0) return "全部國籍";
    const knownCount = state.allNationalities.filter((n) => n !== UNKNOWN_NATIONALITY).length;
    if (sel.size === knownCount && !sel.has(UNKNOWN_NATIONALITY)) {
      return "已公開國籍";
    }
    if (sel.size === 1) {
      return Array.from(sel)[0];
    }
    return `已選 ${sel.size} 國`;
  }

  function renderNationalityFilters() {
    const baseRecords = getFilteredRecords({ ignoreNationality: true });
    const counts = {};
    state.allNationalities.forEach((n) => { counts[n] = 0; });
    baseRecords.forEach((rec) => {
      const nat = rec.nationality || UNKNOWN_NATIONALITY;
      counts[nat] = (counts[nat] || 0) + 1;
    });

    // Update quick dropdown
    const singleSelected =
      state.selectedNationalities.size === 1 ? Array.from(state.selectedNationalities)[0] : "ALL";
    const selectOptions = [
      `<option value="ALL"${state.selectedNationalities.size === 0 ? " selected" : ""}>🌐 全部國籍（${baseRecords.length} 位）</option>`,
    ];
    if (state.selectedNationalities.size > 1) {
      selectOptions.push(
        `<option value="__MULTI__" selected>✓ 多國複選中（${formatNationalitySelection()}）</option>`
      );
    }
    state.allNationalities.forEach((nat) => {
      const selectedAttr = singleSelected === nat ? " selected" : "";
      const flagEmoji = getNationalityEmoji(nat);
      selectOptions.push(
        `<option value="${escapeHtml(nat)}"${selectedAttr}>${flagEmoji} ${escapeHtml(nat)}（${counts[nat] || 0} 位）</option>`
      );
    });
    dom.nationalitySelect.innerHTML = selectOptions.join("");

    if (state.selectedNationalities.size === 1) {
      const soleNat = Array.from(state.selectedNationalities)[0];
      dom.nationalitySelectionLabel.innerHTML = `${renderNationalityFlagHtml(soleNat)}<span>${escapeHtml(soleNat)}</span>`;
    } else {
      dom.nationalitySelectionLabel.textContent = formatNationalitySelection();
    }

    // Update multi-select chips
    dom.nationalityChipsContainer.innerHTML = state.allNationalities.map((nat) => {
      const active = state.selectedNationalities.has(nat);
      const count = counts[nat] || 0;
      const isUnknown = nat === UNKNOWN_NATIONALITY;
      const flagHtml = renderNationalityFlagHtml(nat);
      return `
        <button
          type="button"
          class="nat-chip ${active ? "active" : ""} ${isUnknown ? "is-unknown" : ""} ${count === 0 ? "is-zero" : ""}"
          data-nationality="${escapeHtml(nat)}"
          aria-pressed="${active}"
          title="${escapeHtml(nat)}（符合其他條件共 ${count} 位）"
        >
          ${flagHtml}
          <span>${escapeHtml(nat)}</span>
          <span class="nat-chip-count">${count}</span>
        </button>
      `;
    }).join("");
  }

  function renderStatsPanel(filteredRecords) {
    const totalFiltered = filteredRecords.length;
    dom.headerCountValue.textContent = String(totalFiltered);
    dom.statFilteredCount.textContent = String(totalFiltered);
    dom.statTotalCount.textContent = String(state.allRecords.length);

    if (totalFiltered > 0) {
      const years = filteredRecords.map((r) => r.year);
      const minY = Math.min(...years);
      const maxY = Math.max(...years);
      dom.statYearRangeText.textContent = minY === maxY ? `${minY} 年` : `${minY}–${maxY} 年`;
    } else {
      dom.statYearRangeText.textContent = "無符合紀錄";
    }

    // Notice for records lacking coordinates
    const unmapped = filteredRecords.filter((r) => !hasValidCoordinates(r));
    if (unmapped.length > 0) {
      const details = unmapped
        .map((r) => {
          const label = `${escapeHtml(r.date)} ${escapeHtml(r.location_name)}`;
          if (isSafeHttpUrl(r.source_url)) {
            return `<a href="${escapeHtml(r.source_url)}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
          }
          return label;
        })
        .join("、");
      dom.unmappedNotice.hidden = false;
      dom.unmappedNotice.innerHTML = `⚠️ 目前篩選中有 <strong>${unmapped.length}</strong> 筆原始資料缺漏座標（未繪製於地圖）：${details}`;
    } else {
      dom.unmappedNotice.hidden = true;
      dom.unmappedNotice.innerHTML = "";
    }

    // Category proportion bar chart
    const counts = {};
    CATEGORY_ORDER.forEach((cat) => { counts[cat] = 0; });
    filteredRecords.forEach((rec) => {
      if (counts[rec.category] !== undefined) counts[rec.category] += 1;
    });

    dom.categoryBarChart.innerHTML = CATEGORY_ORDER.map((cat) => {
      const cfg = CATEGORY_CONFIG[cat];
      const count = counts[cat];
      const pct = totalFiltered > 0 ? (count / totalFiltered) * 100 : 0;
      const pctText = pct.toFixed(1);
      return `
        <div class="bar-row" role="listitem">
          <div class="bar-meta">
            <span class="bar-label">
              <span class="bar-dot" style="background:${cfg.color};"></span>
              <span>${escapeHtml(cfg.shortLabel)}</span>
            </span>
            <span class="bar-val"><strong>${count}</strong> 位 (${pctText}%)</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill" style="width:${pct}%; background:${cfg.color};"></div>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderMapMarkers(filteredRecords) {
    clusterGroup.clearLayers();
    const markers = [];

    filteredRecords.forEach((rec) => {
      if (!hasValidCoordinates(rec)) return;
      const marker = L.marker([rec.lat, rec.lng], {
        icon: createIncidentIcon(rec.category),
      });
      marker.bindPopup(buildPopupHtml(rec), { maxWidth: 320 });
      markers.push(marker);
    });

    if (markers.length > 0) {
      clusterGroup.addLayers(markers);
    }
  }

  function fitMapToSelection(filteredRecords) {
    if (state.selectedRegion === "ALL") {
      const mappable = filteredRecords.filter(hasValidCoordinates);
      if (mappable.length === state.allRecords.filter(hasValidCoordinates).length || mappable.length === 0) {
        map.fitBounds(ICELAND_BOUNDS, { padding: [24, 24], animate: true });
      } else {
        const bounds = L.latLngBounds(mappable.map((r) => [r.lat, r.lng]));
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 11, animate: true });
      }
      return;
    }

    const mappable = filteredRecords.filter(hasValidCoordinates);
    if (mappable.length > 0) {
      const bounds = L.latLngBounds(mappable.map((r) => [r.lat, r.lng]));
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 11, animate: true });
    } else {
      const fallback = REGION_FALLBACK_BOUNDS[state.selectedRegion] || ICELAND_BOUNDS;
      map.fitBounds(fallback, { padding: [28, 28], animate: true });
    }
  }

  function applyFilters(options = {}) {
    const filtered = getFilteredRecords();
    renderStatsPanel(filtered);
    renderCategoryFilters();
    renderYearChips();
    renderRegionFilters();
    renderNationalityFilters();
    renderMapMarkers(filtered);

    if (options.fitBounds) {
      fitMapToSelection(filtered);
    }
  }

  // =========================================================================
  // Event Binding
  // =========================================================================

  function bindEvents() {
    // Basemap switching
    document.querySelectorAll(".basemap-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        switchBasemap(btn.dataset.basemap);
      });
    });

    // Category checkboxes (event delegation)
    dom.categoryFilterList.addEventListener("change", (e) => {
      const input = e.target;
      if (!input || input.type !== "checkbox") return;
      const cat = input.dataset.category;
      if (!cat) return;
      if (input.checked) {
        state.selectedCategories.add(cat);
      } else {
        state.selectedCategories.delete(cat);
      }
      applyFilters();
    });

    dom.selectAllCategoriesBtn.addEventListener("click", () => {
      state.selectedCategories = new Set(CATEGORY_ORDER);
      applyFilters();
    });

    dom.clearCategoriesBtn.addEventListener("click", () => {
      state.selectedCategories.clear();
      applyFilters();
    });

    // Year dual sliders
    const handleSliderInput = (changed) => {
      let start = Number(dom.yearStartSlider.value);
      let end = Number(dom.yearEndSlider.value);
      if (start > end) {
        if (changed === "start") {
          end = start;
          dom.yearEndSlider.value = String(end);
        } else {
          start = end;
          dom.yearStartSlider.value = String(start);
        }
      }
      state.selectedYears = new Set(rangeYears(start, end));
      applyFilters();
    };

    dom.yearStartSlider.addEventListener("input", () => handleSliderInput("start"));
    dom.yearEndSlider.addEventListener("input", () => handleSliderInput("end"));

    // Year presets
    document.querySelectorAll("[data-year-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const preset = btn.dataset.yearPreset;
        if (preset === "all") {
          state.selectedYears = new Set(rangeYears(MIN_YEAR, MAX_YEAR));
        } else {
          const [s, e] = preset.split("-").map(Number);
          state.selectedYears = new Set(rangeYears(s, e));
        }
        applyFilters();
      });
    });

    // Year individual toggle chips
    dom.yearChipsContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".year-chip");
      if (!btn) return;
      const year = Number(btn.dataset.year);
      if (!Number.isFinite(year)) return;
      if (state.selectedYears.has(year)) {
        state.selectedYears.delete(year);
      } else {
        state.selectedYears.add(year);
      }
      applyFilters();
    });

    // Region filter & fitBounds
    dom.regionFilterGrid.addEventListener("click", (e) => {
      const btn = e.target.closest(".region-btn");
      if (!btn) return;
      const region = btn.dataset.region;
      if (!region) return;
      if (region !== "ALL" && state.selectedRegion === region) {
        state.selectedRegion = "ALL";
      } else {
        state.selectedRegion = region;
      }
      applyFilters({ fitBounds: true });
      if (window.innerWidth <= 900) {
        setMobileDrawer(false);
      }
    });

    dom.fitIcelandBtn.addEventListener("click", () => {
      state.selectedRegion = "ALL";
      applyFilters({ fitBounds: true });
      map.fitBounds(ICELAND_BOUNDS, { padding: [24, 24], animate: true });
    });

    // Nationality filter (dropdown + multi-select chips + quick buttons)
    dom.nationalitySelect.addEventListener("change", () => {
      const val = dom.nationalitySelect.value;
      if (val === "ALL") {
        state.selectedNationalities.clear();
      } else if (val !== "__MULTI__") {
        state.selectedNationalities = new Set([val]);
      }
      applyFilters({ fitBounds: true });
    });

    dom.nationalityChipsContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".nat-chip");
      if (!btn) return;
      const nat = btn.dataset.nationality;
      if (!nat) return;
      if (state.selectedNationalities.has(nat)) {
        state.selectedNationalities.delete(nat);
      } else {
        state.selectedNationalities.add(nat);
      }
      applyFilters();
    });

    dom.selectAllNationalitiesBtn.addEventListener("click", () => {
      state.selectedNationalities.clear();
      applyFilters();
    });

    dom.excludeUnknownNationalityBtn.addEventListener("click", () => {
      state.selectedNationalities = new Set(
        state.allNationalities.filter((n) => n !== UNKNOWN_NATIONALITY)
      );
      applyFilters();
    });

    // Reset all filters
    dom.resetAllFiltersBtn.addEventListener("click", () => {
      state.selectedCategories = new Set(CATEGORY_ORDER);
      state.selectedYears = new Set(rangeYears(MIN_YEAR, MAX_YEAR));
      state.selectedRegion = "ALL";
      state.selectedNationalities.clear();
      applyFilters({ fitBounds: true });
      map.fitBounds(ICELAND_BOUNDS, { padding: [24, 24], animate: true });
    });

    // Desktop sidebar collapse toggle
    dom.desktopSidebarToggle.addEventListener("click", () => {
      const collapsed = dom.workspace.classList.toggle("sidebar-collapsed");
      dom.desktopSidebarToggle.setAttribute("aria-expanded", String(!collapsed));
      dom.desktopSidebarToggleIcon.textContent = collapsed ? "▶" : "◀";
      setTimeout(() => map && map.invalidateSize(), 240);
    });

    // Mobile drawer controls
    const setMobileDrawer = (open) => {
      dom.workspace.classList.toggle("mobile-drawer-open", open);
      dom.mobileDrawerToggle.setAttribute("aria-expanded", String(open));
    };

    dom.mobileDrawerToggle.addEventListener("click", () => {
      const isOpen = dom.workspace.classList.contains("mobile-drawer-open");
      setMobileDrawer(!isOpen);
    });
    dom.closeDrawerBtn.addEventListener("click", () => setMobileDrawer(false));
    dom.drawerBackdrop.addEventListener("click", () => setMobileDrawer(false));

    // About / Disclaimer Modal
    const setAboutModal = (open) => {
      dom.aboutModal.hidden = !open;
      if (open) {
        dom.closeAboutModalBtn.focus();
      }
    };

    dom.openAboutBtn.addEventListener("click", () => setAboutModal(true));
    dom.footerAboutBtn.addEventListener("click", () => setAboutModal(true));
    dom.closeAboutModalBtn.addEventListener("click", () => setAboutModal(false));
    dom.confirmAboutModalBtn.addEventListener("click", () => setAboutModal(false));
    dom.aboutModal.addEventListener("click", (e) => {
      if (e.target === dom.aboutModal) setAboutModal(false);
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!dom.aboutModal.hidden) setAboutModal(false);
        if (dom.workspace.classList.contains("mobile-drawer-open")) setMobileDrawer(false);
      }
    });

    // Graceful emoji fallback when a flag image fails to load (CSP-safe, no inline onerror)
    document.addEventListener(
      "error",
      (e) => {
        const img = e.target;
        if (img && img.tagName === "IMG" && img.dataset && img.dataset.fallbackEmoji) {
          img.replaceWith(document.createTextNode(img.dataset.fallbackEmoji));
        }
      },
      true
    );

    window.addEventListener("resize", () => {
      if (map) map.invalidateSize();
    });
  }

  // =========================================================================
  // Data Loading
  // =========================================================================

  function showLoadError(message) {
    dom.mapStatusOverlay.hidden = false;
    dom.mapStatusCard.classList.add("is-error");
    dom.mapStatusCard.innerHTML = `
      <h3>⚠️ 無法載入事故資料</h3>
      <p>${escapeHtml(message)}</p>
      <p>若你是直接雙擊本地 <code>index.html</code>（<code>file://</code> 協定），瀏覽器可能會阻擋讀取 JSON；請改由靜態伺服器啟動（例如執行 <code>python -m http.server 8000</code> 後開啟 <code>http://localhost:8000/</code>）。</p>
    `;
  }

  async function loadData() {
    try {
      const resp = await fetch(DATA_URL, { cache: "no-cache" });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} ${resp.statusText} (${DATA_URL})`);
      }
      const payload = await resp.json();
      if (!payload || !Array.isArray(payload.records)) {
        throw new Error("incidents.json 格式異常：缺少 records 陣列。");
      }

      state.metadata = payload.metadata || {};
      state.allRecords = payload.records;

      // Build ordered nationality list (most frequent first, 未公開國籍 placed last)
      const natTotals = new Map();
      state.allRecords.forEach((rec) => {
        const nat = rec.nationality || UNKNOWN_NATIONALITY;
        natTotals.set(nat, (natTotals.get(nat) || 0) + 1);
      });
      state.allNationalities = Array.from(natTotals.keys()).sort((a, b) => {
        if (a === UNKNOWN_NATIONALITY) return 1;
        if (b === UNKNOWN_NATIONALITY) return -1;
        const diff = (natTotals.get(b) || 0) - (natTotals.get(a) || 0);
        return diff !== 0 ? diff : a.localeCompare(b, "zh-Hant");
      });

      // Count multi-fatality incidents sharing the same news URL (1 marker = 1 victim)
      state.sharedUrlCounts = new Map();
      state.allRecords.forEach((rec) => {
        const key = normalizeSourceUrl(rec.source_url);
        if (!key) return;
        state.sharedUrlCounts.set(key, (state.sharedUrlCounts.get(key) || 0) + 1);
      });

      // Update footer & modal metadata summaries
      const genText = formatIsoTimestamp(state.metadata.generated_at);
      dom.footerUpdatedAt.textContent = `資料建置時間：${genText}`;

      const range = state.metadata.data_year_range || {};
      const rangeStr = range.min && range.max ? `${range.min}–${range.max} 年` : "尚無資料";
      const missingCount = state.metadata.missing_coord_records || 0;
      dom.modalDataSummary.textContent =
        `共收錄 ${state.allRecords.length} 筆紀錄（實際資料年份：${rangeStr}；具地圖座標 ${state.allRecords.length - missingCount} 筆` +
        (missingCount > 0 ? `，缺座標保留 ${missingCount} 筆` : "") +
        `），最近建置時間 ${genText}。`;

      if (range.max && range.max < MAX_YEAR) {
        dom.dataCoverageHint.textContent =
          `目前收錄資料涵蓋 ${range.min}–${range.max} 年；${range.max + 1}–${MAX_YEAR} 年可透過 data/incidents_raw.csv 持續補充。`;
      }

      dom.mapStatusOverlay.hidden = true;
      applyFilters();
    } catch (err) {
      showLoadError(err instanceof Error ? err.message : String(err));
    }
  }

  // =========================================================================
  // Bootstrap
  // =========================================================================

  function init() {
    if (typeof L === "undefined") {
      showLoadError("Leaflet.js 載入失敗，請確認網路連線或 CDN 狀態。");
      return;
    }
    initMap();
    renderLegend();
    bindEvents();
    loadData();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
