#!/usr/bin/env python3
"""国土数値情報 N02（鉄道）+ N03（行政区域）から一都三県の全駅ネットワークを生成する。
使い方: build_data.py <N02_Station.geojson> <N03 geojson...> > data.js
出典: 国土交通省 国土数値情報（CC BY 4.0）を加工。
"""
import json, math, sys, collections, hashlib, csv

PREFS = {"11": "埼玉", "12": "千葉", "13": "東京", "14": "神奈川"}

def load_polygons(paths):
    """[(pref, bbox, rings)] rings=[outer, hole...]"""
    polys = []
    for path in paths:
        d = json.load(open(path))
        for f in d["features"]:
            p = f["properties"]
            code = str(p.get("N03_007", ""))[:2]
            pref = PREFS.get(code)
            if not pref:
                continue
            g = f["geometry"]
            geoms = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
            for rings in geoms:
                xs = [c[0] for c in rings[0]]; ys = [c[1] for c in rings[0]]
                polys.append((pref, (min(xs), min(ys), max(xs), max(ys)), rings))
    return polys

def in_ring(x, y, ring):
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]; x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            if x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
                inside = not inside
    return inside

def prefecture_of(x, y, polys):
    for pref, (x0, y0, x1, y1), rings in polys:
        if x0 <= x <= x1 and y0 <= y <= y1 and in_ring(x, y, rings[0]):
            if any(in_ring(x, y, hole) for hole in rings[1:]):
                continue
            return pref
    return None

def hav(a, b):
    R = 6371.0
    la1, lo1 = math.radians(a[1]), math.radians(a[0])
    la2, lo2 = math.radians(b[1]), math.radians(b[0])
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))

COMPANY_SHORT = {
    "東日本旅客鉄道": "JR", "東海旅客鉄道": "JR", "東京地下鉄": "東京メトロ",
    "東京都": "都営", "横浜市": "横浜市営", "千葉都市モノレール": "千葉モノレール",
    "多摩都市モノレール": "多摩モノレール", "ゆりかもめ": "ゆりかもめ",
    "東京臨海高速鉄道": "りんかい線", "首都圏新都市鉄道": "つくばエクスプレス",
}
PALETTE = ["#e60012","#0072bc","#00a040","#f68b1e","#8f76d6","#dd0077","#00ac9a",
           "#b8860b","#4169e1","#228b22","#ff69b4","#696969","#c71585","#2e8b57"]

def speed_dwell(typ, company, route):
    if typ == "21":  # 路面電車
        return 18, 0.4
    if typ in ("14", "15", "16", "22", "23", "24"):  # モノレール・新交通
        return 35, 0.5
    if typ == "13":  # 鋼索鉄道
        return 12, 0.5
    if company in ("東京地下鉄",) or (company == "東京都" and "線" in route):
        return 36, 0.5
    if company == "横浜市":
        return 38, 0.5
    if company in ("東日本旅客鉄道", "東海旅客鉄道"):
        if route in ("久留里線", "烏山線", "水郡線"):
            return 45, 0.5
        return 68, 0.5
    return 55, 0.5

