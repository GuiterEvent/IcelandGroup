#!/usr/bin/env python3
"""Fetch historical Iceland tourist fatality records from ArcGIS Online.

Item ID (default): 7405ae891a054eb58a369aae5972d481
Author: Kristján Hlynur Ingólfsson (ArcGIS Online, 2022)

Usage:
    python scripts/01_fetch_arcgis.py --dry-run
    python scripts/01_fetch_arcgis.py
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path
from typing import Any

DEFAULT_ITEM_ID = "7405ae891a054eb58a369aae5972d481"
ARCGIS_ITEM_URL = "https://www.arcgis.com/sharing/rest/content/items/{item_id}?f=json"
USER_AGENT = "IcelandSafetyMapFetcher/1.0 (+https://guiterevent.github.io/IcelandGroup/)"

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUTPUT = PROJECT_ROOT / "data" / "sources" / "arcgis_raw.geojson"


def configure_console_encoding() -> None:
    """Ensure UTF-8 output on Windows terminals (cp950/cp1252) without crashing."""
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass


def fetch_json(url: str, timeout: int = 30) -> dict[str, Any]:
    """Fetch and parse JSON from a URL with clear error reporting."""
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json, application/geo+json;q=0.9, */*;q=0.8",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            status = getattr(resp, "status", 200)
            charset = resp.headers.get_content_charset() or "utf-8"
            raw = resp.read().decode(charset, errors="replace")
            if status >= 400:
                raise RuntimeError(f"HTTP {status} when requesting {url}")
    except urllib.error.HTTPError as exc:
        body = ""
        try:
            body = exc.read().decode("utf-8", errors="replace")[:400]
        except Exception:
            pass
        raise RuntimeError(f"HTTP 錯誤 ({exc.code} {exc.reason})：{url}\n回應片段：{body}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"網路連線失敗 ({exc.reason})：{url}") from exc
    except TimeoutError as exc:
        raise RuntimeError(f"連線逾時（>{timeout}s）：{url}") from exc

    try:
        data = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"JSON 解析失敗：{url}\n原因：{exc}\n內容前 300 字：{raw[:300]}") from exc

    if isinstance(data, dict) and "error" in data:
        err = data["error"]
        code = err.get("code", "unknown")
        msg = err.get("message", str(err))
        details = err.get("details", [])
        detail_str = f" ({'; '.join(map(str, details))})" if details else ""
        raise RuntimeError(f"ArcGIS API 回傳錯誤 [code={code}]：{msg}{detail_str}")

    return data


def format_epoch_ms(ms: Any) -> str:
    """Convert epoch milliseconds to YYYY-MM-DD (UTC) if valid."""
    if isinstance(ms, (int, float)) and not isinstance(ms, bool):
        # Heuristic: ArcGIS date fields are typically epoch ms (10..13 digits, or negative before 1970)
        if abs(ms) > 10_000_000_000:
            try:
                return dt.datetime.fromtimestamp(ms / 1000.0, tz=dt.timezone.utc).strftime("%Y-%m-%d")
            except (OverflowError, OSError, ValueError):
                pass
    return str(ms)


def resolve_layer_url(service_url: str, layer_index: int) -> str:
    """Build the FeatureServer layer URL without duplicating a trailing layer index."""
    cleaned = service_url.rstrip("/")
    if re.search(r"/\d+$", cleaned):
        return cleaned
    return f"{cleaned}/{layer_index}"


def fetch_all_geojson(layer_url: str, timeout: int = 30) -> dict[str, Any]:
    """Query all features from an ArcGIS FeatureServer layer in GeoJSON (WGS84)."""
    base_params = {
        "where": "1=1",
        "outFields": "*",
        "outSR": "4326",
        "f": "geojson",
    }

    all_features: list[dict[str, Any]] = []
    offset = 0
    page = 0
    first_payload: dict[str, Any] | None = None

    while True:
        page += 1
        params = dict(base_params)
        if offset > 0:
            params["resultOffset"] = str(offset)
        query_url = f"{layer_url}/query?{urllib.parse.urlencode(params)}"
        payload = fetch_json(query_url, timeout=timeout)

        if first_payload is None:
            first_payload = payload

        features = payload.get("features")
        if not isinstance(features, list):
            raise RuntimeError(
                f"ArcGIS 回傳格式缺少 features 陣列，頂層鍵值為：{list(payload.keys())}"
            )

        all_features.extend(features)
        exceeded = bool(
            payload.get("exceededTransferLimit")
            or (isinstance(payload.get("properties"), dict) and payload["properties"].get("exceededTransferLimit"))
        )
        if not exceeded or not features or page >= 50:
            break
        offset += len(features)

    result = dict(first_payload or {"type": "FeatureCollection"})
    result["type"] = "FeatureCollection"
    result["features"] = all_features
    return result


def extract_year_from_value(val: Any) -> int | None:
    """Best-effort extraction of a 4-digit year (1900..2100) from an ArcGIS attribute value."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        # Epoch milliseconds
        if abs(val) > 10_000_000_000:
            try:
                y = dt.datetime.fromtimestamp(val / 1000.0, tz=dt.timezone.utc).year
                if 1900 <= y <= 2100:
                    return y
            except (OverflowError, OSError, ValueError):
                return None
        # Direct year integer
        if 1900 <= int(val) <= 2100 and float(val).is_integer():
            return int(val)
        return None

    text = str(val).strip()
    if not text:
        return None
    # Match YYYY (prefer 19xx or 20xx)
    m = re.search(r"(?<!\d)(19\d{2}|20\d{2})(?!\d)", text)
    if m:
        return int(m.group(1))
    return None


