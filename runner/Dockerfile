# The agent runner: an OpenCode server with the tools the agents need to build and test the
# repositories they work on. Built from the repository root (see compose.dokploy.yaml).
FROM node:22-bookworm

ARG OPENCODE_VERSION=2.4.1
ARG CLAUDE_CODE_VERSION=2.1.325
# The Playwright version of coralworks; only its system libraries are installed here. Each clone
# installs its own Chromium into the home volume, so another version costs no image rebuild.
ARG PLAYWRIGHT_VERSION=1.63.0

RUN curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh ripgrep jq fonts-noto-core \
 && npx -y playwright@${PLAYWRIGHT_VERSION} install-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm \
 && git config --system credential.https://github.com.helper '!gh auth git-credential'

RUN npm install -g @opencode/cli@${OPENCODE_VERSION} @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && rm -rf /root/.npm \
 && corepack enable

COPY opencode/agents /opt/agent-ops/agents
COPY runner/start.sh /usr/local/bin/start-runner

# Named volumes copy this ownership on first mount, so the agents can write to them.
RUN mkdir -p /work /workspace /home/node/.config/opencode/agents \
 && chown -R node:node /work /workspace /home/node

USER node
ENV HOME=/home/node \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    DISABLE_AUTOUPDATER=1 \
    PLAYWRIGHT_BROWSERS_PATH=/home/node/.cache/ms-playwright
WORKDIR /workspace
EXPOSE 4096
CMD ["start-runner"]
