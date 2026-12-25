#!/usr/bin/env python3
"""Trip Board (M56) — 옛 서버의 데이터를 새 서버로 옮긴다.

옛 서버의 폴더를 통째로 복사하지 않는다. 이 앱이 만드는 파일만, 내용까지 맞는지
확인하고 골라 옮긴다. PHP·스크립트·링크·모르는 파일은 하나도 넘어오지 않고,
무엇을 건너뛰었는지 전부 알려 준다.

    # 옛 api/data 폴더에 무엇이 있는지만 본다 (아무것도 쓰지 않는다)
    python3 -I import-data.py /mnt/usb/api/data

    # 옛 default 세션에서 오사카 여행만 새 osaka 세션으로 옮긴다
    sudo python3 -I import-data.py /mnt/usb/api/data --from default --to osaka --trip "오사카 3박 4일"

옛 서버는 여행을 전부 한 세션에 담았고, 새 서버는 여행마다 일행이 다르다. 통째로 옮기면
오사카 일행이 제주 여행까지 본다. 그래서 여행이 둘 이상이면 어느 것인지 말해야 옮긴다.
고른 여행의 카드·일정·메모·그림·사진·백업만 가고 나머지는 이름도 넘어가지 않는다.

M46 이전 모양(data.json이 바로 있는 폴더)도 알아서 default로 읽는다.
"""

import argparse
import json
import os
import re
import sys
from pathlib import Path

SESSION = re.compile(r"[a-z0-9][a-z0-9-]{0,31}\Z")
PHOTO = re.compile(r"[A-Za-z0-9_-]{6,64}\.jpg\Z")
DAILY = re.compile(r"workspace-\d{8}\.json\Z")
BACKUP = re.compile(r"data\.backup\.\d\.json\Z")
MAX_JSON = 10 * 1024 * 1024 + 64 * 1024  # data.php의 상한 + 봉투
MAX_PHOTO = 600 * 1024  # image.php의 상한
PEOPLE = ("song", "hoyabom", "p3", "p4", "p5", "p6", "p7", "p8")  # site.php의 TB_PROFILE_IDS
# 여행에 딸린 것들 — 저마다 `tripId`를 든다 (src/types/models.ts의 Workspace)
OWNED = ("sheets", "columns", "cards", "days", "entries", "memos", "drawPages")


def shown(text):
    """터미널에 찍어도 되는 글자만. 사람이 지은 파일 이름과 제목에는 무엇이든 들어 있을 수 있다."""
    return "".join(c if c.isprintable() else "\ufffd" for c in str(text))


def not_json(token):
    raise ValueError(f"JSON이 아닌 수: {token}")


def read_json(path):
    if path.stat().st_size > MAX_JSON:
        raise ValueError("너무 큽니다")
    # 파이썬은 NaN을 받아 주지만 PHP는 못 읽는다 — 옮기면 빈 여행으로 보인다.
    value = json.loads(path.read_text(encoding="utf-8"), parse_constant=not_json)
    if not isinstance(value, dict):
        raise ValueError("JSON 객체가 아닙니다")
    return value


def envelope(path):
    """data.json과 그 백업들. 아는 칸만 남긴다."""
    raw = read_json(path)
    data = raw.get("data")
    if type(raw.get("version")) is not int or not isinstance(data, dict):
        raise ValueError("version/data가 없습니다")
    if data.get("schemaVersion") != 1:
        raise ValueError("schemaVersion 1이 아닙니다")
    out = {"version": raw["version"], "updatedAt": int(raw.get("updatedAt") or 0)}
    out["restoredAt"] = int(raw.get("restoredAt") or 0)
    out["data"] = data
    return out


def session_meta(path):
    raw = read_json(path)
    out = {}
    if isinstance(raw.get("label"), str):
        out["label"] = raw["label"][:60]
    if isinstance(raw.get("archived"), bool):
        out["archived"] = raw["archived"]
    if isinstance(raw.get("createdAt"), int):
        out["createdAt"] = raw["createdAt"]
    return out


