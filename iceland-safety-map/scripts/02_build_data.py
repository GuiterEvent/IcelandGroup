#!/usr/bin/env python3
"""Merge ArcGIS historical data with manual CSV updates and build data/incidents.json.

Inputs:
    - data/sources/arcgis_raw.geojson
    - data/incidents_raw.csv (UTF-8 with BOM; header template auto-created if absent)

Output:
    - data/incidents.json (unified 13-field schema + metadata)

Usage:
    python scripts/02_build_data.py --min-year 2015
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import math
import re
import sys
import unicodedata
import urllib.parse
from collections import Counter
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_ARCGIS_PATH = PROJECT_ROOT / "data" / "sources" / "arcgis_raw.geojson"
DEFAULT_CSV_PATH = PROJECT_ROOT / "data" / "incidents_raw.csv"
DEFAULT_OUTPUT_PATH = PROJECT_ROOT / "data" / "incidents.json"

SCHEMA_FIELDS = [
    "id",
    "date",
    "year",
    "location_name",
    "lat",
    "lng",
    "region",
    "category",
    "nationality",
    "summary_zh",
    "source_title",
    "source_url",
    "data_origin",
    "verified",
]

UNKNOWN_NATIONALITY = "未公開國籍"

VALID_REGIONS = (
    "南岸",
    "黃金圈與西南",
    "斯奈山與西部",
    "西峽灣",
    "北部",
    "東部",
    "高地",
    "其他",
)

VALID_CATEGORIES = (
    "溺水/海浪",
    "車禍",
    "墜落/失足",
    "失溫/惡劣天候",
    "飛航/冰河/其他",
)

# Iceland reasonable bounding box (WGS84)
ICELAND_LAT_MIN = 63.0
ICELAND_LAT_MAX = 67.0
ICELAND_LNG_MIN = -25.0
ICELAND_LNG_MAX = -13.0

# Duplicate distance threshold (km) when comparing same-date records across origins
DEDUP_DISTANCE_KM = 1.5

# ArcGIS Type/AccidentType -> unified 5 categories
ARCGIS_TYPE_TO_CATEGORY = {
    "drowning": "溺水/海浪",
    "car": "車禍",
    "pedestrian": "車禍",
    "bicycle": "車禍",
    "motorbike": "車禍",
    "fall": "墜落/失足",
    "hypothermia": "失溫/惡劣天候",
    "plane crash": "飛航/冰河/其他",
    "snowmobile": "飛航/冰河/其他",
    "avalanche": "飛航/冰河/其他",
    "decompression sickness": "飛航/冰河/其他",
    "sickness": "飛航/冰河/其他",
    "accident": "飛航/冰河/其他",
    "undisclosed": "飛航/冰河/其他",
}

ARCGIS_TYPE_ZH_LABEL = {
    "drowning": "溺水／海浪事故",
    "car": "車輛交通事故",
    "pedestrian": "行人遭車輛撞擊事故",
    "bicycle": "自行車交通事故",
    "motorbike": "機車交通事故",
    "fall": "墜落／失足事故",
    "hypothermia": "失溫／惡劣天候事故",
    "plane crash": "小型飛機墜機事故",
    "snowmobile": "雪地摩托車事故",
    "avalanche": "雪崩事故",
    "decompression sickness": "潛水減壓病事故",
    "sickness": "突發疾病致死事件",
    "accident": "意外事故",
    "undisclosed": "未公開詳細死因之事故",
}

NATIONALITY_CANONICAL = {
    "us": "美國",
    "usa": "美國",
    "united states": "美國",
    "american": "美國",
    "chinese": "中國",
    "china": "中國",
    "german": "德國",
    "germany": "德國",
    "french": "法國",
    "france": "法國",
    "canadian": "加拿大",
    "canada": "加拿大",
    "uk": "英國",
    "british": "英國",
    "scottish": "英國",
    "united kingdom": "英國",
    "polish": "波蘭",
    "poland": "波蘭",
    "indian": "印度",
    "india": "印度",
    "italian": "義大利",
    "italy": "義大利",
    "japanese": "日本",
    "japan": "日本",
    "romanian": "羅馬尼亞",
    "romania": "羅馬尼亞",
    "georgian": "喬治亞",
    "georgia": "喬治亞",
    "israel": "以色列",
    "israeli": "以色列",
    "switzerland": "瑞士",
    "swiss": "瑞士",
    "spanish": "西班牙",
    "spain": "西班牙",
    "latvian": "拉脫維亞",
    "latvia": "拉脫維亞",
    "australian": "澳洲",
    "australia": "澳洲",
    "belgian": "比利時",
    "belgium": "比利時",
    "dutsch": "荷蘭",  # Typo present in ArcGIS source
    "dutch": "荷蘭",
    "netherlands": "荷蘭",
    "norwegian": "挪威",
    "norway": "挪威",
    "danish": "丹麥",
    "denmark": "丹麥",
    "swedish": "瑞典",
    "sweden": "瑞典",
    "finnish": "芬蘭",
    "finland": "芬蘭",
    "austrian": "奧地利",
    "austria": "奧地利",
    "czech": "捷克",
    "korean": "韓國",
    "south korea": "韓國",
    "taiwan": "台灣",
    "taiwanese": "台灣",
    "slovenian": "斯洛維尼亞",
    "slovenia": "斯洛維尼亞",
}

UNKNOWN_NATIONALITY_TOKENS = {
    "",
    "undisclosed",
    "unknown",
    "n/a",
    "na",
    "none",
    "null",
    "不明",
    "不明國籍",
    "未公開",
    "未公開國籍",
    "未知",
}


def normalize_nationality(raw_val: Any) -> str:
    """Normalize English/Chinese nationality labels; fallback to 未公開國籍."""
    if raw_val is None:
        return UNKNOWN_NATIONALITY
    cleaned = re.sub(r"\s+", " ", str(raw_val)).strip()
    key = cleaned.lower()
    if key in UNKNOWN_NATIONALITY_TOKENS:
        return UNKNOWN_NATIONALITY
    if key in NATIONALITY_CANONICAL:
        return NATIONALITY_CANONICAL[key]
    # Normalize trailing "籍" in Chinese entries like "美國籍" -> "美國"
    if cleaned.endswith("籍") and len(cleaned) >= 3 and cleaned not in ("不明國籍", "未公開國籍"):
        return cleaned[:-1]
    return cleaned

SEX_ZH = {
    "male": "男性",
    "man": "男性",
    "female": "女性",
    "woman": "女性",
}

# Friendly Traditional Chinese nicknames appended to Icelandic/English place names
LOCATION_ZH_ALIASES = {
    "reynisfjara": "黑沙灘",
    "dyrhólaey": "迪霍拉里海岬",
    "þingvallavatn": "辛格韋德利湖",
    "þingvellir": "辛格韋德利國家公園",
    "silfra": "絲浮拉裂縫",
    "gullfoss": "黃金瀑布",
    "jökulsárlón": "傑古沙龍冰河湖",
    "svínafellsjökull": "斯維納山冰川",
    "kirkjufell": "教會山",
    "snæfellsnes": "斯奈山半島",
    "sólheimasandur": "索爾黑馬沙灘",
    "jökulsá á sólheimasandi": "索爾黑馬沙灘冰川河",
    "askja": "阿斯基亞火山",
    "hengifoss": "玄武岩瀑布",
    "reykjavík": "雷克雅維克",
    "lækjargata/reykjavík centrum": "雷克雅維克市中心",
    "reykjanesbraut": "雷克雅內斯公路",
    "suðurlandsvegur/route 1": "南岸一號公路",
    "suðurlandsvegur/kirkjubæjarklaustur": "南岸一號公路／教堂鎮附近",
    "skeiðarársandur": "斯凱達拉沖積平原",
    "húsavík": "胡薩維克",
    "seyðisfjörður": "塞濟斯菲厄澤",
    "djúpivogur": "都皮沃古爾",
    "eyjafjörður": "埃亞峽灣",
    "steinsholtsá": "索斯莫克河谷",
    "sprengisandsleið": "高地 F26 公路",
    "hljóðaklettar": "回音岩",
    "miðfoss": "布魯阿拉河中瀑布",
    "sæbraut": "雷克雅維克濱海大道",
    "langjökull": "朗格冰川",
    "háalda/landmannalaugar": "蘭德曼納勞卡高地",
}

# Keyword-based region rules checked before coordinate fallback
REGION_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    (
        "高地",
        (
            "askja",
            "sprengisand",
            "landmannalaugar",
            "kerlingarfj",
            "kjölur",
            "kjolur",
            "langjökull",
            "langjokull",
            "steinsholtsá",
            "steinsholtsa",
            "þórsmörk",
            "thorsmork",
            "lakagígar",
            "fimmvörðuháls",
        ),
    ),
    (
        "黃金圈與西南",
        (
            "reykjavík",
            "reykjavik",
            "reykjanes",
            "keflavík",
            "keflavik",
            "sæbraut",
            "lækjargata",
            "þingvellir",
            "thingvellir",
            "þingvallavatn",
            "thingvallavatn",
            "silfra",
            "lyngdalsheiði",
            "lyngdalsheidi",
            "gullfoss",
            "geysir",
            "miðfoss",
            "midfoss",
            "brúará",
            "úlflj",
            "ulflj",
            "biskupstung",
            "nesjavall",
            "hveragerði",
            "selfoss",
            "grindavík",
            "blue lagoon",
        ),
    ),
    (
        "南岸",
        (
            "reynisfjara",
            "dyrhólaey",
            "dyrholaey",
            "vík í mýrdal",
            "vik i myrdal",
            "sólheimasand",
            "solheimasand",
            "suðurlandsvegur",
            "sudurlandsvegur",
            "kirkjubæjarklaustur",
            "skeiðarársand",
            "skeidararsand",
            "öræf",
            "oraef",
            "svínafellsjökull",
            "svinafellsjokull",
            "skaftafell",
            "jökulsárlón",
            "jokulsarlon",
            "kúðafljót",
            "kudafljot",
            "hólá",
            "laxárdalur/nesjar",
            "höfn",
            "seljalandsfoss",
            "skógafoss",
            "skogar",
            "fjadrargljufur",
        ),
    ),
    (
        "斯奈山與西部",
        (
            "snæfells",
            "snaefells",
            "kirkjufell",
            "löngufjörur",
            "longufjorur",
            "borgarfjarð",
            "borgarfjard",
            "borgarnes",
            "hvítársíða",
            "hvitarsida",
            "akranes",
            "stykkishólmur",
            "arnarstapi",
            "djúpalón",
        ),
    ),
    (
        "西峽灣",
        (
            "ísafjörður",
            "isafjordur",
            "látrabjarg",
            "latrabjarg",
            "dynjandi",
            "patreksfjörður",
            "hólmavík",
            "hornstrandir",
            "westfjords",
            "vestfirðir",
        ),
    ),
    (
        "北部",
        (
            "akureyri",
            "húsavík",
            "husavik",
            "eyjafjörður",
            "eyjafjordur",
            "hljóðaklettar",
            "hljodaklettar",
            "svarfaðardalur",
            "svarfadardalur",
            "hvalvatnsfjörður",
            "hvalvatnsfjordur",
            "blanda",
            "mývatn",
            "myvatn",
            "dettifoss",
            "goðafoss",
            "siglufjörður",
            "dalvík",
            "ásbyrgi",
            "hvítserkur",
        ),
    ),
    (
        "東部",
        (
            "seyðisfjörður",
            "seydisfjordur",
            "hengifoss",
            "djúpivogur",
            "djupivogur",
            "egilsstaðir",
            "egilsstadir",
            "borgarfjörður eystri",
            "neskaupstaður",
            "eskifjörður",
            "fáskrúðsfjörður",
            "stuðlagil",
        ),
    ),
]

SOURCE_DOMAIN_LABELS = {
    "ruv.is": "RÚV",
    "visir.is": "Vísir",
    "mbl.is": "mbl.is",
    "icelandreview.com": "Iceland Review",
    "logreglan.is": "Lögreglan（冰島警政署）",
    "almannavarnir.is": "Almannavarnir（冰島民防部門）",
    "feykir.is": "Feykir",
    "grapevine.is": "The Reykjavík Grapevine",
}


def configure_console_encoding() -> None:
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def clean_url(url: str | None) -> str:
    """Trim whitespace and remove tracking query parameters such as fbclid/utm_*."""
    if not url:
        return ""
    raw = str(url).strip()
    if not raw:
        return ""
    try:
        parsed = urllib.parse.urlsplit(raw)
        if parsed.query:
            params = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
            filtered = [
                (k, v)
                for k, v in params
                if not k.lower().startswith(("fbclid", "utm_", "gclid", "mc_cid", "mc_eid"))
            ]
            new_query = urllib.parse.urlencode(filtered)
            return urllib.parse.urlunsplit(
                (parsed.scheme, parsed.netloc, parsed.path, new_query, parsed.fragment)
            )
    except Exception:
        return raw
    return raw


def normalize_url_for_dedup(url: str | None) -> str:
    """Normalize a URL for duplicate comparison (ignore scheme, www., tracking params, trailing slash)."""
    cleaned = clean_url(url)
    if not cleaned:
        return ""
    try:
        parsed = urllib.parse.urlsplit(cleaned)
        host = parsed.netloc.lower()
        if host.startswith("www."):
            host = host[4:]
        path = parsed.path.rstrip("/").lower()
        query = parsed.query.lower()
        return f"{host}{path}" + (f"?{query}" if query else "")
    except Exception:
        return cleaned.lower().rstrip("/")


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in kilometers between two WGS84 coordinates."""
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def slugify(text: str, max_len: int = 28) -> str:
    """Convert location text to a concise ASCII URL-safe slug for record IDs."""
    # Transliterate special Icelandic letters first
    repl = {
        "þ": "th",
        "Þ": "th",
        "ð": "d",
        "Ð": "d",
        "æ": "ae",
        "Æ": "ae",
        "ö": "o",
        "Ö": "o",
    }
    s = "".join(repl.get(ch, ch) for ch in text)
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii")
    s = re.sub(r"[^a-zA-Z0-9]+", "-", s.lower()).strip("-")
    if len(s) > max_len:
        s = s[:max_len].rstrip("-")
    return s or "iceland"


