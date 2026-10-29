# Renders the short on Linux: docker build -t studio-template . && docker run --rm -e TEMPLATE_COMMIT=$(git rev-parse HEAD) -v "$PWD/out:/app/out" studio-template
FROM node:24-bookworm-slim
# Chrome Headless Shell's libraries (per remotion.dev/docs/docker) and CJK fonts for the subtitles.
RUN apt-get update && apt-get install -y --no-install-recommends \
    libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 \
    libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 fonts-noto-cjk ca-certificates git \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
RUN npx remotion browser ensure
COPY . .
CMD ["npm", "run", "render"]
