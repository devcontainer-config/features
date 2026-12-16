# pnpm

Installs the pnpm package manager.

## Example Usage

```dockerfile
FROM ghcr.io/devcontainer-config/features/pnpm AS pnpm

FROM base-image
COPY --from=pnpm /features/pnpm/ /opt/devcontainer-config/features/pnpm/
```

## Installed files

| Source                         | Destination              |
| ------------------------------ | ------------------------ |
| `pnpm`                         | `/usr/local/bin/pnpm`    |
| `pn` script                    | `/usr/local/bin/pn`      |
| `pnpx` script                  | `/usr/local/bin/pnpx`    |
| `pnx` script                   | `/usr/local/bin/pnx`     |
| global bin directory on `PATH` | `/etc/profile.d/pnpm.sh` |

---

_Note: This file was auto-generated from the [feature.json](https://github.com/devcontainer-config/features/blob/main/features/pnpm/feature.json). Add additional notes to a `NOTES.md`._