def classify_region(location_raw: str, lat: float | None, lng: float | None) -> str:
    """Determine Iceland region from place name keywords first, then geographic coordinates."""
    loc_lower = (location_raw or "").strip().lower()
    if loc_lower:
        for region, keywords in REGION_KEYWORDS:
            if any(kw in loc_lower for kw in keywords):
                return region
        if re.search(r"(?<![a-záðéíóúýþæö])v[íi]k(?![a-záðéíóúýþæö])", loc_lower):
            return "南岸"

    if lat is None or lng is None:
        return "其他"

    # Geographic fallback heuristics for Iceland
    # Westfjords
    if lat >= 65.30 and lng <= -21.00:
        return "西峽灣"
    # Snæfellsnes & West
    if 64.35 <= lat < 65.30 and lng <= -20.80:
        return "斯奈山與西部"
    # Golden Circle & Southwest (Reykjanes, Capital Area, Þingvellir, Gullfoss)
    if 63.80 <= lat < 64.45 and lng <= -19.85:
        return "黃金圈與西南"
    # Interior Highlands
    if 64.40 <= lat <= 65.30 and -20.50 < lng < -15.40:
        return "高地"
    # North Iceland
    if lat >= 65.25 and -21.00 < lng < -15.40:
        return "北部"
    # East Iceland
    if lat >= 64.45 and lng >= -15.40:
        return "東部"
    # South Coast (including Southeast up to Hornafjörður)
    if lat < 64.45 and lng > -20.50:
        return "南岸"

    return "其他"


