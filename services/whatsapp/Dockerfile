# syntax=docker/dockerfile:1
#
# WhatsApp Service. Contexto do build = raiz do monorepo, porque o serviço usa
# a biblioteca de models e de segredos da API (packages/api/src/lib) para ler
# os dados que continuam na plataforma, e o schema Prisma dela.
#
#   docker build -f services/whatsapp/Dockerfile -t arara-whatsapp:local .

FROM node:22-bookworm-slim AS builder
WORKDIR /app/services/whatsapp

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

COPY services/whatsapp/package.json services/whatsapp/package-lock.json ./
RUN npm ci

COPY packages/api/prisma /app/packages/api/prisma
COPY packages/api/src /app/packages/api/src
COPY services/whatsapp/tsconfig.json ./
COPY services/whatsapp/src ./src
COPY services/whatsapp/scripts ./scripts

# O `prisma generate` procura o @prisma/client a partir da pasta do schema; sem
# isto ele instalaria um em /app/packages/api e o client gerado não estaria
# onde o serviço o carrega.
RUN ln -s /app/services/whatsapp/node_modules /app/packages/api/node_modules \
    && npx prisma generate --schema /app/packages/api/prisma/schema.prisma \
    && test -f node_modules/.prisma/client/index.js \
    && npx tsc -p tsconfig.json \
    && echo '{"type":"commonjs"}' > dist/packages/package.json
# ↑ A biblioteca da API compila como CommonJS (segue o package.json dela); no
# dist ela ficaria sob o "type": "module" do serviço sem esse marcador.

FROM node:22-bookworm-slim AS runner
WORKDIR /app/services/whatsapp
ENV NODE_ENV=production

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 arara \
    && useradd --system --uid 1001 --gid arara arara

COPY services/whatsapp/package.json services/whatsapp/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/services/whatsapp/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/services/whatsapp/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/services/whatsapp/dist ./dist
COPY services/whatsapp/db/migrations ./db/migrations
ENV WA_MIGRATIONS_DIR=/app/services/whatsapp/db/migrations

USER arara
EXPOSE 4200
CMD ["node", "dist/services/whatsapp/src/main.js", "api"]