def summarize_geojson(geojson: dict[str, Any], item_meta: dict[str, Any], layer_url: str) -> None:
    """Print field names, sample values, total count, geometry stats, and year distribution."""
    features = geojson.get("features", [])
    total = len(features)

    print("=" * 72)
    print("ArcGIS Online 資料抓取摘要")
    print("=" * 72)
    print(f"Item 標題      : {item_meta.get('title', '(unknown)')}")
    print(f"Item 擁有者    : {item_meta.get('owner', '(unknown)')}")
    print(f"Item 類型      : {item_meta.get('type', '(unknown)')}")
    print(f"最後修改時間   : {format_epoch_ms(item_meta.get('modified'))}")
    print(f"FeatureServer  : {layer_url}")
    print(f"總筆數         : {total}")

    valid_geom = 0
    field_order: list[str] = []
    field_non_empty: Counter[str] = Counter()
    field_samples: dict[str, list[str]] = {}
    field_types: dict[str, set[str]] = {}

    for feat in features:
        geom = feat.get("geometry")
        if isinstance(geom, dict) and geom.get("coordinates"):
            valid_geom += 1
        props = feat.get("properties") or {}
        for key, val in props.items():
            if key not in field_types:
                field_order.append(key)
                field_types[key] = set()
                field_samples[key] = []
            if val is not None and str(val).strip() != "":
                field_non_empty[key] += 1
                field_types[key].add(type(val).__name__)
                if len(field_samples[key]) < 3:
                    sample_str = str(val).replace("\r", " ").replace("\n", " ").strip()
                    if len(sample_str) > 80:
                        sample_str = sample_str[:77] + "..."
                    if sample_str not in field_samples[key]:
                        field_samples[key].append(sample_str)

    print(f"有效幾何筆數   : {valid_geom} / {total}")
    print("\n--- 屬性欄位清單 ---")
    for key in field_order:
        types_str = "/".join(sorted(field_types[key])) or "null"
        samples = " | ".join(field_samples[key]) if field_samples[key] else "(空)"
        print(f"  - {key:<24} 非空: {field_non_empty[key]:>3}/{total}  型別: {types_str:<10} 範例: {samples}")

    # Detect candidate year/date fields and show year distribution
    candidate_fields = [
        k for k in field_order
        if any(tok in k.lower() for tok in ("year", "date", "ár", "ar", "dag", "time", "timi", "tími"))
    ]
    if not candidate_fields:
        candidate_fields = field_order

    print("\n--- 年份與時間範圍分析 ---")
    shown_any = False
    for field in candidate_fields:
        years: list[int] = []
        for feat in features:
            val = (feat.get("properties") or {}).get(field)
            y = extract_year_from_value(val)
            if y is not None:
                years.append(y)
        if not years:
            continue
        shown_any = True
        counts = Counter(years)
        min_y, max_y = min(years), max(years)
        print(f"欄位 `{field}`：有效年份 {len(years)}/{total} 筆，時間範圍 {min_y}–{max_y}")
        dist_str = ", ".join(f"{y}:{counts[y]}" for y in sorted(counts))
        print(f"  各年筆數：{dist_str}")

        # Highlight 2015–2022 coverage
        y2015_2022 = {y: counts.get(y, 0) for y in range(2015, 2023)}
        missing_15_22 = [y for y, c in y2015_2022.items() if c == 0]
        total_15_22 = sum(y2015_2022.values())
        print(
            f"  2015–2022 合計：{total_15_22} 筆"
            + (f"（缺漏年份：{missing_15_22}）" if missing_15_22 else "（每年皆有紀錄）")
        )

    if not shown_any:
        print("（未能從現有欄位自動辨識西元年份，請檢視上方欄位範例。）")
    print("=" * 72)


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="從 ArcGIS Online 抓取冰島外籍遊客重大事故歷史資料並儲存為 GeoJSON。"
    )
    parser.add_argument(
        "--item-id",
        default=DEFAULT_ITEM_ID,
        help=f"ArcGIS Online Item ID（預設：{DEFAULT_ITEM_ID}）",
    )
    parser.add_argument(
        "--layer-index",
        type=int,
        default=0,
        help="FeatureServer 圖層索引（預設：0）",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT,
        help=f"輸出 GeoJSON 路徑（預設：{DEFAULT_OUTPUT}）",
    )
    parser.add_argument(
        "--timeout",
        type=int,
        default=30,
        help="HTTP 請求逾時秒數（預設：30）",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="僅查詢並印出摘要，不寫入輸出檔案。",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    configure_console_encoding()
    args = parse_args(argv if argv is not None else sys.argv[1:])

    meta_url = ARCGIS_ITEM_URL.format(item_id=urllib.parse.quote(args.item_id))
    print(f"[1/3] 讀取 ArcGIS Item Metadata：{meta_url}")
    try:
        item_meta = fetch_json(meta_url, timeout=args.timeout)
    except RuntimeError as exc:
        print(f"[ERROR] 無法取得 ArcGIS Item Metadata：{exc}", file=sys.stderr)
        return 1

    service_url = item_meta.get("url")
    if not service_url:
        print(
            "[ERROR] ArcGIS Item Metadata 中找不到 `url` 欄位（此 Item 可能不是 Feature Service，"
            f"type={item_meta.get('type')!r}）。",
            file=sys.stderr,
        )
        return 1

    layer_url = resolve_layer_url(service_url, args.layer_index)
    print(f"[2/3] 抓取 FeatureServer 圖層（WGS84 GeoJSON）：{layer_url}/query")
    try:
        geojson = fetch_all_geojson(layer_url, timeout=args.timeout)
    except RuntimeError as exc:
        print(f"[ERROR] 抓取 FeatureServer 資料失敗：{exc}", file=sys.stderr)
        return 1

    # Embed non-intrusive fetch provenance metadata for traceability
    geojson["_fetch_metadata"] = {
        "fetched_at": dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z"),
        "item_id": args.item_id,
        "item_title": item_meta.get("title"),
        "item_owner": item_meta.get("owner"),
        "item_modified": item_meta.get("modified"),
        "layer_url": layer_url,
    }

    summarize_geojson(geojson, item_meta, layer_url)

    if args.dry_run:
        print("[3/3] --dry-run 模式：略過寫入檔案。")
        return 0

    try:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with args.output.open("w", encoding="utf-8", newline="\n") as fh:
            json.dump(geojson, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
    except OSError as exc:
        print(f"[ERROR] 寫入檔案失敗 ({args.output})：{exc}", file=sys.stderr)
        return 1

    print(f"[3/3] 已儲存原始 GeoJSON 至：{args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
