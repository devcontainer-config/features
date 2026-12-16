import { cp } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { parseVerifyArguments, selectionSchema, targetSchema } from "../arguments.js";
import type { Workspace } from "../lifecycle.js";
import { lifecycle } from "../lifecycle.js";
import type { Exec } from "../run.js";
import { runSuite, verifyScript } from "../run.js";
import { userInit } from "../userInit.js";
import { selection } from "./selection.js";

const names = ["default", "smoke"] as const;
type ScenarioName = (typeof names)[number];

const scenarioSelectionSchema = selectionSchema(z.enum(names), names, ["default"]);

const targetSchemaForFeature = targetSchema(z.literal("pnpm"));

const testImagePrefix = "features-verify-pnpm";
const testImageDockerfile = path.join(import.meta.dirname, "test-image.Dockerfile");

const xdgVariables = ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"] as const;

const residuePaths = async (): Promise<string[]> => {
  const roots = await Promise.all(xdgVariables.map((variable) => userInit.xdgRoot(variable)));
  return [
    "/root/.pnpm-store",
    ...[".cache", ".config", ".local/share", ".local/state"].map((dir) => path.posix.join("/root", dir, "pnpm")),
    ...roots.map((root) => path.posix.join(root, "root", "pnpm")),
    path.posix.join(await userInit.xdgPath("XDG_CONFIG_HOME"), "pnpm"),
    path.posix.join(await userInit.xdgPath("XDG_STATE_HOME"), "pnpm"),
  ];
};

const defaultExecs = async (version: string, fixture: string): Promise<Exec[]> => {
  const data = await userInit.xdgPath("XDG_DATA_HOME");
  const bin = path.posix.join(data, "pnpm", "bin");
  const store = path.posix.join(data, "pnpm", "store");
  return [
    {
      command: [verifyScript("version.sh")],
      expect: { stdout: [version] },
    },
    {
      command: ["pn", "--version"],
      expect: { stdout: [version] },
    },
    {
      command: [verifyScript("links.sh")],
      expect: { stdout: ["linked"] },
    },
    {
      command: ["bash", "-l", verifyScript("login-bin.sh"), bin],
      expect: { stdout: [bin] },
    },
    {
      command: ["bash", "-l", verifyScript("store-path.sh"), data, store],
      expect: { stdout: ["store"] },
    },
    {
      command: ["bash", "-l", verifyScript("global-install.sh"), fixture, bin],
      expect: { stdout: ["verify-cli-ok"] },
    },
    {
      command: [verifyScript("dlx.sh"), fixture],
      expect: { stdout: ["verify-cli-ok"] },
    },
    {
      command: ["pnpx", "--silent", fixture],
      expect: { stdout: ["verify-cli-ok"] },
    },
    {
      command: ["pnx", "--silent", fixture],
      expect: { stdout: ["verify-cli-ok"] },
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
    expect: { stdout: [version] },
  },
  { command: ["pnpm", "--help"], expect: { exitCode: 0 } },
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
  console.log(`>>> verify pnpm: selection version=${derived.key} ref=${derived.ref}`);

  await runSuite({
    ...options,
    name: "pnpm",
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
              args: [`PNPM_IMAGE_REF=${derived.ref}`],
            },
            execs: await execsOf[name](derived.key, path.posix.join(workspace.containerPath, "fixture")),
            stage: name === "default" ? stageFixture : undefined,
          };
        }),
      ),
  });
};
