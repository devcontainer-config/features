import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path, { posix } from "node:path";

import { $ } from "execa";

import { projectRoot } from "@/scripts/project.js";
import { project$$ } from "@/scripts/shell.js";
import { login } from "@/scripts/tasks/features/registry.js";

import type { ImagesMode } from "./arguments.js";

const baseImage = "mcr.microsoft.com/devcontainers/base:debian";
const cliFeatures = ["features", "user-init"];
const featureSourcePath = path.join(projectRoot, ".devcontainer/features/src");

const $$docker = $({ reject: false, stdin: "ignore", stderr: "ignore" });
const $$capture = $({ reject: false, stdio: ["ignore", "pipe", "pipe"], verbose: "full", cwd: projectRoot });

export const remoteUser = "verify";

export interface Workspace {
  path: string;
  containerPath: string;
}

export interface ComponentImage {
  component: string;
  key: string;
  ref: string;
}

export interface TestImageFile {
  name: string;
  source: string;
}

export interface TestImage {
  tag: string;
  components: readonly ComponentImage[];
  dockerfile: string;
  args: readonly string[];
  files?: readonly TestImageFile[];
}

export interface Command {
  command: readonly string[];
  env?: Readonly<Record<string, string>>;
}

export interface CommandResult {
  command: readonly string[];
  exitCode: number | undefined;
  stdout: string;
  stderr: string;
}

export interface StartedCommand {
  command: readonly string[];
  hasExited(): boolean;
  output(): string;
  kill(): Promise<void>;
}

export interface WorkspaceConfig {
  remoteEnv?: Readonly<Record<string, string>>;
  runArgs?: readonly string[];
}

export interface ProvisionOptions {
  images: ImagesMode;
  channel: string;
  prefix: string;
  force: boolean;
}

const workspaceAt = (root: string, name: string): Workspace => {
  const directory = `workspace-${name}`;
  return { path: path.join(root, directory), containerPath: posix.join("/workspaces", directory) };
};

const workspaceImageName = (workspace: Workspace): string => {
  const folderHash = createHash("sha256").update(workspace.path).digest("hex");
  return `vsc-${path.basename(workspace.path)}-${folderHash}`;
};

const workspaceImages = async (workspace: Workspace): Promise<string[]> => {
  const name = workspaceImageName(workspace);
  const { stdout } = await $$docker`docker images ${["--format", "{{.Repository}}:{{.Tag}}"]}`;
  return stdout.split("\n").filter((tag) => tag.startsWith(name));
};

const provisionComponent = async (
  feature: string,
  { component, key, ref }: ComponentImage,
  options: ProvisionOptions,
): Promise<void> => {
  if (options.images === "pull") {
    await project$$`docker pull ${ref}`;
    return;
  }
  const target = [...["--feature", feature], ...["--component", component], ...["--version", key]];
  await project$$`tsx scripts/tasks/features/pipeline.ts fetch-payload ${[
    ...target,
    ...(options.force ? ["--force"] : []),
  ]}`;
  await project$$`tsx scripts/tasks/features/pipeline.ts build-image ${[
    ...target,
    ...["--channel", options.channel],
    ...["--prefix", options.prefix],
  ]}`;
};

const provision = async (
  feature: string,
  images: readonly ComponentImage[],
  options: ProvisionOptions,
): Promise<void> => {
  if (options.images === "pull") {
    await login(options.prefix);
  }
  const unique = new Map<string, ComponentImage>();
  for (const image of images) {
    unique.set(`${image.component}:${image.key}`, image);
  }
  for (const image of unique.values()) {
    await provisionComponent(feature, image, options);
  }
  const inspect = await $$docker`docker image inspect ${baseImage}`;
  if (inspect.exitCode !== 0) {
    await project$$`docker pull ${baseImage}`;
  }
};

const buildTestImage = async (root: string, image: TestImage, scriptsPath: string): Promise<void> => {
  const ctxPath = await mkdtemp(path.join(root, "ctx-"));
  for (const file of image.files ?? []) {
    await cp(file.source, path.join(ctxPath, file.name), { recursive: true });
  }
  await cp(scriptsPath, path.join(ctxPath, "scripts"), { recursive: true });
  await project$$`docker buildx build ${[
    "--network=none",
    "--load",
    ...["--tag", image.tag],
    ...["--file", image.dockerfile],
    ...image.args.flatMap((arg) => ["--build-arg", arg]),
    ctxPath,
  ]}`;
};

const createWorkspace = async (workspace: Workspace, image: string, config: WorkspaceConfig = {}): Promise<void> => {
  const devcontainerPath = path.join(workspace.path, ".devcontainer");
  await mkdir(devcontainerPath, { recursive: true });
  for (const feature of cliFeatures) {
    await cp(path.join(featureSourcePath, feature), path.join(devcontainerPath, feature), { recursive: true });
  }
  const data = {
    image,
    features: { "./features": {}, "./user-init": {} },
    remoteUser,
    containerUser: remoteUser,
    runArgs: config.runArgs ?? ["--network=none"],
    remoteEnv: config.remoteEnv === undefined ? undefined : { ...config.remoteEnv },
  };
  await writeFile(path.join(devcontainerPath, "devcontainer.json"), `${JSON.stringify(data, null, 2)}\n`);
};

