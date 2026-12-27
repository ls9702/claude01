#!/usr/bin/env python3
"""배포 zip을 만든다 — `npm run build` 다음에 `npm run pack`.

번호는 묻지 않는다. `package.json`의 버전(`1.0.0`)이 곧 이름(`trip-board-1.0.zip`)이고,
`src/patchNotes.ts` 맨 앞의 회차와 같아야 한다.

담는 것은 파이가 이미지를 만드는 데 필요한 것뿐이다: `dist/`, git에 있는 `server/`와
`deploy/`(시험은 빼고), 배포 가이드. 비밀값은 git에 없으므로 여기에도 없어야 하고,
그래도 섞였다면 만들지 않고 멈춘다.
"""

import json
import re
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FORBIDDEN = re.compile(r"(^|/)(config\.php|bootstrap-config\.json|data|vendor|\.env[^/]*)(/|$)")
SECRETS = re.compile(rb"AIza[0-9A-Za-z_-]{30}|sk-ant-[0-9A-Za-z_-]{10}")


def git(*args: str) -> list[str]:
    out = subprocess.run(["git", "-C", str(ROOT), *args], check=True, capture_output=True).stdout
    return [name for name in out.decode().split("\0") if name]


def main() -> None:
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"].removesuffix(".0")
    note = re.search(r"PATCH_NOTES[^=]*= \[\s*\{\s*id: '([^']+)'", (ROOT / "src/patchNotes.ts").read_text(encoding="utf-8"))
    if not note or note[1] != version:
        sys.exit(f"버전이 어긋나요: package.json은 {version}, 새 소식의 맨 앞은 {note and note[1]}. 둘을 맞추세요.")
    name = f"trip-board-{version}"
    target = ROOT / f"{name}.zip"
    if target.exists():
        sys.exit(f"{target.name}이 이미 있어요. 버전을 올리거나 그 파일을 먼저 옮기세요.")

    index = ROOT / "dist/index.html"
    if not index.is_file():
        sys.exit("dist/가 없어요. npm run build를 먼저 돌리세요.")
    if 'src="/assets/' not in index.read_text(encoding="utf-8"):
        sys.exit("dist/가 하위 경로용이에요(VITE_BASE). 그 값 없이 다시 빌드하세요.")
    sources = git("ls-files", "-z", "src", "public", "index.html", "vite.config.ts", "package-lock.json")
    newer = [f for f in sources if (ROOT / f).is_file() and (ROOT / f).stat().st_mtime > index.stat().st_mtime]
    if newer:
        sys.exit(f"빌드한 뒤에 바뀐 파일이 있어요({newer[0]}). npm run build를 다시 돌리세요.")
    if git("status", "--porcelain", "-z"):
        print("주의: 커밋하지 않은 변경이 있어요. 이 zip과 같은 소스가 git에 남지 않습니다.")

    files = [p.relative_to(ROOT).as_posix() for p in sorted((ROOT / "dist").rglob("*")) if p.is_file()]
    files += [f for f in git("ls-files", "-z", "server", "deploy") if "/tests/" not in f]
    files += ["docs/deploy-pi.md", "docs/archive-contract.md", ".dockerignore"]

    for f in files:
        if FORBIDDEN.search(f):
            sys.exit(f"담으면 안 되는 파일이에요: {f}")
        if SECRETS.search((ROOT / f).read_bytes()):
            sys.exit(f"키처럼 보이는 값이 들어 있어요: {f}")

    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for f in files:
            archive.write(ROOT / f, f"{name}/{f}")
    print(f"{target.name} — 파일 {len(files)}개, {target.stat().st_size / 1024 / 1024:.1f}MB")


main()
