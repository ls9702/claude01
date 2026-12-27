# 라즈베리 파이 배포 가이드

라즈베리 파이 4 한 대에서 Trip Board를 컨테이너 하나로 띄우고, Cloudflare Tunnel로만 바깥에 내보낸다. 공유기 포트는 하나도 열지 않는다.

```
폰 ── https ──▶ Cloudflare ── 터널 ──▶ 파이의 cloudflared ──▶ 127.0.0.1:8080 (컨테이너)
```

이 문서의 주소는 전부 예시(`osaka.example.com`)다. **실제 도메인·코드·키를 이 저장소에 적지 않는다.** 저장소는 공개되어 있다.

메뉴 이름과 명령은 버전마다 바뀐다. 각 단계 전에 해당 제품의 공식 문서를 확인한다.

## 0. 필요한 것

- 64비트 Raspberry Pi OS(`uname -m`이 `aarch64`), Docker와 compose 플러그인
- Cloudflare에 네임서버가 연결된 도메인, 파이에서 돌고 있는 `cloudflared`
- 배포 zip (`dist/`, `server/`, `deploy/pi/`가 들어 있다)

## 1. 폴더와 파일

컨테이너는 33번 사용자(`www-data`)로 돈다. 폴더를 **먼저** 만들어야 한다. 없는 채로 띄우면 Docker가 root 소유로 만들어 저장이 실패한다.

```bash
sudo install -d -o root -g 33 -m 750 /srv/trip-board /srv/trip-board/config
sudo install -d -o 33   -g 33 -m 750 /srv/trip-board/data /srv/trip-board/archive
sudo install -d -o root -g root -m 700 /srv/trip-board/backups

sudo install -o root -g 33 -m 640 server/config.sample.php /srv/trip-board/config/config.php
sudo install -o root -g 33 -m 640 deploy/pi/bootstrap-config.sample.json /srv/trip-board/config/bootstrap-config.json
```

| 파일 | 들어가는 것 | 누가 보나 |
|---|---|---|
| `config/config.php` | 도메인별 세션과 접속 코드, 관리자 코드, AI 키 | 서버만 |
| `config/bootstrap-config.json` | 구글 지도 키, AI 버튼을 보일지 | **누구나**. 비밀값을 적지 않는다 |

## 2. 도메인과 여행

`sudo nano /srv/trip-board/config/config.php`로 연다. 여행 하나에 한 줄이다.

```php
'SITES' => [
    'osaka.example.com' => ['session' => 'osaka', 'code' => '…'],
    'jeju.example.com'  => ['session' => 'jeju',  'code' => '…'],
],
'ADMIN_TOKEN' => '…',
```

코드는 `openssl rand -base64 18`로 하나씩 만든다. 일행이 다른 여행은 코드도 다르게 한다. 전부 새로 만들고, 다른 곳에서 쓰던 것을 가져오지 않는다.

구글 지도 키는 `bootstrap-config.json`의 `googleMapsKey`에 넣고, Google Cloud Console에서 그 키의 웹사이트 제한을 새 도메인으로 바꾼다. 이 키는 브라우저가 직접 쓰므로 숨길 수 없다. 제한이 곧 보호다.

## 3. 띄우기

집 안의 다른 기기와 파이 자신으로 가는 길을 먼저 막는다. 방화벽 규칙이므로 내용을 읽고 실행한다.

```bash
less deploy/pi/block-lan.sh
sudo sh deploy/pi/block-lan.sh install
```

이 규칙은 컨테이너가 쓰는 다리(`br-tripboard`)에만 걸린다. SSH와 Tailscale 연결에는 영향이 없다.

