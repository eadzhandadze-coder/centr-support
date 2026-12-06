FROM node:24-alpine
WORKDIR /app
COPY package.json core.mjs server.mjs ./
COPY public ./public
ENV HOST=0.0.0.0 PORT=3000 DB_PATH=/data/support.sqlite
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "server.mjs"]