def profiles(path):
    raw = read_json(path)
    out = {}
    for who in PEOPLE:
        row = raw.get(who)
        if isinstance(row, dict):
            kept = {k: row[k][:60] for k in ("label", "avatar") if isinstance(row.get(k), str)}
            if row.get("left") is True:
                kept["left"] = True
            if kept:
                out[who] = kept
    return out


def photo(path):
    size = path.stat().st_size
    if size > MAX_PHOTO:
        raise ValueError("사진 상한(600KB)보다 큽니다")
    with path.open("rb") as file:
        if file.read(3) != b"\xff\xd8\xff":
            raise ValueError("JPEG이 아닙니다")
    return path  # 수천 장을 한꺼번에 들고 있지 않는다


def mapping(value):
    return value if isinstance(value, dict) else {}


def trips_of(data):
    return {k: v for k, v in mapping(data.get("trips")).items() if isinstance(v, dict)}


def title_of(trip):
    return str(trip.get("title") or "(이름 없음)")


def only_trips(data, ids):
    """고른 여행에 딸린 것만 남긴 사본. 앱의 `sync/tripSubset.ts`와 같은 규칙이다."""
    out = {"schemaVersion": 1, "trips": {k: v for k, v in trips_of(data).items() if k in ids}}
    for name in OWNED:
        if name in data or name in OWNED[:5]:  # 뒤의 둘은 나중에 생긴 칸이라 없을 수 있다
            out[name] = {k: v for k, v in mapping(data.get(name)).items()
                         if isinstance(v, dict) and v.get("tripId") in ids}
    # 지운 기록에는 제목도 여행도 없다(id와 시각뿐). 버리면 옛 폰이 지운 카드를 되살린다.
    tombs = data.get("tombstones")
    out["tombstones"] = tombs if isinstance(tombs, list) else []
    if "seenBy" in data:
        out["seenBy"] = {k: v for k, v in mapping(data["seenBy"]).items() if belongs(k, ids, out["cards"])}
    return out


def belongs(key, ids, cards):
    """읽은 기록의 열쇠: `song` / `memo:<여행>:<사람>` / `card:<카드>:<사람>`."""
    kind, _, rest = key.partition(":")
    owner = rest.rpartition(":")[0]
    return not rest or (kind == "memo" and owner in ids) or (kind == "card" and owner in cards)


def photo_ids(data):
    """이 데이터가 가리키는 사진. 앱의 `referencedPhotoIds`와 같은 규칙이다."""
    ids = set()
    for name in ("cards", "memos"):
        for row in mapping(data.get(name)).values():
            photos = mapping(row).get("photos")
            ids.update(mapping(p).get("id") for p in (photos if isinstance(photos, list) else []))
    for page in mapping(data.get("drawPages")).values():
        page = mapping(page)
        ids.add(mapping(page.get("background")).get("photoId"))
        ids.update(mapping(e).get("photoId") for e in mapping(page.get("elements")).values())
    return ids


def pick(keep, wanted):
    """옮길 것에서 고른 여행만 남긴다. 옛 백업에도 다른 여행이 들어 있으므로 함께 거른다."""
    out, photos = {}, set()
    for rel, value in keep.items():
        if rel.name == "session.json" or rel.parts[0] == "photos":
            continue  # 세션 이름은 옛 묶음의 것이고, 사진은 아래에서 고른다
        if rel.name != "profiles.json":
            wrapped = json.loads(value)
            if not trips_of(wrapped["data"]).keys() & wanted:
                continue  # 이 여행을 만들기 전의 백업
            wrapped["data"] = only_trips(wrapped["data"], wanted)
            photos |= photo_ids(wrapped["data"])
            value = packed(wrapped)
        out[rel] = value
    out.update({rel: v for rel, v in keep.items() if rel.parts[0] == "photos" and rel.stem in photos})
    return out


