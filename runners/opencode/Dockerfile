# Lean 12-Factor OpenCode coding runtime container for AgentOps.
# Runs identically on local Docker Compose, Coolify, Dokploy, and Kubernetes.
# Shares the /work volume with agent-ops-worker; never mounts /var/run/docker.sock.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends git curl ca-certificates ripgrep jq \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable

RUN npm install -g opencode-ai \
 && rm -rf /root/.npm

COPY runners/opencode/start.sh /usr/local/bin/start-runner
RUN chmod +x /usr/local/bin/start-runner \
 && mkdir -p /work /workspace /home/node/.config/opencode \
 && chown -R node:node /work /workspace /home/node

USER node
ENV HOME=/home/node \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    OPENCODE_PORT=4096
WORKDIR /work
EXPOSE 4096
CMD ["start-runner"]
