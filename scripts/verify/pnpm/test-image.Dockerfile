# check=skip=InvalidDefaultArgInFrom
ARG PNPM_IMAGE_REF

FROM ${PNPM_IMAGE_REF} AS pnpm

FROM mcr.microsoft.com/devcontainers/base:debian
COPY --from=pnpm /features/pnpm/ /opt/devcontainer-config/features/pnpm/
COPY scripts/ /opt/devcontainer-config/verify/
