# Node.js (node)

Installs Node.js.

## Example Usage

```dockerfile
FROM ghcr.io/devcontainer-config/features/node AS node

FROM base-image
COPY --from=node /features/node/ /opt/devcontainer-config/features/node/
```

## Installed files

| Source                        | Destination               |
| ----------------------------- | ------------------------- |
| `bin/node`                    | `/usr/local/bin/node`     |
| `bin/npm`                     | `/usr/local/bin/npm`      |
| `bin/npx`                     | `/usr/local/bin/npx`      |
| `bin/corepack` (when present) | `/usr/local/bin/corepack` |
| `prefix=/usr/local`           | `etc/npmrc`               |
| npm prefix and cache          | `/etc/profile.d/node.sh`  |

---

_Note: This file was auto-generated from the [feature.json](https://github.com/devcontainer-config/features/blob/main/features/node/feature.json). Add additional notes to a `NOTES.md`._
