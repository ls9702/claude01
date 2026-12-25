#!/bin/sh
# WantedSansVariable.woff2 (npm: wanted-sans@1.0.3, OFL 1.1) → 우리가 싣는 한 파일.
#   pip install fonttools brotli && sh scripts/subset-font.sh <WantedSansVariable.woff2>
# Wanted Sans에는 예약 글꼴 이름(RFN)이 없어 서브셋도 같은 이름을 쓸 수 있다.
set -eu
OUT="$(dirname "$0")/../src/assets/fonts/WantedSans-KS1001-400-700.woff2"
TMP="$(mktemp -d)"
python3 - > "$TMP/unicodes.txt" <<'PY'
hangul = []
for a in range(0xB0, 0xC9):
    for b in range(0xA1, 0xFF):
        hangul.append(ord(bytes([a, b]).decode('euc-kr')))
extra = [*range(0x20, 0x7F), *range(0xA0, 0x180), *range(0x2010, 0x2028), 0x2030, 0x2032, 0x2033,
         0x20A9, 0x20AC, 0x2103, 0x2116, 0x2122, *range(0x2190, 0x2195), 0x21D2, 0x2212, 0x2260, 0x2264, 0x2265,
         *range(0x2460, 0x246A), 0x25A0, 0x25A1, 0x25B2, 0x25B3, 0x25B6, 0x25BC, 0x25CB, 0x25CF, 0x2605, 0x2606,
         0x2713, 0x2717, *range(0x3000, 0x3003), *range(0x3008, 0x3012), *range(0x3131, 0x318F)]
print(','.join(f'U+{u:04X}' for u in extra + hangul))
PY
fonttools varLib.instancer "$1" wght=400:700 -o "$TMP/ws.ttf" -q
pyftsubset "$TMP/ws.ttf" --unicodes-file="$TMP/unicodes.txt" --flavor=woff2 \
  --layout-features=kern,liga,calt,ccmp,locl,mark,mkmk,tnum,case --output-file="$OUT"
ls -l "$OUT"
