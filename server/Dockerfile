# Trippin' in the Trees server. Build from the repository root:
#   docker build -f server/Dockerfile -t trippin-server .
FROM node:22-alpine
ARG APP_VERSION=dev
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data PUBLIC_DIR=/app/public APP_VERSION=${APP_VERSION}
WORKDIR /app
RUN apk add --no-cache tzdata
ADD https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js /app/public/jspdf.umd.min.js
COPY app/src/main/assets/index.html app/src/main/assets/parks.json /app/public/
COPY server/static/ /app/public/
COPY server/server.js server/parks.js server/parkcheck.js /app/
# The matching Android app (the build puts it in server/apk/; empty for local builds)
COPY server/apk/ /app/apk/
RUN chmod -R a+rX /app
EXPOSE 8080
VOLUME /data
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "/app/server.js"]
