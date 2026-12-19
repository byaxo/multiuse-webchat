FROM node:22-bookworm AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && node -e "const db = require('better-sqlite3-multiple-ciphers')(':memory:'); if (db.pragma('cipher',{simple:true}) !== 'chacha20' || typeof db.key !== 'function') process.exit(1); db.close()"

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY server.js rooms.json admins.json docker-entrypoint.sh ./
COPY src/ ./src/
COPY public/ ./public/
COPY scripts/ ./scripts/
RUN chmod +x /app/docker-entrypoint.sh && mkdir -p /data && chown node:node /data

USER node
VOLUME /data
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server.js"]
