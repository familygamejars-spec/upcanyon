# UpCanyon collectors in a container (build step 8). Runs on x86_64 and arm64 (Raspberry Pi, Apple
# silicon, Graviton): the official Node image is multi-arch and the collectors use only Node built-ins,
# so there is no npm install. The site itself stays on Cloudflare Pages; this only replaces the
# GitHub Actions "collect" schedule if you ever move off it. See README, "Move to a new server".
FROM node:26-slim
WORKDIR /app
COPY package.json ./
COPY collectors ./collectors
COPY scripts/collect-loop.sh ./scripts/collect-loop.sh
# Hand-edited inputs (locations, resorts, rules...) ship with the image; collected data goes to the
# /data volume. On first start the loop seeds the volume from this copy.
COPY data ./seed-data
ENV DATA_DIR=/data NODE_ENV=production COLLECT_EVERY_MIN=10
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
CMD ["sh", "scripts/collect-loop.sh"]
