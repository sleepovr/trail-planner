# Trippin' in the Trees server. Build from the repository root:
#   docker build -f server/Dockerfile -t trippin-server .
FROM node:22-alpine
ARG APP_VERSION=dev
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data PUBLIC_DIR=/app/public APP_VERSION=${APP_VERSION}
WORKDIR /app
RUN apk add --no-cache tzdata openjdk17-jre-headless
# BRouter, the trail routing engine for the route builder (map tiles download to /data on first use)
ARG BROUTER_VERSION=1.7.10
ADD https://github.com/abrensch/brouter/releases/download/v${BROUTER_VERSION}/brouter-${BROUTER_VERSION}.zip /tmp/brouter.zip
RUN mkdir -p /app/brouter && cd /tmp && unzip -q brouter.zip \
 && cp brouter-${BROUTER_VERSION}/brouter-${BROUTER_VERSION}-all.jar /app/brouter/brouter.jar \
 && cp -r brouter-${BROUTER_VERSION}/profiles2 /app/brouter/ \
 && rm -rf /tmp/brouter.zip /tmp/brouter-${BROUTER_VERSION}
ENV JAVA=/usr/lib/jvm/default-jvm/bin/java
ADD https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js /app/public/jspdf.umd.min.js
COPY app/src/main/assets/index.html app/src/main/assets/parks.json /app/public/
COPY server/static/ /app/public/
COPY server/server.js server/parks.js server/parkcheck.js server/routing.js server/osm.js server/osmpbf.js server/friends.js server/weights.js server/merge.js server/recipes.js server/barcodes.js server/gauges.js /app/
# The matching Android app (the build puts it in server/apk/; empty for local builds)
COPY server/apk/ /app/apk/
RUN chmod -R a+rX /app
LABEL org.opencontainers.image.source=https://github.com/sleepovr/trail-planner org.opencontainers.image.title="Trippin' in the Trees server"
EXPOSE 8080
VOLUME /data
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
CMD ["node", "/app/server.js"]