def load_kana(path):
    """駅名 -> [(都道府県コード, lat, lng, よみ)]"""
    by_name = collections.defaultdict(list)
    if not path:
        return by_name
    with open(path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            if row.get("closed") == "1":
                continue
            entry = (int(row["prefecture"]), float(row["lat"]), float(row["lng"]), row["name_kana"])
            by_name[row["original_name"]].append(entry)
            if row["name"] != row["original_name"]:
                by_name[row["name"]].append(entry)
    return by_name

def main():
    args = sys.argv[1:]
    kana_path = None
    if "--kana" in args:
        i = args.index("--kana"); kana_path = args[i + 1]; del args[i:i + 2]
    station_path, n03_paths = args[0], args[1:]
    kana_by_name = load_kana(kana_path)
    polys = load_polygons(n03_paths)
    d = json.load(open(station_path))

    # 駅グループ（同一駅）ごとに集約
    groups = {}   # gcode -> {names, coords, pref}
    route_stations = collections.defaultdict(list)  # (company,route,type) -> [gcode]
    for f in d["features"]:
        p = f["properties"]
        if p["N02_002"] == "1":  # 新幹線は除外
            continue
        coords = f["geometry"]["coordinates"]
        lon = sum(c[0] for c in coords) / len(coords)
        lat = sum(c[1] for c in coords) / len(coords)
        if not (138.8 < lon < 141.1 and 34.7 < lat < 36.4):
            continue
        pref = prefecture_of(lon, lat, polys)
        if not pref:
            continue
        g = p["N02_005g"]
        if g not in groups:
            groups[g] = {"names": collections.Counter(), "lon": lon, "lat": lat, "pref": pref}
        groups[g]["names"][p["N02_005"]] += 1
        key = (p["N02_004"], p["N02_003"], p["N02_001"])
        if g not in route_stations[key]:
            route_stations[key].append(g)

    # 同名で800m以内の駅グループは同一駅として統合（東京・池袋など）
    parent = {g: g for g in groups}
    def find(g):
        while parent[g] != g:
            parent[g] = parent[parent[g]]; g = parent[g]
        return g
    by_name = collections.defaultdict(list)
    for g, info in groups.items():
        by_name[info["names"].most_common(1)[0][0]].append(g)
    for name, gs in by_name.items():
        for i, a in enumerate(gs):
            for b in gs[i + 1:]:
                if hav((groups[a]["lon"], groups[a]["lat"]), (groups[b]["lon"], groups[b]["lat"])) <= 0.8:
                    parent[find(a)] = find(b)
    merged = {}
    for g, info in groups.items():
        r = find(g)
        if r not in merged:
            merged[r] = {"names": collections.Counter(), "lons": [], "lats": [], "pref": info["pref"]}
        merged[r]["names"].update(info["names"])
        merged[r]["lons"].append(info["lon"]); merged[r]["lats"].append(info["lat"])
    groups = {r: {"names": m["names"], "lon": sum(m["lons"]) / len(m["lons"]),
                  "lat": sum(m["lats"]) / len(m["lats"]), "pref": m["pref"]}
              for r, m in merged.items()}
    route_stations = {k: list(dict.fromkeys(find(g) for g in gs))
                      for k, gs in route_stations.items()}

    # 表示名（同名駅は県名で区別）
    base = {g: info["names"].most_common(1)[0][0] for g, info in groups.items()}
    name_count = collections.Counter(base.values())
    display = {}
    for g, info in groups.items():
        n = base[g]
        display[g] = f"{n}（{info['pref']}）" if name_count[n] > 1 else n
    # それでも重なる場合は連番
    seen = collections.Counter()
    for g in sorted(display, key=lambda g: display[g]):
        seen[display[g]] += 1
        if seen[display[g]] > 1:
            display[g] = f"{display[g]}{seen[display[g]]}"

    gcodes = sorted(groups, key=lambda g: display[g])
    idx = {g: i for i, g in enumerate(gcodes)}
    pref_code = {v: int(k) for k, v in PREFS.items()}
    KANA_OVERRIDE = {
        "YRP野比": "わいあーるぴーのび", "ベイサイド･ステーション": "べいさいどすてーしょん",
        "モノレール浜松町": "ものれーるはままつちょう",
        "リゾートゲートウェイ･ステーション": "りぞーとげーとうぇいすてーしょん",
        "上強羅": "かみごうら", "中強羅": "なかごうら", "保土ヶ谷": "ほどがや",
        "公園上": "こうえんうえ", "公園下": "こうえんした", "北茅ヶ崎": "きたちまがさき",
        "千駄ヶ谷": "せんだがや", "南阿佐ヶ谷": "みなみあさがや", "四ツ谷": "よつや",
        "大山ケーブル": "おおやまけーぶる", "大山寺": "おおやまでら", "市ヶ谷": "いちがや",
        "御岳山": "みたけさん", "成田空港": "なりたくうこう", "押上": "おしあげ",
        "早雲山": "そううんざん", "明治神宮前": "めいじじんぐうまえ",
        "東京ディズニーシー･ステーション": "とうきょうでぃずにーしーすてーしょん",
        "東京ディズニーランド･ステーション": "とうきょうでぃずにーらんどすてーしょん",
        "清滝": "きよたき", "滝本": "たきもと", "獨協大学前": "どっきょうだいがくまえ",
        "空港第2ビル": "くうこうだいにびる", "笹塚": "ささづか",
        "羽田空港第1ターミナル": "はねだくうこうだいいちたーみなる",
        "羽田空港第1・第2ターミナル": "はねだくうこうだいいちだいにたーみなる",
        "羽田空港第2ターミナル": "はねだくうこうだいにたーみなる",
        "羽田空港第3ターミナル": "はねだくうこうだいさんたーみなる",
        "茅ヶ崎": "ちがさき", "西ヶ原": "にしがはら", "阿佐ヶ谷": "あさがや",
        "阿夫利神社": "あふりじんじゃ", "霞ヶ関": "かすみがせき", "高尾山": "たかおさん",
    }
    def kana_of(g):
        name = base[g]
        if name in KANA_OVERRIDE:
            return KANA_OVERRIDE[name]
        cands = [c for c in kana_by_name.get(name, []) if c[0] == pref_code[groups[g]["pref"]]]
        if cands:
            c = min(cands, key=lambda c: hav((groups[g]["lon"], groups[g]["lat"]), (c[2], c[1])))
            if hav((groups[g]["lon"], groups[g]["lat"]), (c[2], c[1])) <= 3:
                return c[3]
        return ""
    stations_out = [[display[g], round(groups[g]["lat"], 5), round(groups[g]["lon"], 5), kana_of(g)]
                    for g in gcodes]
    coord = {g: (groups[g]["lon"], groups[g]["lat"]) for g in gcodes}

    edges = []
    line_names = set()
    for (company, route, typ), gs in sorted(route_stations.items()):
        if len(gs) < 2:
            continue
        short = COMPANY_SHORT.get(company, company)
        line_name = route if short in route else f"{short}{route}"
        line_names.add(line_name)
        color = PALETTE[int(hashlib.md5(line_name.encode()).hexdigest(), 16) % len(PALETTE)]
        speed, dwell = speed_dwell(typ, company, route)
        # 相対近傍グラフで隣接駅を推定
        dist = {}
        for i, a in enumerate(gs):
            for b in gs[i + 1:]:
                dist[(a, b)] = dist[(b, a)] = hav(coord[a], coord[b])
        for i, a in enumerate(gs):
            for b in gs[i + 1:]:
                dab = dist[(a, b)]
                if dab > 15:
                    continue
                if any(c not in (a, b) and max(dist[(a, c)], dist[(b, c)]) < dab for c in gs):
                    continue
                mins = max(1.0, dab / speed * 60 + dwell)
                edges.append([idx[a], idx[b], line_name, color, round(mins, 1)])

    # 近接駅同士の徒歩連絡（500m以内、近い順に最大3件）
    grid = collections.defaultdict(list)
    for g in gcodes:
        grid[(int(coord[g][0] * 50), int(coord[g][1] * 50))].append(g)
    walk_pairs = set()
    for g in gcodes:
        cx, cy = int(coord[g][0] * 50), int(coord[g][1] * 50)
        near = []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for h in grid.get((cx + dx, cy + dy), []):
                    if h != g:
                        dd = hav(coord[g], coord[h])
                        if dd <= 0.5:
                            near.append((dd, h))
        for dd, h in sorted(near)[:3]:
            walk_pairs.add(tuple(sorted((g, h))) + (round(dd, 3),))
    for a, b, dd in sorted(walk_pairs):
        edges.append([idx[a], idx[b], "__walk", "#999999", round(dd / 0.08 + 2, 1)])

    terminals = ["東京","新宿","渋谷","池袋","品川","上野","秋葉原","新橋","有楽町","大手町","銀座","六本木",
                 "横浜","川崎","武蔵小杉","大宮","千葉","船橋","柏","立川","吉祥寺","町田","藤沢","大船",
                 "小田原","本厚木","海老名","相模大野","登戸","溝の口","自由が丘","二子玉川","下北沢","中野",
                 "高田馬場","日暮里","北千住","錦糸町","新木場","羽田空港第1・第2ターミナル","成田空港",
                 "浦和","川越","所沢","熊谷","春日部","越谷","松戸","市川","津田沼","蘇我","木更津","成田",
                 "八王子","府中","調布","三鷹","国分寺","大崎","五反田","目黒","恵比寿","代々木","新百合ヶ丘",
                 "たまプラーザ","あざみ野","センター南","戸塚","関内","桜木町","金沢文庫","横須賀中央","久里浜"]
    terminals = [t for t in terminals if t in set(display.values())]

    info = {"stations": len(stations_out), "lines": len(line_names),
            "source": "駅・路線データ：国土交通省 国土数値情報 鉄道データ（2025年度版）・行政区域データ（2026年版）を加工（CC BY 4.0）。駅名の読みは station_database（Seo-4d696b75、CC BY 4.0）を使用。新幹線は除外。所要時間は駅間距離と路線種別からの概算で、各駅停車を前提とします。"}
    out = []
    out.append("// 一都三県の全駅ネットワーク（tools/build_data.py で生成）")
    out.append("// 出典: 国土交通省 国土数値情報（CC BY 4.0）を加工")
    out.append("const DATA_INFO = " + json.dumps(info, ensure_ascii=False) + ";")
    out.append("const STATIONS = " + json.dumps(stations_out, ensure_ascii=False, separators=(",", ":")) + ";")
    out.append("const EDGES = " + json.dumps(edges, ensure_ascii=False, separators=(",", ":")) + ";")
    out.append("const TERMINALS = new Set(" + json.dumps(terminals, ensure_ascii=False) + ");")
    sys.stdout.write("\n".join(out) + "\n")
    print(f"stations={len(stations_out)} lines={len(line_names)} edges={len(edges)}", file=sys.stderr)

if __name__ == "__main__":
    main()