def packed(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()


def reader_for(rel):
    """이 상대 경로를 읽을 함수. 모르는 파일이면 None."""
    parts = rel.parts
    if len(parts) == 1:
        if parts[0] == "data.json" or BACKUP.match(parts[0]):
            return envelope
        return {"session.json": session_meta, "profiles.json": profiles}.get(parts[0])
    if len(parts) == 2 and parts[0] == "daily" and DAILY.match(parts[1]):
        return envelope
    if len(parts) == 2 and parts[0] == "photos" and PHOTO.match(parts[1]):
        return photo
    return None


def scan(folder):
    """(옮길 것 {상대경로: 내용 또는 옛 파일}, 건너뛴 것 [(상대경로, 이유)])"""
    keep, skipped = {}, []
    for root, dirs, files in os.walk(folder, followlinks=False):
        base = Path(root)
        for name in list(dirs):
            if (base / name).is_symlink():
                dirs.remove(name)
                skipped.append(((base / name).relative_to(folder), "링크"))
        for name in sorted(files):
            path = base / name
            rel = path.relative_to(folder)
            if rel.name == ".lock":
                continue
            if path.is_symlink() or not path.is_file():
                skipped.append((rel, "링크 또는 특수 파일"))
                continue
            reader = reader_for(rel)
            if reader is None:
                skipped.append((rel, "이 앱의 파일이 아님"))
                continue
            try:
                value = reader(path)
                if not isinstance(value, Path):
                    value = packed(value)
            except Exception as err:  # 파일 하나가 무엇으로 망가졌든 나머지는 옮긴다
                skipped.append((rel, f"내용이 이상함: {type(err).__name__} {err}"))
                continue
            keep[rel] = value
    return keep, skipped


def sources(root):
    """{세션 id: 폴더}. M46 이전 모양은 default 하나다."""
    sessions = root / "sessions"
    if sessions.is_dir():
        return {p.name: p for p in sorted(sessions.iterdir())
                if p.is_dir() and not p.is_symlink() and SESSION.match(p.name)}
    return {"default": root} if (root / "data.json").is_file() else {}


def current(keep):
    raw = keep.get(Path("data.json"))
    return json.loads(raw)["data"] if raw else {}


def choose(trips, asked):
    """제목이나 id로 고른 여행의 id들. 헷갈리면 고르지 않고 멈춘다."""
    wanted = set()
    for text in asked:
        hits = [k for k, t in trips.items() if text == k or text.strip() == title_of(t).strip()]
        if not hits:
            sys.exit(f"'{shown(text)}' 여행이 없습니다. 위 목록의 제목이나 id를 그대로 적어 주세요.")
        if len(hits) > 1:
            sys.exit(f"'{shown(text)}'가 여럿입니다. id로 골라 주세요: {', '.join(map(shown, hits))}")
        wanted.add(hits[0])
    return wanted


def report(name, keep, skipped):
    photos = sum(1 for rel in keep if rel.parts[0] == "photos")
    daily = sum(1 for rel in keep if rel.parts[0] == "daily")
    data = current(keep)
    trips = trips_of(data)
    print(f"[{name}] 여행 {len(trips)}개")
    for key, trip in trips.items():
        cards = sum(1 for c in mapping(data.get("cards")).values() if mapping(c).get("tripId") == key)
        print(f"    · {shown(title_of(trip))} — 카드 {cards}개 (id {shown(key)})")
    print(f"    사진 {photos}장, 일일 백업 {daily}일치, 건너뜀 {len(skipped)}개")
    for rel, why in skipped[:50]:
        print(f"    - {shown(rel)} ({shown(why)})")
    if len(skipped) > 50:
        print(f"    … 외 {len(skipped) - 50}개")


def main():
    args = argparse.ArgumentParser(description="옛 서버의 Trip Board 데이터를 골라 옮깁니다.")
    args.add_argument("source", type=Path, help="옛 api/data 폴더")
    args.add_argument("--from", dest="origin", help="옮길 옛 세션 이름")
    args.add_argument("--to", dest="target", help="새 세션 이름 (config.php의 SITES와 같게)")
    args.add_argument("--trip", action="append", default=[], help="옮길 여행의 제목이나 id (여러 번 쓸 수 있음)")
    args.add_argument("--all-trips", action="store_true", help="그 세션의 여행을 전부 옮긴다")
    args.add_argument("--dest", type=Path, default=Path("/srv/trip-board/data"))
    opts = args.parse_args()

    found = sources(opts.source)
    if not found:
        sys.exit("여행 데이터를 찾지 못했습니다. 옛 api/data 폴더를 가리켜 주세요.")

    if not opts.origin and not opts.target:
        for name, folder in found.items():
            report(name, *scan(folder))
        print("\n옮기려면 --from, --to, --trip 을 붙여 다시 실행하세요. 아직 아무것도 쓰지 않았습니다.")
        return
    if not (opts.origin and opts.target):
        sys.exit("--from 과 --to 는 함께 써야 합니다.")
    if opts.origin not in found:
        sys.exit(f"옛 세션 '{opts.origin}'이 없습니다. 있는 것: {', '.join(found)}")
    if not SESSION.match(opts.target):
        sys.exit("새 세션 이름은 영문 소문자·숫자·하이픈만 됩니다.")

    keep, skipped = scan(found[opts.origin])
    report(opts.origin, keep, skipped)
    if Path("data.json") not in keep:
        sys.exit("쓸 수 있는 data.json이 없어 멈췄습니다. 아무것도 쓰지 않았습니다.")
    trips = trips_of(current(keep))
    if opts.trip and opts.all_trips:
        sys.exit("--trip 과 --all-trips 는 함께 쓸 수 없습니다.")
    if opts.trip:
        wanted = choose(trips, opts.trip)
        lost = sum(1 for name in OWNED for row in mapping(current(keep).get(name)).values()
                   if mapping(row).get("tripId") not in trips)
        if lost:
            print(f"    - 어느 여행의 것인지 알 수 없는 항목 {lost}개는 두고 갑니다")
        keep = pick(keep, wanted)
        print(f"고른 여행: {', '.join(shown(title_of(trips[k])) for k in sorted(wanted))}. 나머지 {len(trips) - len(wanted)}개는 옮기지 않습니다.")
    elif len(trips) > 1 and not opts.all_trips:
        sys.exit("여행이 둘 이상이라 멈췄습니다. 새 주소의 일행은 옮긴 여행을 전부 봅니다.\n"
                 "--trip \"제목\" 으로 고르거나, 정말 전부면 --all-trips 를 붙이세요. 아무것도 쓰지 않았습니다.")

    target = opts.dest / "sessions" / opts.target
    if (target / "data.json").exists():
        sys.exit(f"{target}에 이미 데이터가 있어 멈췄습니다. 덮어쓰지 않습니다.")
    if not opts.dest.is_dir():
        sys.exit(f"{opts.dest} 폴더가 없습니다.")

    # data.json을 맨 마지막에: 중간에 끊기면 「아직 안 옮긴 세션」으로 남아야 한다.
    owner = opts.dest.stat()
    made = [p for p in (opts.dest / "sessions", target) if not p.exists()]
    for rel in sorted(keep, key=lambda r: (r == Path("data.json"), str(r))):
        path = target / rel
        if not path.parent.exists():
            made.append(path.parent)
        path.parent.mkdir(parents=True, exist_ok=True)
        value = keep[rel]
        path.write_bytes(value.read_bytes() if isinstance(value, Path) else value)
        path.chmod(0o640)
        if os.geteuid() == 0:
            os.chown(path, owner.st_uid, owner.st_gid)
    for folder in made:
        folder.chmod(0o770)
        if os.geteuid() == 0:
            os.chown(folder, owner.st_uid, owner.st_gid)
    print(f"옮겼습니다: {len(keep)}개 파일 → {target}")


if __name__ == "__main__":
    main()
