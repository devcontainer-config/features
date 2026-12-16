# check=skip=InvalidDefaultArgInFrom
ARG NODE_IMAGE_REF

FROM ${NODE_IMAGE_REF} AS node

FROM mcr.microsoft.com/devcontainers/base:debian
COPY --from=node /features/node/ /opt/devcontainer-config/features/node/
COPY npm-consumer/ /opt/devcontainer-config/features/npm-consumer/
COPY scripts/ /opt/devcontainer-config/verify/
