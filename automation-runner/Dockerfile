FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates ffmpeg aria2 gosu python3 python3-pip \
  && pip3 install --break-system-packages --no-cache-dir "yt-dlp[default]" \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY runner.mjs ./runner.mjs
COPY runner-entrypoint.sh /usr/local/bin/runner-entrypoint.sh
RUN chmod 755 /usr/local/bin/runner-entrypoint.sh \
  && mkdir -p /data/jobs \
  && chown -R node:node /data /app
USER node
ENV AUTOMATION_DATA_DIR=/data
ENTRYPOINT ["/usr/local/bin/runner-entrypoint.sh"]
CMD ["node", "runner.mjs"]