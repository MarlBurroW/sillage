# syntax=docker/dockerfile:1

# ---- build: pnpm monorepo -> standalone runtime in /out ----
# Full image, not slim: node-pty/better-sqlite3 compile with node-gyp and need
# python3/make/g++, already included here.
FROM node:22-bookworm AS build
RUN corepack enable
# Electron binary only launches desktop app from repository.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
WORKDIR /src

# pnpm store depends only on lockfile: this step stays cached while dependencies
# remain unchanged, regardless of code copied afterward.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm fetch

COPY . .
RUN pnpm install --frozen-lockfile --offline

ARG SILLAGE_VERSION=dev
RUN SILLAGE_VERSION=$SILLAGE_VERSION pnpm build \
 && SILLAGE_VERSION=$SILLAGE_VERSION node scripts/stage-runtime.mjs /out \
# `npm ci` installs exactly the committed shrinkwrap staged next to package.json.
# --legacy-peer-deps: Claude SDK declares zod@^4 peer while project uses Zod 3;
# pnpm tolerates this mismatch, strict npm resolution does not.
 && cd /out && npm ci --omit=dev --legacy-peer-deps --no-audit --no-fund \
# Optional packages contain only the `claude` binary, 263 MB per architecture.
# Runner always supplies `pathToClaudeCodeExecutable`, resolved to system or
# Sillage-installed CLI, bypassing SDK internal resolution; this binary is unused.
 && rm -rf /out/node_modules/@anthropic-ai/claude-agent-sdk-*

# ---- runtime ----
FROM node:22-bookworm-slim

# git is essential (worktrees, diffs); tini reaps PTY children; bzip2 opens the
# archive of an agent added from the ACP registry, which Node cannot.
#
# Agent CLIs are not bundled: at 263/347 MB they made up 73% of image size,
# increasing with each CLI. Sillage installs on demand through interface into
# data directory, already a volume surviving container replacement. Users install
# only what they use. Base-image npm performs installation.
#
# Nor is the agents' Chromium, installed the same way, but what it links to has to
# be here: only root adds system packages, and the server runs as `node`. This is
# Playwright's list for Debian 12, then fonts: Arial and Times look-alikes, colour
# emoji, and Unifont so that no script shows as empty boxes. 28 MB compressed in all.
# Its sandbox needs an option of the container too: deploy/docker-compose.example.yml.
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates openssh-client tini bzip2 \
      libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 libcairo2 libcups2 \
      libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 libnspr4 libnss3 libpango-1.0-0 libx11-6 \
      libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
      fonts-liberation fonts-noto-color-emoji fonts-unifont \
 && rm -rf /var/lib/apt/lists/*

# Base-image `node` user (uid 1000) suffices: agents need a real account with
# writable HOME for credentials. Each CLI's sign-in directory is created here, owned by
# `node`, so a volume mounted on it starts writable; the list follows CLI_HOME_DIRS
# (apps/server/src/agents/cli-homes.ts), and deploy-mounts.test.ts checks it.
USER node
RUN mkdir -p /home/node/.local/share/sillage /home/node/.config/sillage \
             /home/node/.claude /home/node/.codex /home/node/.local/share/opencode /home/node/.grok \
             /home/node/.copilot /home/node/.gemini \
             /home/node/workspace

ENV NODE_ENV=production \
    SILLAGE_HOST=0.0.0.0 \
    SILLAGE_WEB_ROOT=/app/web \
    SILLAGE_UPDATE_CHANNEL=docker \
    SILLAGE_HEAP_MB=1024

WORKDIR /app
COPY --from=build --chown=node:node /out /app

# 7318: dev-server previews (docs/previews.md), reached by the reverse proxy for pv-* hosts.
EXPOSE 7317 7318
ENTRYPOINT ["tini", "--"]
# SILLAGE_HEAP_MB: JavaScript memory of the server alone, a ceiling. `exec` leaves node the signals.
CMD ["sh", "-c", "exec node --max-old-space-size=$SILLAGE_HEAP_MB /app/server/main.js"]
