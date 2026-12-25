#!/bin/sh
# Trip Board (M56) — 웹 컨테이너가 집 안의 다른 기기로 나가지 못하게 막는다.
#
# 왜 ufw로 안 되나: 컨테이너가 밖으로 보내는 패킷은 호스트의 OUTPUT이 아니라
# FORWARD를 지나간다. ufw의 발신 규칙은 OUTPUT에만 걸리므로, 「내부 대역 발신
# 거부」를 켜 두어도 컨테이너는 NAS에 그대로 닿는다. Docker가 이런 규칙을 넣으라고
# 비워 둔 자리가 DOCKER-USER 체인이다.
#
#   sudo sh deploy/pi/block-lan.sh            지금 한 번
#   sudo sh deploy/pi/block-lan.sh install    부팅할 때마다 (systemd)
#
# 여러 번 돌려도 규칙이 쌓이지 않는다.
set -eu

BRIDGE=br-tripboard
CHAIN=TRIPBOARD-LAN
# 사설 대역 전부 + Tailscale(100.64/10) + 링크 로컬.
BLOCKED="10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16"

if [ "$(id -u)" -ne 0 ]; then
  echo "sudo로 실행해 주세요." >&2
  exit 1
fi

if [ "${1:-}" = "install" ]; then
  install -m 0755 "$0" /usr/local/sbin/trip-board-block-lan
  cat > /etc/systemd/system/trip-board-block-lan.service <<'UNIT'
[Unit]
Description=Trip Board: keep the web container off the home LAN
After=docker.service
Requires=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/local/sbin/trip-board-block-lan

[Install]
WantedBy=multi-user.target docker.service
UNIT
  systemctl daemon-reload
  systemctl enable --now trip-board-block-lan.service
  echo "설치했습니다. 부팅과 Docker 재시작 때마다 다시 걸립니다."
  exit 0
fi

# 규칙을 전용 체인에 모아 두고 통째로 다시 쓴다.
iptables -N "$CHAIN" 2>/dev/null || iptables -F "$CHAIN"
# 들어온 요청에 대한 **응답**은 보낸다(cloudflared → 컨테이너 → cloudflared).
iptables -A "$CHAIN" -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
for net in $BLOCKED; do
  iptables -A "$CHAIN" -d "$net" -j DROP
done
iptables -A "$CHAIN" -j RETURN

iptables -C DOCKER-USER -i "$BRIDGE" -j "$CHAIN" 2>/dev/null ||
  iptables -I DOCKER-USER 1 -i "$BRIDGE" -j "$CHAIN"

echo "막았습니다: $BRIDGE → $BLOCKED"
