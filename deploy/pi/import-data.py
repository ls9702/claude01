#!/usr/bin/env python3
"""Trip Board (M56) — 옛 서버의 데이터를 새 서버로 옮긴다.

옛 서버의 폴더를 통째로 복사하지 않는다. 이 앱이 만드는 파일만, 내용까지 맞는지
확인하고 골라 옮긴다. PHP·스크립트·링크·모르는 파일은 하나도 넘어오지 않고,
무엇을 건너뛰었는지 전부 알려 준다.

    # 옛 api/data 폴더에 무엇이 있는지만 본다 (아무것도 쓰지 않는다)
    python3 -I import-data.py /mnt/usb/api/data

    # 옛 default 세션을 새 osaka 세션으로 옮긴다
    sudo python3 -I import-data.py /mnt/usb/api/data --from default --to osaka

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
    for who in ("song", "hoyabom"):
        row = raw.get(who)
        if isinstance(row, dict):
            kept = {k: row[k][:60] for k in ("label", "avatar") if isinstance(row.get(k), str)}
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
                    value = json.dumps(value, ensure_ascii=False, allow_nan=False,
                                       separators=(",", ":")).encode()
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


def report(name, keep, skipped):
    photos = sum(1 for rel in keep if rel.parts[0] == "photos")
    daily = sum(1 for rel in keep if rel.parts[0] == "daily")
    trips = []
    if Path("data.json") in keep:
        data = json.loads(keep[Path("data.json")])["data"]
        trips = [t.get("title") or t.get("name") or "(이름 없음)"
                 for t in (data.get("trips") or {}).values()
                 if isinstance(t, dict)] if isinstance(data.get("trips"), dict) else []
    print(f"[{name}] 여행 {len(trips)}개{': ' + ', '.join(map(shown, trips)) if trips else ''}")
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
    args.add_argument("--dest", type=Path, default=Path("/srv/trip-board/data"))
    opts = args.parse_args()

    found = sources(opts.source)
    if not found:
        sys.exit("여행 데이터를 찾지 못했습니다. 옛 api/data 폴더를 가리켜 주세요.")

    if not opts.origin and not opts.target:
        for name, folder in found.items():
            report(name, *scan(folder))
        print("\n옮기려면 --from 과 --to 를 붙여 다시 실행하세요. 아직 아무것도 쓰지 않았습니다.")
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
