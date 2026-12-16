import { codeServer } from "./code-server/feature.js";
import { dockerInDocker } from "./docker-in-docker/feature.js";
import { dotnet } from "./dotnet/feature.js";
import type { Feature } from "./feature.js";
import { githubCli } from "./github-cli/feature.js";
import { node } from "./node/feature.js";
import { pnpm } from "./pnpm/feature.js";
import { ripgrep } from "./ripgrep/feature.js";
import { uv } from "./uv/feature.js";

export const features: Readonly<
  Record<"code-server" | "docker-in-docker" | "dotnet" | "github-cli" | "node" | "pnpm" | "ripgrep" | "uv", Feature>
> = {
  "code-server": codeServer,
  "docker-in-docker": dockerInDocker,
  dotnet,
  "github-cli": githubCli,
  node,
  pnpm,
  ripgrep,
  uv,
};
