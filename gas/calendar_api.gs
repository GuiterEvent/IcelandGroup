/**
 * 冰島研究社－島上冰友行程與活動日曆 API（Google Apps Script Web App）
 *
 * 功能重點：
 * 1. 驗證群組通關密碼（從「專案設定 → 指令碼屬性」讀取 PASSCODE，不寫死於程式碼）。
 * 2. 以「冰島當地時間 (Atlantic/Reykjavik, UTC+0)」為準，從後端直接剔除已完全離開冰島之人員紀錄。
 * 3. 自動分類：[活動]、A 群、B 群、C 群、D 群（相容全形/半形連字號與大小寫），並由 Google Calendar
 *    自動展開週期性重複活動（RRULE）。
 * 4. 針對人員行程不回傳表單備註/填寫時間，保護隱私；針對 [活動] 清理 HTML 並提取安全網址。
 * 5. 內建 CacheService 快取（3 分鐘，且以冰島日期當 key，跨日即自動清除昨日離開名單）。
 *
 * 指令碼屬性設定（GAS 編輯器左側齒輪「專案設定」→「指令碼屬性」）：
 * - CALENDAR_ID : Google 日曆 ID（於 Google 日曆「設定與共用 → 整合日曆」複製）
 * - PASSCODE    : 群組通關密碼（可與 line_join_tracker.html 使用完全相同的密碼；
 *                 若日後想改為完全公開免密碼，可填入 PUBLIC_NO_PASSWORD）
 */

const ICELAND_TZ = 'Atlantic/Reykjavik';
const CACHE_TTL_SECONDS = 180; // 快取 3 分鐘，兼顧即時性與 Google 配額
const FUTURE_HORIZON_DAYS = 730; // 往後查詢最多 24 個月（順便過濾手誤填到 2033/2125 年的異常資料）
const PUBLIC_MODE_SENTINEL = 'PUBLIC_NO_PASSWORD';

/**
 * GET 端點：僅作健康檢查，不回傳任何日曆個資，避免密碼出現在網址列或紀錄中。
 */
function doGet() {
  const props = PropertiesService.getScriptProperties();
  const hasCalendar = Boolean((props.getProperty('CALENDAR_ID') || '').trim());
  const rawPasscode = props.getProperty('PASSCODE');
  const isConfigured = hasCalendar && rawPasscode !== null && rawPasscode !== '';

  return jsonResponse({
    ok: true,
    service: 'iceland-group-calendar-api',
    configured: isConfigured,
    authRequired: rawPasscode !== PUBLIC_MODE_SENTINEL,
    todayIceland: getTodayIcelandStr(),
    message: '請透過網頁以 POST 方式存取資料。',
  });
}

/**
 * POST 端點：前端使用 Content-Type: text/plain;charset=utf-8 傳送 JSON，
 * 避免觸發 CORS preflight（GAS Web App 不處理 OPTIONS）。
 *
 * 請求格式：{ "passcode": "群組通關密碼", "forceRefresh": false }
 */
