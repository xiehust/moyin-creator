# syntax=docker/dockerfile:1.7
FROM node:20-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY shared-types/package.json ./shared-types/
RUN npm ci --omit=optional

FROM node:20-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build:web

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV MOYIN_STATIC_DIR=/app/server/static
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/static ./server/static
COPY --from=build /app/shared-types ./shared-types
COPY --from=build /app/node_modules ./node_modules
EXPOSE 3000
VOLUME ["/data"]
CMD ["node", "server/dist/index.js"]