def format_location_name(location_raw: str, region: str) -> str:
    """Preserve Icelandic/English location name and append a Chinese common name when known."""
    cleaned = re.sub(r"\s+", " ", (location_raw or "")).strip()
    if not cleaned:
        return f"未標註地點（{region}）"
    zh_alias = LOCATION_ZH_ALIASES.get(cleaned.lower())
    if zh_alias and zh_alias not in cleaned:
        return f"{cleaned}（{zh_alias}）"
    return cleaned


def derive_source_title(url: str, location_raw: str) -> str:
    """Generate a readable news source label from URL domain + slug when title is not provided."""
    if not url:
        return "ArcGIS 歷史紀錄（原始資料未附新聞連結）"
    try:
        parsed = urllib.parse.urlsplit(url)
        host = parsed.netloc.lower()
        if host.startswith("www."):
            host = host[4:]
        outlet = SOURCE_DOMAIN_LABELS.get(host, host or "新聞報導")
        segments = [seg for seg in parsed.path.split("/") if seg]
        slug = ""
        for seg in reversed(segments):
            if not re.fullmatch(r"\d+[a-z]?", seg.lower()):
                slug = seg
                break
        if slug:
            readable_slug = urllib.parse.unquote(slug).replace("-", " ").replace("_", " ").strip()
            if len(readable_slug) > 90:
                readable_slug = readable_slug[:87] + "..."
            return f"{outlet}：{readable_slug}"
        if location_raw:
            return f"{outlet}：{location_raw} 相關報導"
        return f"{outlet} 新聞報導"
    except Exception:
        return "原始新聞報導"