```bash
sudo docker compose -f deploy/pi/compose.yaml up -d --build
curl -sI http://127.0.0.1:8080/ | head -1                                              # 200
curl -s -H 'Host: osaka.example.com' http://127.0.0.1:8080/api/data.php                # unauthorized 가 정상
curl -s -H 'Host: nobody.example.com' http://127.0.0.1:8080/api/data.php               # unknown_site 가 정상
sudo docker compose -f deploy/pi/compose.yaml exec web curl -m 3 "http://$(ip route | awk '/^default/ {print $3; exit}')/"   # 공유기: 막혀서 시간 초과가 정상
sudo docker compose -f deploy/pi/compose.yaml exec web curl -m 5 -sI https://api.anthropic.com | head -1   # 바깥: 응답이 와야 정상
```

## 4. 터널 연결

Cloudflare 대시보드의 터널에 호스트 이름을 여행마다 하나씩 더하고, 전부 같은 곳을 가리키게 한다: `http://localhost:8080`.

같은 곳에서 두 가지를 확인한다.

- **`/api/*`에는 봇 확인 화면을 걸지 않는다.** 앱은 그 화면을 통과할 수 없어서 동기화가 끊긴 것처럼 보인다.
- **`/api/*`에 Cloudflare Access를 걸지 않는다.** 같은 이유다. 이 앱의 문은 접속 코드이고, 틀린 코드가 이어지면 서버가 15분 동안 닫는다.

전에 쓰던 주소는 다시 쓰지 말고 새 이름을 만든다. 옛 주소에는 폰마다 옛 앱과 옛 코드가 남아 있다.

## 5. 옛 데이터 옮기기

옛 서버의 폴더를 통째로 복사하지 않는다. 이 도구는 여행 데이터와 사진만 골라, 내용을 확인하고 옮긴다.

옛 서버는 모든 여행을 한 곳에 담았다. 새 주소에서는 그 주소의 일행이 거기 있는 여행을 **전부** 보므로, 여행을 하나씩 골라 자기 주소로 옮긴다. 고르지 않은 여행은 옛 백업 속의 사본까지 빼고 옮긴다.

```bash
# 무엇이 있는지 보기만. 여행 제목과 id가 나온다.
python3 -I deploy/pi/import-data.py /mnt/usb/api/data

# 여행마다 한 번씩. --to는 config.php의 session과 같게 적는다.
sudo python3 -I deploy/pi/import-data.py /mnt/usb/api/data --from default --to osaka --trip "오사카 3박 4일"
sudo python3 -I deploy/pi/import-data.py /mnt/usb/api/data --from default --to jeju  --trip "제주"
```

일행이 같은 여행 둘을 한 주소에 두려면 `--trip`을 두 번 쓴다. 이미 데이터가 있는 자리에는 덮어쓰지 않으므로, 폰으로 새 주소를 열기 **전에** 옮긴다.

서버 자료가 없고 폰에만 남아 있다면, 옛 주소의 앱에서 설정 → 「사진 포함 내보내기」로 파일을 받아 둔다. 새 주소에서 **접속 코드를 먼저 넣고** 그 파일을 가져온다. 파일에 여행이 여럿이면 어느 것을 가져올지 묻는다. 옛 주소의 브라우저 데이터는 옮긴 것을 확인할 때까지 지우지 않는다.

## 6. 폰에서 처음 열기

새 주소를 열면 접속 코드를 묻는다. 한 기기에서 한 번만 넣으면 된다.

일행을 부르기 전에 그 여행의 사람들을 정한다: 설정 → 「관리자」 → 그 여행을 눌러 「일행」. 여행마다 여덟 명까지다.

- **옛 데이터를 옮긴 여행이라면 처음 두 칸은 그대로 그 두 사람의 것으로 둔다.** 옛 카드와 메모가 이 두 칸에 묶여 있어서, 다른 사람의 이름을 적으면 옛 글도 그 사람이 쓴 것으로 보인다. 함께 가지 않는 사람은 이름을 바꾸지 말고 「빼기」를 누른다.
- 「빼기」는 이름을 고르는 목록에서만 내린다. 접속까지 막으려면 `config.php`에서 그 여행의 코드를 바꾸고, 남은 일행에게 새 초대 링크를 보낸다.

