# check=skip=InvalidDefaultArgInFrom
ARG DOCKER_IN_DOCKER_IMAGE_REF

FROM ${DOCKER_IN_DOCKER_IMAGE_REF} AS docker-in-docker

FROM mcr.microsoft.com/devcontainers/base:debian
COPY --from=docker-in-docker /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY scripts/ /opt/devcontainer-config/verify/
