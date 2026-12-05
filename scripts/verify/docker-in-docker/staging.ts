import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { project$$ } from "@/scripts/shell.js";
import { hostArch } from "@/scripts/tasks/features/architecture.js";
import { payloadPath } from "@/scripts/tasks/features/paths.js";

import type { Workspace } from "../lifecycle.js";
import { lifecycle } from "../lifecycle.js";
import type { Selection } from "./selection.js";

const innerTag = "features-verify-docker-in-docker-inner";

const innerDockerfile = ["FROM scratch", "COPY docker /docker", 'ENTRYPOINT ["/docker", "--version"]'].join("\n");

const stageInnerImage = async (workspace: Workspace, selection: Selection, force: boolean): Promise<void> => {
  const key = selection.components.engine.key;
  const args = ["--feature", "docker-in-docker", "--component", "engine", "--version", key];
  await project$$`tsx scripts/tasks/features/pipeline.ts fetch-payload ${args} ${force ? ["--force"] : []}`;
  const cache = payloadPath("docker-in-docker", "engine", key, hostArch());
  const context = await mkdtemp(path.join(workspace.path, "inner-"));
  try {
    await cp(path.join(cache, "docker"), path.join(context, "docker"));
    const dockerfile = path.join(context, "Dockerfile");
    await writeFile(dockerfile, `${innerDockerfile}\n`);
    await project$$`docker buildx build ${[
      "--network=none",
      "--load",
      ...["--tag", innerTag],
      ...["--file", dockerfile],
      context,
    ]}`;
    await project$$`docker save ${["--output", path.join(workspace.path, "inner.tar"), innerTag]}`;
  } finally {
    await rm(context, { recursive: true, force: true });
    await lifecycle.removeImage(innerTag);
  }
};

export const workload = {
  image: "features-verify-docker-in-docker-workload:latest",
  project: "docker-in-docker-workload",
} as const;

const workloadDockerfile = ["FROM scratch", "COPY docker /docker", 'ENTRYPOINT ["/docker", "--version"]'].join("\n");

const workloadCompose = [
  `name: ${workload.project}`,
  "services:",
  "  hello:",
  `    image: ${workload.image}`,
  "    pull_policy: never",
].join("\n");

const stageWorkload = async (workspace: Workspace, selection: Selection, force: boolean): Promise<void> => {
  const key = selection.components.engine.key;
  const args = ["--feature", "docker-in-docker", "--component", "engine", "--version", key];
  await project$$`tsx scripts/tasks/features/pipeline.ts fetch-payload ${args} ${force ? ["--force"] : []}`;
  const cache = payloadPath("docker-in-docker", "engine", key, hostArch());
  const directory = path.join(workspace.path, "workload");
  await mkdir(directory, { recursive: true });
  await cp(path.join(cache, "docker"), path.join(directory, "docker"));
  await writeFile(path.join(directory, "Dockerfile"), `${workloadDockerfile}\n`);
  await writeFile(path.join(directory, "compose.yaml"), `${workloadCompose}\n`);
};

export const staging = { innerImage: stageInnerImage, workload: stageWorkload } as const;