일행에게는 설정 → 「동행 초대 링크 복사」로 만든 링크를 보낸다. 링크에 코드가 들어 있으므로 여럿이 보는 곳에 올리지 않는다.

## 7. 백업

```bash
sudo install -m 755 deploy/pi/backup.sh /usr/local/sbin/trip-board-backup
echo '17 4 * * * root /usr/local/sbin/trip-board-backup' | sudo tee /etc/cron.d/trip-board
```

`/srv/trip-board/backups`에 최근 7일치가 남는다. 파이는 이것을 어디로도 보내지 않는다. NAS나 PC가 **가져간다**. 그래야 파이가 뚫려도 백업까지 닿지 못한다.

```bash
# 가져가는 쪽(NAS나 PC)에서.
rsync -av --rsync-path='sudo rsync' pi:/srv/trip-board/backups/ ./trip-board/backups/
rsync -av --exclude='.*' --rsync-path='sudo rsync' pi:/srv/trip-board/archive/ ./trip-board/archive/
```

사진 원본(`archive/`)은 파이에 잠시만 둔다. NAS가 똑같이 받은 것이 확인되면 3일 뒤 파이에서 지운다. 그러니 원본을 가져갈 때 `--delete`를 붙이면 NAS의 사본까지 지워진다. 폴더 모양, 쓰는 중인 파일, 「NAS로 옮겨짐」을 앱에 알리는 파일은 `archive-contract.md`에 있다.

되돌리기는 tar로 직접 풀지 말고 이 도구로 한다. 지금 데이터는 지우지 않고 옆으로 옮겨 두고, 폰들이 되돌린 것을 새 버전으로 알아보게 번호를 올린다.

```bash
sudo docker compose -f deploy/pi/compose.yaml down
sudo python3 -I deploy/pi/restore.py /srv/trip-board/backups/trip-board-YYYYMMDD.tar.gz
sudo docker compose -f deploy/pi/compose.yaml up -d
```

`config/`는 백업에 들어 있지 않다. 접속 코드와 키가 있기 때문이다. SD카드가 망가졌을 때 코드를 새로 만들지 않으려면 `config.php`와 `bootstrap-config.json`의 내용을 비밀번호 관리자에 따로 적어 둔다.

## 8. 새 버전 올리기

새 zip을 풀고 그 폴더에서 `sudo docker compose -f deploy/pi/compose.yaml up -d --build`. 여행 데이터와 설정은 `/srv/trip-board`에 있어 건드리지 않는다. 폰에는 「새 버전」 안내가 뜬다.

한 달에 한 번은 `sudo docker compose -f deploy/pi/compose.yaml build --pull`로 바탕 이미지의 보안 수정을 받고 다시 올린다.

## 9. 안 될 때

| 증상 | 볼 곳 |
|---|---|
| `등록되지 않은 주소예요` | `SITES`의 이름과 실제 주소가 같은지 |
| `코드를 너무 많이 틀렸어요` | 15분 뒤 저절로 풀린다. 급하면 `data/.auth-failures.json`을 지운다 |
| 코드가 맞는데 저장이 안 됨 | `ls -ln /srv/trip-board`에서 `data`의 소유자가 33인지 |
| 지도가 구글이 아님 | `bootstrap-config.json`에 `googleMapsKey`가 있는지. 키의 웹사이트 제한에 이 도메인이 있는지. 키가 없거나 거절되면 앱은 예전 지도로 연다 |
| 「사진 보관」에 자리가 없다고 나옴 | `df -h /srv/trip-board`. 1GB는 여행 데이터 몫으로 비워 둔다. NAS가 원본을 가져가고 있는지 |
| AI 버튼이 없음 | `config.php`의 AI 키, `bootstrap-config.json`의 `aiEnabled` |
| 502 또는 1033 | `docker compose … ps`로 컨테이너, `systemctl status cloudflared`로 터널 |
| 그 밖에 | `sudo docker compose -f deploy/pi/compose.yaml logs --tail 50` |
