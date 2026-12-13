# SocialsHub — multi-stage image for web app + worker (M10).
# Build: docker build -t socialshub .
# Web:   docker run --env-file .env -p 3000:3000 socialshub
# Worker: docker run --env-file .env socialshub npm run worker
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Prisma engines: set PRISMA_ENGINES_MIRROR build arg if the Prisma CDN
# is unreachable from your network.
ARG PRISMA_ENGINES_MIRROR=""
ENV PRISMA_ENGINES_MIRROR=$PRISMA_ENGINES_MIRROR
RUN npm ci --ignore-scripts

FROM node:20-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ARG PRISMA_ENGINES_MIRROR=""
ENV PRISMA_ENGINES_MIRROR=$PRISMA_ENGINES_MIRROR
# Dummy values so build-time page collection never needs real secrets.
ENV DATABASE_URL="postgresql://build:build@localhost:5432/build" \
    AUTH_SECRET="build-only-secret" \
    NEXT_TELEMETRY_DISABLED=1
RUN npx prisma generate && npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
RUN addgroup -S nodejs && adduser -S nextjs -G nodejs
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/tsconfig.json ./tsconfig.json
USER nextjs
EXPOSE 3000
# Migrations are an explicit deploy step (see docs/DEPLOYMENT.md):
#   docker compose exec app npx prisma migrate deploy
CMD ["npm", "run", "start"]