def build_summary_zh(
    date_str: str,
    year: int,
    location_name: str,
    raw_type: str,
    nationality: str,
    sex: str,
    age: Any,
) -> str:
    """Build an objective, neutral 1-2 sentence Traditional Chinese summary from ArcGIS fields."""
    type_key = (raw_type or "").strip().lower()
    type_zh = ARCGIS_TYPE_ZH_LABEL.get(type_key, "重大意外事故")

    nat_norm = normalize_nationality(nationality)
    nat_zh = "" if nat_norm == UNKNOWN_NATIONALITY else f"{nat_norm}籍"
    sex_key = (sex or "").strip().lower()
    sex_zh = SEX_ZH.get(sex_key, "")

    age_zh = ""
    if isinstance(age, (int, float)) and not isinstance(age, bool):
        age_int = int(age)
        if 1 <= age_int <= 115:
            age_zh = f"（約 {age_int} 歲）"
        elif 1900 <= age_int <= year:
            est_age = year - age_int
            if 1 <= est_age <= 115:
                age_zh = f"（{age_int} 年生，約 {est_age} 歲）"

    if nat_zh and sex_zh:
        victim_desc = f"一名{nat_zh}{sex_zh}遊客{age_zh}"
    elif nat_zh:
        victim_desc = f"一名{nat_zh}遊客{age_zh}"
    elif sex_zh:
        victim_desc = f"一名外籍{sex_zh}遊客{age_zh}"
    else:
        victim_desc = f"一名外籍遊客{age_zh}"

    if type_key == "sickness":
        return f"{date_str} 於 {location_name}，{victim_desc}因突發疾病／健康因素不幸離世。"
    if type_key == "undisclosed":
        return f"{date_str} 於 {location_name}，{victim_desc}身亡，原始公開資料未揭露確切死因。"
    return f"{date_str} 於 {location_name} 發生{type_zh}，{victim_desc}不幸罹難。"


