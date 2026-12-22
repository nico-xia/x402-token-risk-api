FROM node:24-alpine

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8789

COPY package.json tsconfig.json ./
COPY src ./src

RUN addgroup -S riskapi && adduser -S riskapi -G riskapi && chown -R riskapi:riskapi /app
USER riskapi

EXPOSE 8789

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8789) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/index.ts"]