const buildContainer = async (workspace: Workspace): Promise<void> => {
  await project$$`devcontainer build ${["--workspace-folder", workspace.path]}`;
};

const containerIds = async (workspace: Workspace): Promise<string[]> => {
  const filter = `label=devcontainer.config_file=${path.join(workspace.path, ".devcontainer/devcontainer.json")}`;
  const { exitCode, stdout, stderr } =
    await $$capture`docker ps -a ${[...["--filter", filter], ...["--format", "{{.ID}}"]]}`;
  if (exitCode !== 0) {
    throw new Error(`docker ps -a exited with code ${exitCode}: ${stderr.trim()}`);
  }
  return [...new Set(stdout.split("\n").filter(Boolean))];
};

const requireContainer = async (workspace: Workspace): Promise<string> => {
  const ids = await containerIds(workspace);
  const [container] = ids;
  if (container === undefined || ids.length !== 1) {
    throw new Error(`${workspace.path}: expected one devcontainer container, found ${ids.length}`);
  }
  return container;
};

const startContainer = async (workspace: Workspace): Promise<void> => {
  await project$$`devcontainer up ${["--workspace-folder", workspace.path]}`;
  if ((await workspaceImages(workspace)).length === 0) {
    throw new Error(
      `devcontainer up ${workspace.path}: no images matching ${workspaceImageName(workspace)}*; the devcontainer CLI folder image naming may have changed`,
    );
  }
};

const restartContainer = async (workspace: Workspace): Promise<void> => {
  const container = await requireContainer(workspace);
  await project$$`docker stop ${container}`;
  await project$$`devcontainer up ${["--workspace-folder", workspace.path]}`;
  const restarted = await requireContainer(workspace);
  if (restarted !== container) {
    throw new Error(
      `devcontainer up ${workspace.path}: the container ${container} was replaced by ${restarted}; a restart must start the same container`,
    );
  }
};

const shellInterpreters = new Set(["ash", "bash", "dash", "ksh", "mksh", "sh", "zsh"]);
const shellFlags = new Set(["-f", "-l", "--login"]);

const assertNoInlineShell = (command: readonly string[]): void => {
  for (const [index, program] of command.entries()) {
    if (!shellInterpreters.has(path.basename(program))) {
      continue;
    }
    const rejected = command.slice(index + 1).find((argument) => argument.startsWith("-") && !shellFlags.has(argument));
    if (rejected !== undefined) {
      throw new Error(
        `devcontainer exec ${command.join(" ")}: ${rejected} is not allowed after ${path.basename(program)}; inline shell scripts are forbidden; stage a .sh file into the test image and run it`,
      );
    }
  }
};

const execInContainer = async (workspace: Workspace, command: Command): Promise<CommandResult> => {
  assertNoInlineShell(command.command);
  const env = Object.entries(command.env ?? {}).flatMap(([name, value]) => ["--remote-env", `${name}=${value}`]);
  const result = await $$capture`devcontainer exec ${["--workspace-folder", workspace.path]} ${env} ${command.command}`;
  return { command: command.command, exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
};

const startInContainer = (workspace: Workspace, command: readonly string[]): StartedCommand => {
  assertNoInlineShell(command);
  const child = $$capture`devcontainer exec ${["--workspace-folder", workspace.path]} ${command}`;
  const output: string[] = [];
  child.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  return {
    command,
    hasExited: () => child.nodeChildProcess.exitCode !== null || child.nodeChildProcess.signalCode !== null,
    output: () => output.join(""),
    kill: async () => {
      child.kill();
      await child;
    },
  };
};

const expectBuildFailure = async (workspace: Workspace, message: string): Promise<void> => {
  const result = await $$capture`devcontainer build ${["--workspace-folder", workspace.path]}`;
  if (result.exitCode === 0) {
    throw new Error(`devcontainer build ${workspace.path}: expected a failing build`);
  }
  const output = `${result.stdout}\n${result.stderr}`;
  if (!output.includes(message)) {
    throw new Error(
      `devcontainer build ${workspace.path}: expected ${JSON.stringify(message)} in the output:\n${output}`,
    );
  }
};

const removeContainer = async (workspace: Workspace): Promise<void> => {
  const ids = await containerIds(workspace);
  if (ids.length > 0) {
    await $$docker`docker rm --force ${ids}`;
  }
};

const removeImage = async (tag: string): Promise<void> => {
  const inspect = await $$docker`docker image inspect ${tag}`;
  if (inspect.exitCode !== 0) {
    return;
  }
  await project$$`docker image rm ${tag}`;
};

const removeWorkspaceImages = async (workspace: Workspace): Promise<void> => {
  const tags = await workspaceImages(workspace);
  if (tags.length > 0) {
    await project$$`docker image rm ${tags}`;
  }
};

export const lifecycle = {
  provision,
  buildTestImage,
  createWorkspace,
  workspaceAt,
  buildContainer,
  startContainer,
  restartContainer,
  execInContainer,
  startInContainer,
  expectBuildFailure,
  removeContainer,
  removeImage,
  removeWorkspaceImages,
} as const;
