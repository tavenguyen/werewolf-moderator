FROM oven/bun:1 AS base
WORKDIR /app

# Cài dependencies trước để tận dụng Docker layer cache
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Copy toàn bộ mã nguồn và tài nguyên cần cho build (bao gồm assets/audio-raw)
COPY . .

# Đóng gói audio (bun scripts/pack-audio.mjs) và build frontend (dist/)
RUN bun run typecheck && bun run pack:audio && bunx vite build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3001

EXPOSE 3001

CMD ["bun", "run", "start"]
