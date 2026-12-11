FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --include=dev
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS runtime
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package*.json ./
COPY --from=build /app/server.js ./server.js
COPY --from=build /app/lib ./lib
COPY --from=build /app/db ./db
COPY --from=build /app/scripts/migrate.js /app/scripts/init-production.js /app/scripts/check-production.js ./scripts/
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public
ENV NODE_ENV=production
ENV UPLOAD_DIR=/var/lib/panales/products
RUN mkdir -p /var/lib/panales/products && chown -R node:node /var/lib/panales
VOLUME /var/lib/panales/products
EXPOSE 3000
USER node
CMD ["sh", "-c", "npm run deploy:prepare && exec node server.js"]
