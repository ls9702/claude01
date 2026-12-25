# Trip Board — 라즈베리 파이용 이미지 (M56). arm64·amd64 공용.
#
# 정적 앱(dist/)과 PHP API(server/)를 한 컨테이너에 담는다. 앱은 파이에서 빌드하지
# 않는다 — 배포 zip에 이미 빌드된 dist/가 들어 있다. 저장소에서 바로 쓸 때는
# `npm run build`를 먼저 돌린다.
FROM php:8.3-apache

COPY deploy/pi/php.ini /usr/local/etc/php/conf.d/trip-board.ini
COPY deploy/pi/apache.conf /etc/apache2/sites-available/000-default.conf

# 8080: root가 아닌 www-data로 떠야 하므로 1024 아래 포트를 못 연다.
RUN echo 'Listen 8080' > /etc/apache2/ports.conf \
 && a2enmod headers remoteip rewrite >/dev/null \
 && a2dismod -f status autoindex >/dev/null

COPY dist/ /var/www/html/
COPY server/data.php server/image.php server/archive.php server/ai.php \
     server/admin.php server/site.php /var/www/html/api/

# 비밀값은 이미지에 없다. 실행할 때 /config로 붙는 파일을 읽을 뿐이다.
RUN printf '%s\n' '<?php return is_file("/config/config.php") ? require "/config/config.php" : null;' \
      > /var/www/html/api/config.php \
 && rm -f /var/www/html/bootstrap-config.json

USER www-data
EXPOSE 8080

HEALTHCHECK --interval=60s --timeout=5s --start-period=10s \
  CMD php -r 'exit(@file_get_contents("http://127.0.0.1:8080/index.html") ? 0 : 1);'
