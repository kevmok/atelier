FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY src ./src
USER node
ENV NODE_ENV=production PORT=4411 HOST=0.0.0.0
EXPOSE 4411
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.ts"]
