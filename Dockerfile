FROM node:22-bookworm-slim
WORKDIR /app
COPY --chown=node:node platform/package*.json ./platform/
RUN --mount=type=secret,id=ca,target=/tmp/registry-ca.crt if [ -f /tmp/registry-ca.crt ]; then export NODE_EXTRA_CA_CERTS=/tmp/registry-ca.crt; fi; npm ci --prefix platform --omit=dev --ignore-scripts --no-audit --no-fund
COPY --chown=node:node *.mjs index.html suite.json ./
COPY --chown=node:node platform/*.mjs ./platform/
USER node
ENTRYPOINT ["node","platform/start.mjs"]
CMD ["api"]