def parse_arcgis_feature(feat: dict[str, Any], warnings: list[str]) -> dict[str, Any] | None:
    """Convert one ArcGIS GeoJSON feature into the unified 13-field record."""
    props = feat.get("properties") or {}
    oid = props.get("OBJECTID")

    # Parse date and year
    raw_date = props.get("Date")
    raw_year = props.get("Year")
    date_str = ""
    date_year: int | None = None

    if isinstance(raw_date, (int, float)) and not isinstance(raw_date, bool):
        try:
            d = dt.datetime.fromtimestamp(raw_date / 1000.0, tz=dt.timezone.utc)
            date_str = d.strftime("%Y-%m-%d")
            date_year = d.year
        except (OverflowError, OSError, ValueError):
            warnings.append(f"[ArcGIS OID={oid}] 無法解析 Date 時間戳記：{raw_date!r}")
    elif isinstance(raw_date, str) and raw_date.strip():
        date_str = raw_date.strip()
        m = re.match(r"^(\d{4})", date_str)
        if m:
            date_year = int(m.group(1))

    prop_year: int | None = None
    if isinstance(raw_year, (int, float)) and not isinstance(raw_year, bool):
        prop_year = int(raw_year)

    if date_year is not None and prop_year is not None and date_year != prop_year:
        warnings.append(
            f"[ArcGIS OID={oid}] 原始欄位 Year={prop_year} 與 Date={date_str} 年份不一致，"
            f"暫以 Date 年份 ({date_year}) 為準，建議於 incidents_raw.csv 人工核對。"
        )

    year = date_year if date_year is not None else prop_year
    if year is None:
        warnings.append(f"[ArcGIS OID={oid}] 缺少有效年份，略過此筆。")
        return None
    if not date_str:
        date_str = str(year)

    # Parse geometry (WGS84 [lng, lat])
    geom = feat.get("geometry")
    lat: float | None = None
    lng: float | None = None
    if isinstance(geom, dict) and isinstance(geom.get("coordinates"), (list, tuple)):
        coords = geom["coordinates"]
        if len(coords) >= 2 and coords[0] is not None and coords[1] is not None:
            try:
                lng = round(float(coords[0]), 6)
                lat = round(float(coords[1]), 6)
            except (TypeError, ValueError):
                warnings.append(f"[ArcGIS OID={oid}] 座標格式無法轉為數值：{coords!r}")

    location_raw = re.sub(r"\s+", " ", str(props.get("Location") or "")).strip()
    region = classify_region(location_raw, lat, lng)
    location_name = format_location_name(location_raw, region)

    raw_type = str(props.get("AccidentType") or props.get("Type") or "Undisclosed").strip()
    category = ARCGIS_TYPE_TO_CATEGORY.get(raw_type.lower(), "飛航/冰河/其他")
    if raw_type.lower() not in ARCGIS_TYPE_TO_CATEGORY:
        warnings.append(
            f"[ArcGIS OID={oid}] 未知原始事故類型 {raw_type!r}，歸類為「飛航/冰河/其他」。"
        )

    source_url = clean_url(props.get("LINK"))
    source_title = derive_source_title(source_url, location_raw)
    nationality = normalize_nationality(props.get("Nationalit"))
    summary_zh = build_summary_zh(
        date_str=date_str,
        year=year,
        location_name=location_name,
        raw_type=raw_type,
        nationality=nationality,
        sex=str(props.get("Sex") or ""),
        age=props.get("Age"),
    )

    date_compact = re.sub(r"[^0-9]", "", date_str) or str(year)
    loc_slug = slugify(location_raw or region)
    oid_suffix = f"oid{oid}" if oid is not None else hashlib.sha1(
        f"{date_str}|{location_raw}|{lat}|{lng}".encode("utf-8")
    ).hexdigest()[:6]
    record_id = f"{date_compact}-{loc_slug}-{oid_suffix}"

    return {
        "id": record_id,
        "date": date_str,
        "year": year,
        "location_name": location_name,
        "lat": lat,
        "lng": lng,
        "region": region,
        "category": category,
        "nationality": nationality,
        "summary_zh": summary_zh,
        "source_title": source_title,
        "source_url": source_url,
        "data_origin": "arcgis_2022",
        "verified": "N",
    }


def ensure_csv_template(csv_path: Path) -> bool:
    """Create a UTF-8 with BOM CSV template containing only the schema header if missing."""
    if csv_path.exists():
        return False
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    with csv_path.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.writer(fh)
        writer.writerow(SCHEMA_FIELDS)
    return True


def parse_float_or_none(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).strip()
    if not s:
        return None
    try:
        return round(float(s), 6)
    except ValueError:
        return None


