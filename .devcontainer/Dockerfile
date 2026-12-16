FROM ghcr.io/devcontainer-config/features/node:24 as node
FROM ghcr.io/devcontainer-config/features/pnpm:11 as pnpm
FROM ghcr.io/devcontainer-config/features/docker-in-docker as docker-in-docker
FROM ghcr.io/devcontainer-config/features/dotnet/sdk:10 as dotnet

FROM scratch AS features

COPY --from=node /features/node/ /opt/devcontainer-config/features/node/
COPY --from=pnpm /features/pnpm/ /opt/devcontainer-config/features/pnpm/
COPY --from=docker-in-docker /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY --from=dotnet /features/dotnet/ /opt/devcontainer-config/features/dotnet/

FROM mcr.microsoft.com/devcontainers/base:debian13

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    clang \
    zlib1g-dev \
    lld \
  && rm -rf /var/lib/apt/lists/*

COPY --from=features /opt/devcontainer-config/features/ /opt/devcontainer-config/features/
