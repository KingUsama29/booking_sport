FROM node:20-alpine

WORKDIR /app

# Copy workspace manifests first for optimal Docker layer caching
COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/package.json
COPY services/api-gateway/package.json ./services/api-gateway/package.json
COPY services/auth-service/package.json ./services/auth-service/package.json
COPY services/pricing-service/package.json ./services/pricing-service/package.json
COPY services/notification-service/package.json ./services/notification-service/package.json
COPY services/user-service/package.json ./services/user-service/package.json
COPY services/venue-service/package.json ./services/venue-service/package.json
COPY services/booking-service/package.json ./services/booking-service/package.json
COPY services/payment-service/package.json ./services/payment-service/package.json
COPY services/katalog-aggregator/package.json ./services/katalog-aggregator/package.json
COPY services/laporan-aggregator/package.json ./services/laporan-aggregator/package.json

RUN npm ci --omit=dev

COPY packages/shared/src ./packages/shared/src
COPY services ./services

RUN chown -R node:node /app
USER node

ENV NODE_ENV=production
ENV APP_TIMEZONE=Asia/Jakarta