def load_manual_csv(csv_path: Path, warnings: list[str]) -> list[dict[str, Any]]:
    """Read manually maintained records from data/incidents_raw.csv."""
    records: list[dict[str, Any]] = []
    if not csv_path.exists():
        return records

    with csv_path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        if not reader.fieldnames:
            return records
        missing_cols = [c for c in SCHEMA_FIELDS if c not in reader.fieldnames]
        if missing_cols:
            warnings.append(f"[CSV] 檔案缺少以下標準欄位，將以空值補齊：{missing_cols}")

        for row_num, row in enumerate(reader, start=2):
            # Skip completely empty rows
            if not any((v or "").strip() for v in row.values()):
                continue

            date_str = (row.get("date") or "").strip()
            year_raw = (row.get("year") or "").strip()
            year: int | None = None
            if year_raw.isdigit():
                year = int(year_raw)
            elif date_str:
                m = re.match(r"^(\d{4})", date_str)
                if m:
                    year = int(m.group(1))

            if year is None:
                warnings.append(f"[CSV 第 {row_num} 列] 缺少有效年份 (year/date)，略過此筆。")
                continue
            if not date_str:
                date_str = str(year)

            lat = parse_float_or_none(row.get("lat"))
            lng = parse_float_or_none(row.get("lng"))
            if (row.get("lat") or "").strip() and lat is None:
                warnings.append(f"[CSV 第 {row_num} 列] lat 無法轉為浮點數：{row.get('lat')!r}")
            if (row.get("lng") or "").strip() and lng is None:
                warnings.append(f"[CSV 第 {row_num} 列] lng 無法轉為浮點數：{row.get('lng')!r}")

            location_name = (row.get("location_name") or "").strip() or "未標註地點"
            region = (row.get("region") or "").strip()
            if region not in VALID_REGIONS:
                inferred = classify_region(location_name, lat, lng)
                if region:
                    warnings.append(
                        f"[CSV 第 {row_num} 列] region={region!r} 不在標準分區清單內，自動推斷為「{inferred}」。"
                    )
                region = inferred

            category = (row.get("category") or "").strip()
            if category not in VALID_CATEGORIES:
                mapped = ARCGIS_TYPE_TO_CATEGORY.get(category.lower(), "飛航/冰河/其他")
                if category:
                    warnings.append(
                        f"[CSV 第 {row_num} 列] category={category!r} 不在標準類別內，歸類為「{mapped}」。"
                    )
                category = mapped

            source_url = clean_url(row.get("source_url"))
            source_title = (row.get("source_title") or "").strip() or derive_source_title(
                source_url, location_name
            )
            nationality = normalize_nationality(row.get("nationality"))
            summary_zh = (row.get("summary_zh") or "").strip()
            data_origin = (row.get("data_origin") or "").strip() or "manual_update"
            verified = (row.get("verified") or "").strip().upper()
            if verified not in ("Y", "N"):
                verified = "N"

            rec_id = (row.get("id") or "").strip()
            if not rec_id:
                date_compact = re.sub(r"[^0-9]", "", date_str) or str(year)
                digest = hashlib.sha1(
                    f"{date_str}|{location_name}|{source_url}|{lat}|{lng}".encode("utf-8")
                ).hexdigest()[:6]
                rec_id = f"{date_compact}-{slugify(location_name)}-{digest}"

            records.append(
                {
                    "id": rec_id,
                    "date": date_str,
                    "year": year,
                    "location_name": location_name,
                    "lat": lat,
                    "lng": lng,
                    "region": region,
                    "category": category,
                    "nationality": nationality,
                    "summary_zh": summary_zh,
                    "source_title": source_title,
                    "source_url": source_url,
                    "data_origin": data_origin,
                    "verified": verified,
                }
            )

    return records


def is_near_duplicate(a: dict[str, Any], b: dict[str, Any]) -> str | None:
    """Return duplicate match reason if two records match by URL or (date + proximity)."""
    url_a = normalize_url_for_dedup(a.get("source_url"))
    url_b = normalize_url_for_dedup(b.get("source_url"))
    if url_a and url_b and url_a == url_b:
        return f"相同 source_url ({url_a})"

    if a.get("date") and b.get("date") and a["date"] == b["date"]:
        lat1, lng1 = a.get("lat"), a.get("lng")
        lat2, lng2 = b.get("lat"), b.get("lng")
        if None not in (lat1, lng1, lat2, lng2):
            dist = haversine_km(lat1, lng1, lat2, lng2)
            if dist <= DEDUP_DISTANCE_KM:
                return f"同日期 ({a['date']}) 且座標距離僅 {dist:.2f} km"
    return None


def merge_and_deduplicate(
    arcgis_records: list[dict[str, Any]],
    csv_records: list[dict[str, Any]],
    warnings: list[str],
) -> tuple[list[dict[str, Any]], int]:
    """Merge ArcGIS and manual CSV records with ID override + cross-source deduplication.

    Note:
    - ArcGIS records are per-fatality points (a single multi-victim crash may share a date and
      news link across distinct OBJECTIDs), so distinct ArcGIS OBJECTIDs are preserved.
    - A CSV row sharing the exact same `id` as an ArcGIS record overrides that ArcGIS record
      (allowing manual verification/correction directly in incidents_raw.csv).
    - A new CSV row (`manual_update`) matching an existing record by normalized `source_url`
      or (same date + coordinate distance <= 1.5 km) is flagged and deduplicated.
    """
    dedup_count = 0
    arcgis_by_id: dict[str, dict[str, Any]] = {}
    ordered_arcgis: list[dict[str, Any]] = []

    for rec in arcgis_records:
        if rec["id"] in arcgis_by_id:
            dedup_count += 1
            warnings.append(f"[DEDUP] ArcGIS 內部重複 ID：{rec['id']}，略過重複項。")
            continue
        arcgis_by_id[rec["id"]] = rec
        ordered_arcgis.append(rec)

    csv_overrides: dict[str, dict[str, Any]] = {}
    csv_additions: list[dict[str, Any]] = []
    for rec in csv_records:
        if rec["id"] in arcgis_by_id:
            csv_overrides[rec["id"]] = rec
        else:
            csv_additions.append(rec)

    merged: list[dict[str, Any]] = []
    for rec in ordered_arcgis:
        if rec["id"] in csv_overrides:
            merged.append(csv_overrides[rec["id"]])
        else:
            merged.append(rec)

    # Append manual CSV additions with duplicate check:
    # - Against ArcGIS records: deduplicate by normalized source_url or (same date + proximity)
    #   so manual updates never duplicate historical ArcGIS points.
    # - Against other CSV manual records: allow distinct IDs for multi-fatality accidents
    #   ("1 point = 1 fatality"), while deduplicating exact ID or identical (date, lat, lng, summary_zh).
    seen_ids = {r["id"] for r in merged}
    seen_manual_fingerprints: set[tuple[Any, ...]] = set()
    for rec in csv_additions:
        if rec["id"] in seen_ids:
            dedup_count += 1
            warnings.append(f"[DEDUP] CSV 重複 ID：{rec['id']}，略過較後出現的紀錄。")
            continue

        fp = (rec["date"], rec["lat"], rec["lng"], rec["summary_zh"])
        if fp in seen_manual_fingerprints:
            dedup_count += 1
            warnings.append(f"[DEDUP] CSV 內部完全重複紀錄：{rec['id']}，略過重複項。")
            continue

        matched_existing: dict[str, Any] | None = None
        matched_reason: str | None = None
        for existing in merged:
            if existing.get("data_origin") != "arcgis_2022":
                continue
            reason = is_near_duplicate(rec, existing)
            if reason:
                matched_existing = existing
                matched_reason = reason
                break

        if matched_existing is not None:
            dedup_count += 1
            # Count how many ArcGIS records share that same URL to avoid collapsing multi-victim events.
            url_norm = normalize_url_for_dedup(rec.get("source_url"))
            same_url_existing = (
                sum(1 for e in merged if normalize_url_for_dedup(e.get("source_url")) == url_norm)
                if url_norm
                else 0
            )
            if (
                rec.get("verified") == "Y"
                and matched_existing.get("data_origin") == "arcgis_2022"
                and matched_existing.get("verified") != "Y"
                and same_url_existing <= 1
            ):
                idx = merged.index(matched_existing)
                merged[idx] = rec
                seen_ids.add(rec["id"])
                seen_manual_fingerprints.add(fp)
                warnings.append(
                    f"[DEDUP] 手動已核對紀錄 {rec['id']} 與 ArcGIS 紀錄 {matched_existing['id']} 重複"
                    f"（{matched_reason}），以手動已核對紀錄取代。"
                )
            else:
                warnings.append(
                    f"[DEDUP] 略過重複手動紀錄 {rec['id']}（與既有的 {matched_existing['id']} 重複：{matched_reason}）。"
                )
            continue

        merged.append(rec)
        seen_ids.add(rec["id"])
        seen_manual_fingerprints.add(fp)

    return merged, dedup_count


