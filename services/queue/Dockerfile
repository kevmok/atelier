FROM node:24-alpine
WORKDIR /app
# No dependencies: node:http + node:sqlite, TypeScript run through Node's type stripping.
COPY package.json ./
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
ENV NODE_ENV=production PORT=4410 HOST=0.0.0.0 QUEUE_DB=/data/queue.db
EXPOSE 4410
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