function doPost(e) {
  try {
    const props = PropertiesService.getScriptProperties();
    const calendarId = (props.getProperty('CALENDAR_ID') || '').trim();
    const expectedPasscode = props.getProperty('PASSCODE');

    if (!calendarId || expectedPasscode === null || expectedPasscode === '') {
      return jsonResponse({
        ok: false,
        code: 'SERVER_NOT_CONFIGURED',
        message: '後端尚未設定 CALENDAR_ID 或 PASSCODE 指令碼屬性，請管理員完成設定。',
      });
    }

    let payload = {};
    if (e && e.postData && e.postData.contents) {
      try {
        payload = JSON.parse(e.postData.contents);
      } catch (_parseErr) {
        return jsonResponse({
          ok: false,
          code: 'INVALID_REQUEST',
          message: '請求格式錯誤。',
        });
      }
    }

    // 密碼驗證（除非明確設為 PUBLIC_NO_PASSWORD）
    const authRequired = expectedPasscode !== PUBLIC_MODE_SENTINEL;
    if (authRequired) {
      const provided = typeof payload.passcode === 'string' ? payload.passcode : '';
      if (!provided || !constantTimeEqual(provided, expectedPasscode)) {
        // 輕微延遲以減緩暴力嘗試，不影響正常使用者
        Utilities.sleep(350);
        return jsonResponse({
          ok: false,
          code: 'INVALID_PASSCODE',
          message: '通關密碼錯誤，請確認冰島研究社 LINE 群組公告密碼。',
        });
      }
    }

    const forceRefresh = Boolean(payload.forceRefresh);
    const data = getCalendarPayload(calendarId, forceRefresh);
    return jsonResponse(data);
  } catch (err) {
    return jsonResponse({
      ok: false,
      code: 'INTERNAL_ERROR',
      message: '讀取日曆時發生錯誤，請稍後再試。',
      detail: err && err.message ? String(err.message) : String(err),
    });
  }
}

/**
 * 讀取並過濾日曆資料（含快取機制）
 */
function getCalendarPayload(calendarId, forceRefresh) {
  const todayIceland = getTodayIcelandStr();
  const cache = CacheService.getScriptCache();
  const cacheKey = 'iceland_cal_v1_' + todayIceland;

  if (!forceRefresh) {
    const cached = cache.get(cacheKey);
    if (cached) {
      try {
        const parsed = JSON.parse(cached);
        parsed.fromCache = true;
        return parsed;
      } catch (_e) {
        // 快取解析失敗則重新抓取
      }
    }
  }

  const cal = CalendarApp.getCalendarById(calendarId);
  if (!cal) {
    return {
      ok: false,
      code: 'CALENDAR_NOT_FOUND',
      message: '找不到指定的 Google 日曆，請確認 CALENDAR_ID 及執行帳號權限。',
    };
  }

  const now = new Date();
  const scriptTz = Session.getScriptTimeZone() || 'Asia/Taipei';
  // 往前抓 2 天作為時區緩衝。
  // Google CalendarApp.getEvents(start, end) 採「區間重疊」查詢：
  // 即使冰友是上個月、上上個月甚至更早登島，只要尚未離開冰島（endStr >= todayIceland）都會完整保留；
  // 後續再嚴格比對 endStr >= todayIceland，已完全離開者絕不會輸出。
  const queryStart = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  const queryEnd = new Date(now.getTime() + FUTURE_HORIZON_DAYS * 24 * 60 * 60 * 1000);

  const rawEvents = cal.getEvents(queryStart, queryEnd);
  const items = [];
  const dedupeSet = new Set();

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    const rawTitle = (ev.getTitle() || '').trim();
    if (!rawTitle) continue;

    const dates = extractInclusiveDates(ev, scriptTz);
    if (!dates) continue;

    const startStr = dates.start;
    const endStr = dates.end;

    // 嚴格剔除所有已完全結束（早於冰島今天）的事件與已離開冰島的冰友
    if (endStr < todayIceland) {
      continue;
    }

    const parsed = classifyEventTitle(rawTitle);

    // 避免重複事件（同一分類、同一名稱、同一日期區間）
    const dedupeKey = parsed.category + '|' + parsed.name + '|' + startStr + '|' + endStr;
    if (dedupeSet.has(dedupeKey)) {
      continue;
    }
    dedupeSet.add(dedupeKey);

    const record = {
      id: buildStableId(dedupeKey),
      category: parsed.category, // 'ACTIVITY' | 'A' | 'B' | 'C' | 'D' | 'OTHER'
      name: parsed.name,
      start: startStr, // YYYY-MM-DD（抵達日 / 活動開始日，含當天）
      end: endStr,     // YYYY-MM-DD（離開日 / 活動結束日，含當天）
    };

    // 僅針對 [活動] 附上清理過後的純文字說明與安全連結；
    // 人員行程絕不回傳 description（避免外洩 Google Form 填寫時間戳記等備註）。
    if (parsed.category === 'ACTIVITY') {
      const descInfo = parseActivityDescription(ev.getDescription() || '');
      if (descInfo.text) {
        record.description = descInfo.text;
      }
      if (descInfo.links.length > 0) {
        record.links = descInfo.links;
      }
      const loc = (ev.getLocation() || '').trim();
      if (loc) {
        record.location = loc;
      }
    }

    items.push(record);
  }

  // 排序：依開始日期 → 結束日期 → 分類 → 名稱
  items.sort(function (a, b) {
    if (a.start !== b.start) return a.start < b.start ? -1 : 1;
    if (a.end !== b.end) return a.end < b.end ? -1 : 1;
    if (a.category !== b.category) return a.category < b.category ? -1 : 1;
    return a.name.localeCompare(b.name, 'zh-Hant');
  });

  const responsePayload = {
    ok: true,
    todayIceland: todayIceland,
    generatedAt: Utilities.formatDate(now, 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss'),
    generatedAtIso: now.toISOString(),
    horizonDays: FUTURE_HORIZON_DAYS,
    count: items.length,
    fromCache: false,
    events: items,
  };

  try {
    const serialized = JSON.stringify(responsePayload);
    // CacheService 單一 key 上限為 100 KB
    if (serialized.length < 95000) {
      cache.put(cacheKey, serialized, CACHE_TTL_SECONDS);
    }
  } catch (_cacheErr) {
    // 忽略快取寫入錯誤，不影響正常回應
  }

  return responsePayload;
}