def validate_records(records: list[dict[str, Any]], warnings: list[str]) -> dict[str, int]:
    """Validate coordinates and fields without dropping anomalous records."""
    stats = {
        "missing_coords": 0,
        "out_of_bounds_coords": 0,
        "missing_url": 0,
    }
    for rec in records:
        rid = rec["id"]
        lat, lng = rec.get("lat"), rec.get("lng")
        if lat is None or lng is None:
            stats["missing_coords"] += 1
            warnings.append(
                f"[WARN 座標缺漏] {rid} ({rec['date']} {rec['location_name']}) 缺少經緯度，"
                "保留於 JSON 但地圖將略過繪製，建議人工補齊座標。"
            )
        elif not (ICELAND_LAT_MIN <= lat <= ICELAND_LAT_MAX and ICELAND_LNG_MIN <= lng <= ICELAND_LNG_MAX):
            stats["out_of_bounds_coords"] += 1
            warnings.append(
                f"[WARN 座標異常] {rid} ({rec['date']} {rec['location_name']}) 座標 ({lat}, {lng}) "
                f"超出冰島合理範圍 (lat {ICELAND_LAT_MIN}–{ICELAND_LAT_MAX}, lng {ICELAND_LNG_MIN}–{ICELAND_LNG_MAX})，已保留但請人工確認。"
            )

        if not rec.get("source_url"):
            stats["missing_url"] += 1

        if rec.get("region") not in VALID_REGIONS:
            warnings.append(f"[WARN 分區異常] {rid} region={rec.get('region')!r}")
        if rec.get("category") not in VALID_CATEGORIES:
            warnings.append(f"[WARN 類型異常] {rid} category={rec.get('category')!r}")

    return stats


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="合併 ArcGIS 與手動 CSV 資料，執行驗證去重並輸出 data/incidents.json。"
    )
    parser.add_argument(
        "--arcgis",
        type=Path,
        default=DEFAULT_ARCGIS_PATH,
        help=f"ArcGIS 原始 GeoJSON 路徑（預設：{DEFAULT_ARCGIS_PATH}）",
    )
    parser.add_argument(
        "--csv",
        type=Path,
        default=DEFAULT_CSV_PATH,
        help=f"人工維護 CSV 路徑（預設：{DEFAULT_CSV_PATH}）",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_PATH,
        help=f"輸出 JSON 路徑（預設：{DEFAULT_OUTPUT_PATH}）",
    )
    parser.add_argument(
        "--min-year",
        type=int,
        default=2013,
        help="納入前端資料的起始西元年份（預設：2013）",
    )
    parser.add_argument(
        "--max-year",
        type=int,
        default=2026,
        help="納入前端資料的結束西元年份（預設：2026）",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    configure_console_encoding()
    args = parse_args(argv if argv is not None else sys.argv[1:])

    warnings: list[str] = []

    if not args.arcgis.exists():
        print(
            f"[ERROR] 找不到 ArcGIS 原始檔案：{args.arcgis}\n"
            "請先執行 `python scripts/01_fetch_arcgis.py` 抓取資料。",
            file=sys.stderr,
        )
        return 1

    created_template = ensure_csv_template(args.csv)
    if created_template:
        print(f"[INFO] 尚未發現 {args.csv.name}，已建立含 13 欄表頭之 UTF-8 with BOM 範本檔：{args.csv}")

    try:
        with args.arcgis.open("r", encoding="utf-8") as fh:
            arcgis_geojson = json.load(fh)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"[ERROR] 讀取 {args.arcgis} 失敗：{exc}", file=sys.stderr)
        return 1

    raw_features = arcgis_geojson.get("features") or []
    arcgis_all: list[dict[str, Any]] = []
    for feat in raw_features:
        rec = parse_arcgis_feature(feat, warnings)
        if rec is not None:
            arcgis_all.append(rec)

    csv_all = load_manual_csv(args.csv, warnings)

    # Filter by year range
    arcgis_filtered = [r for r in arcgis_all if args.min_year <= r["year"] <= args.max_year]
    csv_filtered = [r for r in csv_all if args.min_year <= r["year"] <= args.max_year]

    merged, dedup_count = merge_and_deduplicate(arcgis_filtered, csv_filtered, warnings)

    # Sort descending by date then id for clean display
    merged.sort(key=lambda r: (r["date"], r["id"]), reverse=True)

    validation_stats = validate_records(merged, warnings)

    years_present = [r["year"] for r in merged]
    origin_counts = dict(Counter(r["data_origin"] for r in merged))
    category_counts = {cat: sum(1 for r in merged if r["category"] == cat) for cat in VALID_CATEGORIES}
    region_counts = {reg: sum(1 for r in merged if r["region"] == reg) for reg in VALID_REGIONS}
    nat_counter = Counter(r["nationality"] for r in merged)
    nationality_counts = dict(
        sorted(
            nat_counter.items(),
            key=lambda kv: (kv[0] == UNKNOWN_NATIONALITY, -kv[1], kv[0]),
        )
    )
    year_counts = dict(sorted(Counter(years_present).items()))
    mappable_count = sum(1 for r in merged if r["lat"] is not None and r["lng"] is not None)

    output_payload = {
        "metadata": {
            "generated_at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
            "filter_year_range": {"min": args.min_year, "max": args.max_year},
            "data_year_range": {
                "min": min(years_present) if years_present else None,
                "max": max(years_present) if years_present else None,
            },
            "total_records": len(merged),
            "mappable_records": mappable_count,
            "missing_coord_records": validation_stats["missing_coords"],
            "counts_by_origin": origin_counts,
            "counts_by_category": category_counts,
            "counts_by_region": region_counts,
            "counts_by_nationality": nationality_counts,
            "counts_by_year": {str(k): v for k, v in year_counts.items()},
            "attribution": (
                "原始歷史資料參考自 Kristján Hlynur Ingólfsson（ArcGIS Online, 2022），"
                "並支援透過 incidents_raw.csv 持續人工補充 2013–2026 年公開報導案例。"
            ),
            "disclaimer": (
                "本資料僅收錄公開媒體與官方公開公告報導之外籍遊客重大致命事故案例，"
                "並非冰島官方完整統計，亦可能存在報導時間差或資訊未揭露情形，僅供旅遊安全風險意識參考。"
            ),
            "official_resources": {
                "safetravel": "https://safetravel.is",
                "umferdin": "https://umferdin.is",
            },
        },
        "records": [
            {field: rec[field] for field in SCHEMA_FIELDS}
            for rec in merged
        ],
    }

    try:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("w", encoding="utf-8", newline="\n") as fh:
            json.dump(output_payload, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
    except OSError as exc:
        print(f"[ERROR] 寫入 {args.output} 失敗：{exc}", file=sys.stderr)
        return 1

    print("=" * 72)
    print("資料建置完成摘要 (02_build_data.py)")
    print("=" * 72)
    print(f"ArcGIS 來源筆數    : {len(arcgis_all)} 筆（{args.min_year}–{args.max_year} 篩選後 {len(arcgis_filtered)} 筆）")
    print(f"CSV 人工紀錄筆數   : {len(csv_all)} 筆（{args.min_year}–{args.max_year} 篩選後 {len(csv_filtered)} 筆）")
    print(f"去重略過／取代筆數 : {dedup_count} 筆")
    print(f"最終輸出總筆數     : {len(merged)} 筆（具座標可繪製：{mappable_count} 筆，缺座標：{validation_stats['missing_coords']} 筆）")
    if years_present:
        print(f"實際資料年份區間   : {min(years_present)}–{max(years_present)}")
        print("各年份分布         : " + ", ".join(f"{y}:{c}" for y, c in year_counts.items()))
    print("各事故類型分布     : " + ", ".join(f"{k}:{v}" for k, v in category_counts.items()))
    print("各冰島分區分布     : " + ", ".join(f"{k}:{v}" for k, v in region_counts.items() if v > 0))
    print("各國籍分布         : " + ", ".join(f"{k}:{v}" for k, v in nationality_counts.items()))
    print(f"輸出檔案           : {args.output}")

    if warnings:
        print(f"\n--- 警告訊息（共 {len(warnings)} 則）---")
        for msg in warnings:
            print(f"  {msg}")
    print("=" * 72)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
