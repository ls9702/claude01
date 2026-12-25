#!/bin/sh
# Trip Board (M56) — 여행 데이터를 파일 하나로 묶는다. cron이 매일 한 번 부른다.
#
#   sudo sh deploy/pi/backup.sh        → /srv/trip-board/backups/trip-board-YYYYMMDD.tar.gz
#
# 파이는 이 파일을 어디로도 **보내지 않는다**. PC나 NAS가 Tailscale로 가져간다.
# 파이가 뚫려도 백업이 있는 곳으로 넘어갈 길이 없어야 하기 때문이다.
#
# 비밀값(config/)은 넣지 않는다. 사진 원본(archive/)은 크고 바뀌지 않으므로 여기
# 묶지 않고 rsync로 따로 가져간다(docs/deploy-pi.md).
set -eu
umask 077

HOME_DIR="${TRIP_HOME:-/srv/trip-board}"
KEEP="${TRIP_BACKUP_KEEP:-7}"
OUT="$HOME_DIR/backups"
FILE="$OUT/trip-board-$(date +%Y%m%d).tar.gz"

mkdir -p "$OUT"
# 저장은 전부 「임시 파일 → rename」이라 쓰는 중에 묶어도 반쪽 파일이 들지 않는다.
# 묶는 동안 누가 저장하면 tar는 「파일이 바뀌었다」며 1로 끝난다. 방금 말한 이유로
# 그건 실패가 아니다. 2부터가 진짜 실패다.
trap 'rm -f -- "$FILE.tmp"' EXIT
rc=0
tar -C "$HOME_DIR" --exclude='.auth-failures.json' --exclude='ai-rate*' --exclude='.ai-slot-*' \
    --exclude='.data-*' --exclude='.photo-*' -czf "$FILE.tmp" data || rc=$?
[ "$rc" -le 1 ] || exit "$rc"
gzip -t "$FILE.tmp"
mv "$FILE.tmp" "$FILE"

# 이름이 곧 날짜다 — 최신 KEEP개만 남긴다.
ls -1 "$OUT"/trip-board-????????.tar.gz | sort -r | tail -n "+$((KEEP + 1))" |
  while IFS= read -r old; do rm -f -- "$old"; done

echo "백업: $FILE ($(du -h "$FILE" | cut -f1))"
