import { cp } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { parseVerifyArguments, selectionSchema, targetSchema } from "../arguments.js";
import type { Workspace } from "../lifecycle.js";
import { lifecycle, remoteUser } from "../lifecycle.js";
import type { Exec } from "../run.js";
import { runSuite, verifyScript } from "../run.js";
import { userInit } from "../userInit.js";
import { selection } from "./selection.js";

const names = ["default", "smoke"] as const;
type ScenarioName = (typeof names)[number];

const scenarioSelectionSchema = selectionSchema(z.enum(names), names, ["default"]);

const targetSchemaForFeature = targetSchema(z.literal("node"));

const testImagePrefix = "features-verify-node";
const testImageDockerfile = path.join(import.meta.dirname, "test-image.Dockerfile");

const testImageFiles = [{ name: "npm-consumer", source: path.join(import.meta.dirname, "npm-consumer") }];

const xdgVariables = ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"] as const;

const residuePaths = async (): Promise<string[]> => {
  const roots = await Promise.all(xdgVariables.map((variable) => userInit.xdgRoot(variable)));
  return [
    ...[".cache", ".config", ".local/share", ".local/state"].map((dir) => path.posix.join("/root", dir, "npm")),
    ...roots.map((root) => path.posix.join(root, "root", "npm")),
    path.posix.join("/home", remoteUser, ".npm"),
    path.posix.join(await userInit.xdgPath("XDG_CONFIG_HOME"), "npm"),
    path.posix.join(await userInit.xdgPath("XDG_STATE_HOME"), "npm"),
  ];
};

const defaultExecs = async (version: string, fixture: string): Promise<Exec[]> => {
  const prefix = path.posix.join(await userInit.xdgPath("XDG_DATA_HOME"), "npm");
  const cache = path.posix.join(await userInit.xdgPath("XDG_CACHE_HOME"), "npm");
  return [
    {
      command: [verifyScript("version.sh")],
      expect: { stdout: [`v${version}`] },
    },
    {
      command: [verifyScript("command-path.sh")],
      expect: { stdout: ["/usr/local/bin/node", "/usr/local/bin/npm", "/usr/local/bin/npx"] },
    },
    {
      command: [verifyScript("links.sh")],
      expect: { stdout: ["linked"] },
    },
    {
      command: [verifyScript("npm-version.sh")],
      expect: { stdout: ["match"] },
    },
    {
      command: [verifyScript("corepack-link.sh")],
      expect: { stdout: ["consistent"] },
    },
    {
      command: ["bash", "-l", verifyScript("login-env.sh"), prefix, cache],
      expect: { stdout: [prefix, cache] },
    },
    {
      command: ["bash", "-l", verifyScript("global-install.sh"), fixture],
      expect: { stdout: ["verify-cli-ok"] },
    },
    {
      command: [verifyScript("consumer-cli.sh")],
      expect: { stdout: ["/usr/local/bin/verify-consumer", "verify-consumer-ok"] },
    },
    {
      command: [verifyScript("residue-clean.sh"), ...(await residuePaths())],
      expect: { stdout: ["clean"] },
    },
  ];
};

const smokeExecs = (version: string): Exec[] => [
  {
    command: [verifyScript("version.sh")],
    expect: { stdout: [`v${version}`] },
  },
  { command: ["node", "--help"], expect: { exitCode: 0 } },
  { command: ["npm", "--version"], expect: { exitCode: 0 } },
];

const execsOf: Record<ScenarioName, (version: string, fixture: string) => readonly Exec[] | Promise<readonly Exec[]>> =
  {
    default: defaultExecs,
    smoke: (version) => smokeExecs(version),
  };

const stageFixture = async (workspace: Workspace): Promise<void> => {
  await cp(path.join(import.meta.dirname, "assets", "verify-cli"), path.join(workspace.path, "fixture"), {
    recursive: true,
  });
};

export const verify = async (argv: string[]): Promise<void> => {
  const { options, scenarios: requested, component, version } = await parseVerifyArguments(argv);
  const selected = scenarioSelectionSchema.parse(requested);
  const target = targetSchemaForFeature.parse({ component, version });
  const derived = await selection.derive(options.channel, options.prefix, target?.key);
  console.log(`>>> verify node: selection version=${derived.key} ref=${derived.ref}`);

  await runSuite({
    ...options,
    name: "node",
    create: async (root) =>
      Promise.all(
        selected.map(async (name) => {
          const workspace = lifecycle.workspaceAt(root, name);
          return {
            name,
            workspace,
            testImage: {
              tag: `${testImagePrefix}:${derived.key}`,
              components: [derived],
              dockerfile: testImageDockerfile,
              args: [`NODE_IMAGE_REF=${derived.ref}`],
              files: testImageFiles,
            },
            execs: await execsOf[name](derived.key, path.posix.join(workspace.containerPath, "fixture")),
            stage: name === "default" ? stageFixture : undefined,
          };
        }),
      ),
  });
};
