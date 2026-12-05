# Docker in Docker (docker-in-docker)

Runs a Docker daemon inside the container.

## Example Usage

```dockerfile
FROM ghcr.io/devcontainer-config/features/docker-in-docker AS docker-in-docker

FROM base-image
COPY --from=docker-in-docker /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
```

## Examples

Install docker-in-docker with buildx and compose:

```dockerfile
FROM ghcr.io/devcontainer-config/features/docker-in-docker AS docker-in-docker

FROM base-image
COPY --from=docker-in-docker /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
```

Install components separately:

```dockerfile
FROM ghcr.io/devcontainer-config/features/docker-in-docker/engine AS docker-in-docker-engine
FROM ghcr.io/devcontainer-config/features/docker-in-docker/buildx AS docker-in-docker-buildx
FROM ghcr.io/devcontainer-config/features/docker-in-docker/compose AS docker-in-docker-compose

FROM base-image
COPY --from=docker-in-docker-engine /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY --from=docker-in-docker-buildx /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
COPY --from=docker-in-docker-compose /features/docker-in-docker/ /opt/devcontainer-config/features/docker-in-docker/
```

The engine image carries the `install` and `entrypoint` hooks. A buildx or compose overlay without the engine image has no `install` and is not a usable feature.

The devcontainer must be privileged:

`devcontainer.json`:

```json
{
  // ...
  "privileged": true
  // ...
}
```

## Installed files

`install` links every file of each staged component directory:

| Component directory | Link directory                                     |
| ------------------- | -------------------------------------------------- |
| `engine/<key>/`     | `/usr/local/bin/` and `/usr/local/libexec/docker/` |
| `buildx/<key>/`     | `/usr/local/libexec/docker/cli-plugins/`           |
| `compose/<key>/`    | `/usr/local/libexec/docker/cli-plugins/`           |

## Runtime

The inner daemon uses:

- data root `/var/lib/devcontainer-config/features/docker`, on the `features` Feature's state volume;
- socket `/var/run/docker.sock`;
- exec root `/var/run/docker`;
- pid file `/var/run/docker.pid`;
- log `/var/log/docker-in-docker.log`.

---

_Note: This file was auto-generated from the [feature.json](https://github.com/devcontainer-config/features/blob/main/features/docker-in-docker/feature.json). Add additional notes to a `NOTES.md`._
