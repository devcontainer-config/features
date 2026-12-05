import path from "node:path";

import { z } from "zod";

import { parseVerifyArguments, selectionSchema, targetSchema } from "../arguments.js";
import { lifecycle } from "../lifecycle.js";
import type { Exec } from "../run.js";
import { runSuite, verifyScript } from "../run.js";
import { userInit } from "../userInit.js";
import { selection } from "./selection.js";

const names = ["default", "smoke"] as const;
type ScenarioName = (typeof names)[number];

const scenarioSelectionSchema = selectionSchema(z.enum(names), names, ["default"]);

const targetSchemaForFeature = targetSchema(z.literal("github-cli"));

const testImagePrefix = "features-verify-github-cli";
const testImageDockerfile = path.join(import.meta.dirname, "test-image.Dockerfile");
const featureDir = "/opt/devcontainer-config/features/github-cli";

const completionFiles = [
  "/usr/local/share/bash-completion/completions/gh",
  "/usr/local/share/zsh/site-functions/_gh",
  "/usr/local/share/fish/vendor_completions.d/gh.fish",
];

const bashCompletionRegistration: Exec = {
  command: ["bash", "-l", verifyScript("bash-completion-registered.sh")],
  expect: { stdout: ["complete -o default -F __start_gh gh"] },
};

const zshCompletionRegistration: Exec = {
  command: ["zsh", "-f", verifyScript("zsh-completion-registered.sh")],
  expect: { stdout: ["_gh"] },
};

const defaultExecs = (version: string, residuePaths: readonly string[]): Exec[] => [
  {
    command: [verifyScript("version.sh")],
    expect: { stdout: [`gh version ${version}`] },
  },
  { command: ["gh", "--help"], expect: { exitCode: 0 } },
  {
    command: [verifyScript("command-path.sh")],
    expect: { stdout: ["/usr/local/bin/gh"] },
  },
  {
    command: ["readlink", "-f", "/usr/local/bin/gh"],
    expect: { stdout: [`${featureDir}/bin/gh`] },
  },
  {
    command: [
      verifyScript("feature-copied.sh"),
      `${featureDir}/share/man/man1`,
      "/usr/local/share/man/man1",
      `${featureDir}/LICENSE`,
      "/usr/local/share/doc/gh/LICENSE",
    ],
    expect: { stdout: ["copied"] },
  },
  {
    command: [verifyScript("files-present.sh"), ...completionFiles],
    expect: { stdout: ["present"] },
  },
  bashCompletionRegistration,
  zshCompletionRegistration,
  {
    command: [verifyScript("profile-line.sh")],
    expect: { stdout: [] },
  },
  {
    command: ["bash", "-l", verifyScript("telemetry-env.sh")],
    expect: { stdout: ["false"] },
  },
  {
    command: [verifyScript("residue-clean.sh"), ...residuePaths],
    expect: { stdout: ["clean"] },
  },
];

const smokeExecs = (version: string): Exec[] => [
  {
    command: [verifyScript("version.sh")],
    expect: { stdout: [`gh version ${version}`] },
  },
  {
    command: [verifyScript("command-path.sh")],
    expect: { stdout: ["/usr/local/bin/gh"] },
  },
  { command: ["gh", "--help"], expect: { exitCode: 0 } },
];

const execsOf: Record<ScenarioName, (version: string, residuePaths: readonly string[]) => readonly Exec[]> = {
  default: defaultExecs,
  smoke: smokeExecs,
};

export const verify = async (argv: string[]): Promise<void> => {
  const { options, scenarios: requested, component, version } = await parseVerifyArguments(argv);
  const selected = scenarioSelectionSchema.parse(requested);
  const target = targetSchemaForFeature.parse({ component, version });
  const derived = await selection.derive(options.channel, options.prefix, target?.key);
  console.log(`>>> verify github-cli: selection version=${derived.key} ref=${derived.ref}`);

  const residuePaths = [
    "/root/.config/gh",
    "/root/.local/state/gh",
    "/root/.local/share/gh",
    "/root/.cache/gh",
    ...(await Promise.all(
      ["XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME"].map(async (variable) =>
        path.posix.join(await userInit.xdgPath(variable), "gh"),
      ),
    )),
  ];

  await runSuite({
    ...options,
    name: "github-cli",
    create: (root) =>
      selected.map((name) => ({
        name,
        workspace: lifecycle.workspaceAt(root, name),
        testImage: {
          tag: `${testImagePrefix}:${derived.key}`,
          components: [derived],
          dockerfile: testImageDockerfile,
          args: [`GITHUB_CLI_IMAGE_REF=${derived.ref}`],
        },
        execs: execsOf[name](derived.key, residuePaths),
      })),
  });
};
