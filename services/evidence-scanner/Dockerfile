FROM node:22-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && apt-get install -y --no-install-recommends clamav clamav-freshclam ca-certificates gosu \
  && rm -rf /var/lib/apt/lists/* \
  && freshclam --stdout

WORKDIR /app
COPY package.json server.js start.sh ./
RUN useradd --system --uid 10001 --home-dir /nonexistent --shell /usr/sbin/nologin scanner \
  && usermod -a -G clamav scanner \
  && chmod 0555 /app/start.sh
ENV NODE_ENV=production
EXPOSE 3000
CMD ["/app/start.sh"]
