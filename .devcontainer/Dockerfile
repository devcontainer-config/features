FROM ghcr.io/devcontainer-config/features/docker-in-docker as docker-in-docker
FROM ghcr.io/devcontainer-config/features/dotnet/sdk:10 as dotnet

FROM scratch AS features

COPY --from=docker-in-docker /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY --from=dotnet /features/dotnet/ /opt/devcontainer-config/features/dotnet/

FROM mcr.microsoft.com/devcontainers/javascript-node:24-bookworm

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    clang \
    zlib1g-dev \
    lld \
  && rm -rf /var/lib/apt/lists/* \
  && npm install --global pnpm@latest-11

COPY --from=features /opt/devcontainer-config/features/ /opt/devcontainer-config/features/
