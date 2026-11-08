FROM node:22-trixie-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates ffmpeg aria2 gosu python3 python3-pip \
  && pip3 install --break-system-packages --no-cache-dir "yt-dlp[default]" \
  && apt-get clean \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json ./
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npm install --omit=dev --no-package-lock \
  && npx playwright install --with-deps chromium
COPY runner.mjs ./runner.mjs
COPY youtube-policy.mjs ./youtube-policy.mjs
COPY colab-keeper.mjs ./colab-keeper.mjs
COPY runner-entrypoint.sh /usr/local/bin/runner-entrypoint.sh
RUN chmod 755 /usr/local/bin/runner-entrypoint.sh \
  && mkdir -p /data/jobs \
  && chown -R node:node /data /app /ms-playwright
USER node
ENV AUTOMATION_DATA_DIR=/data
ENTRYPOINT ["/usr/local/bin/runner-entrypoint.sh"]
CMD ["node", "runner.mjs"]
