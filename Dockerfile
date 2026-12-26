FROM node:24-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM node:24-slim
WORKDIR /app
COPY package.json ./
COPY server ./server
COPY scripts ./scripts
COPY --from=web /app/web/dist ./web/dist
RUN mkdir data && chown node:node data
USER node
# Inside the container only. What the outside can reach is decided by the port you publish.
ENV HOST=0.0.0.0 GATEWAY_HOST=0.0.0.0
CMD ["node", "server/index.ts"]
