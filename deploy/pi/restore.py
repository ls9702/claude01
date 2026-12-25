#!/usr/bin/env python3
"""Trip Board (M56) — 백업 파일 하나로 여행 데이터를 되돌린다.

    sudo docker compose -f deploy/pi/compose.yaml down
    sudo python3 -I deploy/pi/restore.py /srv/trip-board/backups/trip-board-YYYYMMDD.tar.gz
    sudo docker compose -f deploy/pi/compose.yaml up -d

지금 있는 data/는 지우지 않고 data.before-<시각>으로 옮겨 둔다.

tar만 풀면 안 되는 이유: 저장할 때마다 1씩 느는 「버전」도 백업 때로 돌아간다. 그러면
사고 전의 번호를 기억하는 폰이 그 번호를 다시 만나는 순간 「이미 최신」이라 여기고,
그 사이 다른 폰이 저장한 것을 합치지 않고 덮어쓴다. 그래서 다시 쓰일 수 없는
번호까지 올려 둔다.
"""
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

HOME = Path(os.environ.get("TRIP_HOME", "/srv/trip-board"))
JUMP = 1_000_000


def main():
    if len(sys.argv) != 2 or not Path(sys.argv[1]).is_file():
        sys.exit("되돌릴 백업 파일 하나를 적어 주세요.")
    backup, data = Path(sys.argv[1]).resolve(), HOME / "data"

    # 떠 있는 컨테이너는 옮겨진 옛 폴더에 계속 쓴다 — 그 저장은 사라진다.
    if shutil.which("docker"):
        running = subprocess.run(["docker", "ps", "-q", "--filter", "label=com.docker.compose.project=trip-board"],
                                 capture_output=True, text=True)
        if running.returncode != 0:
            sys.exit("Docker가 답하지 않아 컨테이너가 떠 있는지 알 수 없습니다. sudo로 실행했는지, Docker가 켜져 있는지 확인해 주세요.")
        if running.stdout.strip():
            sys.exit("먼저 컨테이너를 내려 주세요: sudo docker compose -f deploy/pi/compose.yaml down")

    # 다 풀리고 다 읽힌 것을 본 다음에만 자리를 바꾼다.
    fresh = HOME / f".restore-{os.getpid()}"
    fresh.mkdir(mode=0o700)
    try:
        subprocess.run(["tar", "-xzf", str(backup), "-C", str(fresh)], check=True)
        found = sorted((fresh / "data/sessions").glob("*/data.json"))
        if not found:
            sys.exit("이 파일에는 여행 데이터가 없습니다. 아무것도 바꾸지 않았습니다.")
        for path in found:
            envelope = json.loads(path.read_text(encoding="utf-8"))
            envelope["version"] = int(envelope["version"]) + JUMP
            # 같은 파일에 쓴다 — 소유자와 권한이 그대로 남는다.
            path.write_text(json.dumps(envelope, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        if data.exists():
            aside = HOME / f"data.before-{time.strftime('%Y%m%d-%H%M%S')}"
            data.rename(aside)
            print(f"지금까지의 데이터: {aside}")
        (fresh / "data").rename(data)
    except (subprocess.CalledProcessError, ValueError, KeyError, TypeError) as err:
        sys.exit(f"백업을 읽지 못했습니다({err}). 아무것도 바꾸지 않았습니다.")
    finally:
        shutil.rmtree(fresh, ignore_errors=True)
    print(f"되돌렸습니다: 여행 {len(found)}개")


if __name__ == "__main__":
    main()