/**
 * 將 Google Calendar 事件轉換為「含頭含尾（inclusive）」的 YYYY-MM-DD 起訖日期。
 *
 * 注意：GAS 的 getAllDayEndDate() 回傳的是「結束隔天 00:00（exclusive）」，
 * 扣掉 12 小時即可穩定落在真正的「離開當天（inclusive）」，不受夏令時間 23/25 小時影響。
 */
function extractInclusiveDates(ev, scriptTz) {
  if (ev.isAllDayEvent()) {
    const startObj = ev.getAllDayStartDate();
    const endExclusiveObj = ev.getAllDayEndDate();
    if (!startObj || !endExclusiveObj) return null;

    const startStr = Utilities.formatDate(startObj, scriptTz, 'yyyy-MM-dd');
    const endInclusiveObj = new Date(endExclusiveObj.getTime() - 12 * 60 * 60 * 1000);
    let endStr = Utilities.formatDate(endInclusiveObj, scriptTz, 'yyyy-MM-dd');
    if (endStr < startStr) {
      endStr = startStr;
    }
    return { start: startStr, end: endStr };
  }

  // 非全天事件（若未來有人手動新增帶時間的事件）
  const startTime = ev.getStartTime();
  const endTime = ev.getEndTime();
  if (!startTime || !endTime) return null;

  const startStr = Utilities.formatDate(startTime, ICELAND_TZ, 'yyyy-MM-dd');
  const adjustedEnd = new Date(Math.max(startTime.getTime(), endTime.getTime() - 1000));
  let endStr = Utilities.formatDate(adjustedEnd, ICELAND_TZ, 'yyyy-MM-dd');
  if (endStr < startStr) {
    endStr = startStr;
  }
  return { start: startStr, end: endStr };
}

/**
 * 解析事件標題分類：
 * - [活動] / 【活動】 開頭 → ACTIVITY
 * - A- / B- / C- / D- 開頭（相容空白與各種連字號）→ A / B / C / D
 * - 其他未標註群組之人員 → OTHER
 */
