# check=skip=InvalidDefaultArgInFrom
ARG ENGINE_IMAGE_REF
ARG COMPONENT_IMAGE_REF

FROM ${ENGINE_IMAGE_REF} AS engine
FROM ${COMPONENT_IMAGE_REF} AS component

FROM mcr.microsoft.com/devcontainers/base:debian
COPY --from=engine /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY --from=component /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY scripts/ /opt/devcontainer-config/verify/
