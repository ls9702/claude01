# Trip Board — 라즈베리 파이용 이미지 (M56). arm64·amd64 공용.
#
# 정적 앱(dist/)과 PHP API(server/)를 한 컨테이너에 담는다. 앱은 파이에서 빌드하지
# 않는다 — 배포 zip에 이미 빌드된 dist/가 들어 있다. 저장소에서 바로 쓸 때는
# `npm run build`를 먼저 돌린다.

# AI가 쓰는 공식 SDK. 버전은 composer.lock이 못 박는다.
FROM composer:2 AS vendor
WORKDIR /app
COPY server/composer.json server/composer.lock ./
RUN composer install --no-dev --no-interaction --no-progress --prefer-dist \
      --classmap-authoritative --ignore-platform-req=ext-*

FROM php:8.3-apache

COPY deploy/pi/php.ini /usr/local/etc/php/conf.d/trip-board.ini
COPY deploy/pi/apache.conf /etc/apache2/sites-available/000-default.conf

# 8080: root가 아닌 www-data로 떠야 하므로 1024 아래 포트를 못 연다.
# alias.conf는 `/icons/`를 Apache 자신의 그림 폴더로 돌린다. 그대로 두면 앱
# 아이콘이 404가 되고, 그 하나 때문에 서비스워커 설치가 통째로 실패한다.
RUN echo 'Listen 8080' > /etc/apache2/ports.conf \
 && a2enmod headers remoteip rewrite >/dev/null \
 && a2dismod -f status autoindex >/dev/null \
 && rm -f /etc/apache2/mods-enabled/alias.conf \
 && apt-get purge -y --auto-remove $PHPIZE_DEPS >/dev/null
# ↑ 컴파일러는 확장을 만들 때만 쓴다. 뚫린 컨테이너에 남겨 줄 이유가 없다.

COPY dist/ /var/www/html/
COPY server/data.php server/image.php server/archive.php server/ai.php server/chat.php \
     server/admin.php server/site.php server/claude.php /var/www/html/api/
# 라이브러리는 웹 루트 밖에 둔다 — 그 안의 PHP를 주소로 열 수 없게.
COPY --from=vendor /app/vendor /opt/trip-board/vendor

# 비밀값은 이미지에 없다. 실행할 때 /config로 붙는 파일을 읽을 뿐이다.
RUN printf '%s\n' '<?php return is_readable("/config/config.php") ? require "/config/config.php" : null;' \
      > /var/www/html/api/config.php \
 && rm -f /var/www/html/bootstrap-config.json

USER www-data
EXPOSE 8080

HEALTHCHECK --interval=60s --timeout=5s --start-period=10s \
  CMD php -r 'exit(@file_get_contents("http://127.0.0.1:8080/index.html") ? 0 : 1);'