function classifyEventTitle(rawTitle) {
  const actMatch = rawTitle.match(/^\s*[\[【]\s*活動\s*[\]】]\s*(.+)$/);
  if (actMatch) {
    return {
      category: 'ACTIVITY',
      name: actMatch[1].trim(),
    };
  }

  const groupMatch = rawTitle.match(/^\s*([ABCDabcd])\s*[-－—–_：:]\s*(.+)$/);
  if (groupMatch) {
    return {
      category: groupMatch[1].toUpperCase(),
      name: groupMatch[2].trim(),
    };
  }

  return {
    category: 'OTHER',
    name: rawTitle.trim(),
  };
}

/**
 * 清理活動說明內的 HTML 標籤，並提取安全的 http/https 連結陣列
 */
function parseActivityDescription(rawHtml) {
  if (!rawHtml) {
    return { text: '', links: [] };
  }

  const links = [];
  const seenLinks = new Set();

  // 先抓 <a href="...">
  const hrefRegex = /href\s*=\s*["'](https?:\/\/[^"'\s<>]+)["']/gi;
  let m;
  while ((m = hrefRegex.exec(rawHtml)) !== null) {
    const cleanUrl = decodeHtmlEntities(m[1]).trim();
    if (!seenLinks.has(cleanUrl)) {
      seenLinks.add(cleanUrl);
      links.push(cleanUrl);
    }
  }

  // 轉換換行與清除 HTML 標籤
  let plain = rawHtml
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  plain = decodeHtmlEntities(plain);

  // 也抓純文字中的網址
  const urlRegex = /https?:\/\/[^\s<>"')\]）】]+/gi;
  while ((m = urlRegex.exec(plain)) !== null) {
    const cleanUrl = m[0].replace(/[.,;!?。，；！？]+$/, '');
    if (!seenLinks.has(cleanUrl)) {
      seenLinks.add(cleanUrl);
      links.push(cleanUrl);
    }
  }

  // 整理多餘空白與連續空行
  plain = plain
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (plain.length > 600) {
    plain = plain.slice(0, 600) + '…';
  }

  return { text: plain, links: links.slice(0, 5) };
}

function decodeHtmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function getTodayIcelandStr() {
  return Utilities.formatDate(new Date(), ICELAND_TZ, 'yyyy-MM-dd');
}

/**
 * 以 SHA-256 進行常數時間比對，避免時序側通道洩漏密碼長度或前綴
 */
function constantTimeEqual(a, b) {
  const hashA = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(a), Utilities.Charset.UTF_8);
  const hashB = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(b), Utilities.Charset.UTF_8);
  if (hashA.length !== hashB.length) return false;
  let diff = 0;
  for (let i = 0; i < hashA.length; i++) {
    diff |= (hashA[i] ^ hashB[i]);
  }
  return diff === 0;
}

/**
 * 產生簡短穩定的事件識別碼（不含任何日曆 UID）
 */
function buildStableId(key) {
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key, Utilities.Charset.UTF_8);
  let hex = '';
  for (let i = 0; i < 8; i++) {
    const byteVal = (digest[i] + 256) % 256;
    hex += ('0' + byteVal.toString(16)).slice(-2);
  }
  return hex;
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * 手動測試用函式：可在 GAS 編輯器直接執行「testLocal」檢查讀取結果與授權是否正常
 */
function testLocal() {
  const props = PropertiesService.getScriptProperties();
  const calendarId = (props.getProperty('CALENDAR_ID') || '').trim();
  if (!calendarId) {
    Logger.log('請先至「專案設定 → 指令碼屬性」新增 CALENDAR_ID 與 PASSCODE！');
    return;
  }
  const result = getCalendarPayload(calendarId, true);
  Logger.log('冰島今日：' + result.todayIceland);
  Logger.log('回傳事件數（不含已離開）：' + result.count);
  if (result.events && result.events.length > 0) {
    Logger.log('前 5 筆範例：' + JSON.stringify(result.events.slice(0, 5), null, 2));
  }
}
