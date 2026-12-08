FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY apps/backend/package.json apps/backend/tsconfig.json ./apps/backend/
COPY apps/backend/prisma ./apps/backend/prisma

RUN npm install --workspace=@cloudpilot/shared --workspace=@cloudpilot/backend --include-workspace-root

COPY packages/shared/src ./packages/shared/src
COPY apps/backend/src ./apps/backend/src

RUN npm run build:shared
RUN npm --workspace=@cloudpilot/backend run prisma:generate
RUN npm run build:backend

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/backend/package.json ./apps/backend/package.json
COPY --from=builder /app/apps/backend/dist ./apps/backend/dist
COPY --from=builder /app/apps/backend/prisma ./apps/backend/prisma

EXPOSE 4000
CMD ["sh", "-c", "npx --workspace=@cloudpilot/backend prisma migrate deploy && node apps/backend/dist/index.js"]
