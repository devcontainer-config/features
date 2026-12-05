import path from "node:path";

import { z } from "zod";

import type { Component } from "@/scripts/tasks/features/docker-in-docker/generateConfig.js";

import { selectionSchema } from "../arguments.js";
import type { ComponentImage, TestImage, Workspace } from "../lifecycle.js";
import type { Exec, Scenario } from "../run.js";
import { verifyScript } from "../run.js";
import type { Selection, SelectionTarget } from "./selection.js";
import { staging, workload } from "./staging.js";

const names = ["default", "restart", "workload", "smoke"] as const;
type ScenarioName = (typeof names)[number];

export const scenarioSelectionSchema = selectionSchema(z.enum(names), names, ["default", "restart", "workload"]);

const testImagePrefix = "features-verify-docker-in-docker";
const featureDir = "/opt/devcontainer-config/features/docker-in-docker";
const dataRoot = "/var/lib/devcontainer-config/features/docker";
const logPath = "/var/log/docker-in-docker.log";
const innerTag = "features-verify-docker-in-docker-inner";
const runArgs = [
  "--network=none",
  "--privileged",
  "--hostname",
  "docker-in-docker",
  "--add-host",
  "docker-in-docker:127.0.0.1",
] as const;

interface ScenarioContext {
  selection: Selection;
  target: SelectionTarget | undefined;
  workspace: Workspace;
  force: boolean;
}

const engineDir = (selection: Selection): string => `${featureDir}/engine/${selection.components.engine.key}`;

const buildxDir = (selection: Selection): string => `${featureDir}/buildx/${selection.components.buildx.key}`;

const composeDir = (selection: Selection): string => `${featureDir}/compose/${selection.components.compose.key}`;

const ready = (selection: Selection): Exec => ({
  command: [verifyScript("ready.sh"), logPath],
  expect: { stdout: [selection.components.engine.key] },
});

const engineVersion = (selection: Selection): Exec => ({
  command: [verifyScript("engine-version.sh")],
  expect: { stdout: [`Docker version ${selection.components.engine.key}`] },
});

const buildxVersion = (selection: Selection): Exec => ({
  command: [verifyScript("buildx-version.sh")],
  expect: { stdout: [`v${selection.components.buildx.key}`] },
});

const composeVersion = (selection: Selection): Exec => ({
  command: ["docker", "compose", "version", "--short"],
  expect: { stdout: [selection.components.compose.key] },
});

const daemonRoot: Exec = {
  command: ["docker", "info", "--format", "{{.DockerRootDir}}"],
  expect: { stdout: [dataRoot] },
};

const links = (selection: Selection): Exec => ({
  command: [verifyScript("links-installed.sh"), engineDir(selection), buildxDir(selection), composeDir(selection)],
  expect: { stdout: ["linked"] },
});

const groups: readonly Exec[] = [
  {
    command: [verifyScript("group-member.sh")],
    expect: { stdout: ["member"] },
  },
  {
    command: [verifyScript("group-present.sh")],
    expect: { stdout: ["present"] },
  },
];

const entrypointStable: Exec = {
  command: [verifyScript("entrypoint-stable.sh"), `${featureDir}/entrypoint`],
  expect: { stdout: ["stable"] },
};

const loadInner = (workspace: Workspace): Exec => ({
  command: ["docker", "load", "--quiet", "--input", `${workspace.containerPath}/inner.tar`],
  expect: { stdout: [`Loaded image: ${innerTag}:latest`] },
});

const innerPresent: Exec = {
  command: [verifyScript("image-present.sh"), innerTag],
  expect: { stdout: ["present"] },
};

const innerRun = (selection: Selection): Exec => ({
  command: [verifyScript("image-run-matches.sh"), innerTag, `${engineDir(selection)}/docker`],
  expect: { stdout: ["matched"] },
});

const absent = (command: readonly string[]): Exec => ({
  command: [verifyScript("command-absent.sh"), ...command],
  expect: { stdout: ["absent"] },
});

const defaultExecs = (selection: Selection, workspace: Workspace): readonly Exec[] => [
  ready(selection),
  engineVersion(selection),
  buildxVersion(selection),
  composeVersion(selection),
  daemonRoot,
  links(selection),
  ...groups,
  entrypointStable,
  loadInner(workspace),
  innerRun(selection),
];

const restartExecs = (selection: Selection): readonly Exec[] => [
  ready(selection),
  innerPresent,
  daemonRoot,
  innerRun(selection),
];

const workloadExecs = (selection: Selection, workspace: Workspace): readonly Exec[] => {
  const composePath = `${workspace.containerPath}/workload/compose.yaml`;
  return [
    ready(selection),
    {
      command: [verifyScript("buildx-build.sh"), `${workspace.containerPath}/workload`, workload.image],
      expect: { stdout: ["built"] },
    },
    {
      command: [verifyScript("image-run-matches.sh"), workload.image, `${engineDir(selection)}/docker`],
      expect: { stdout: ["matched"] },
    },
    {
      command: [verifyScript("compose-up.sh"), composePath],
      expect: { stdout: ["up"] },
    },
    {
      command: [verifyScript("compose-present.sh"), workload.project],
      expect: { stdout: ["present"] },
    },
    {
      command: [verifyScript("compose-down.sh"), composePath],
      expect: { stdout: ["down"] },
    },
    {
      command: [verifyScript("compose-removed.sh"), workload.project],
      expect: { stdout: ["removed"] },
    },
  ];
};

const smokeExecs = (selection: Selection, component: Component): readonly Exec[] => {
  switch (component) {
    case "engine":
      return [
        ready(selection),
        engineVersion(selection),
        daemonRoot,
        absent(["docker", "buildx", "version"]),
        absent(["docker", "compose", "version"]),
      ];
    case "buildx":
      return [
        ready(selection),
        engineVersion(selection),
        buildxVersion(selection),
        daemonRoot,
        absent(["docker", "compose", "version"]),
      ];
    case "compose":
      return [
        ready(selection),
        engineVersion(selection),
        composeVersion(selection),
        daemonRoot,
        absent(["docker", "buildx", "version"]),
      ];
    case "bundle":
      return [
        ready(selection),
        engineVersion(selection),
        buildxVersion(selection),
        composeVersion(selection),
        daemonRoot,
      ];
  }
};

const bundleImage = (name: string, selection: Selection): TestImage => ({
  tag: `${testImagePrefix}:${name}-${selection.components.bundle.key}`,
  components: Object.values(selection.components),
  dockerfile: path.join(import.meta.dirname, "test-image.Dockerfile"),
  args: [`DOCKER_IN_DOCKER_IMAGE_REF=${selection.components.bundle.ref}`],
});

const smokeImage = (selection: Selection, target: SelectionTarget): TestImage => {
  const targetImage: ComponentImage = selection.components[target.component];
  if (target.component === "bundle" || target.component === "engine") {
    return {
      tag: `${testImagePrefix}:smoke-${target.component}-${targetImage.key}`,
      components: [targetImage],
      dockerfile: path.join(import.meta.dirname, "test-image.Dockerfile"),
      args: [`DOCKER_IN_DOCKER_IMAGE_REF=${targetImage.ref}`],
    };
  }
  return {
    tag: `${testImagePrefix}:smoke-${target.component}-${targetImage.key}`,
    components: [selection.components.engine, targetImage],
    dockerfile: path.join(import.meta.dirname, "test-image-split.Dockerfile"),
    args: [`ENGINE_IMAGE_REF=${selection.components.engine.ref}`, `COMPONENT_IMAGE_REF=${targetImage.ref}`],
  };
};

const createScenario = (name: ScenarioName, context: ScenarioContext): Scenario => {
  const { selection, target, workspace } = context;
  switch (name) {
    case "default":
      return {
        name,
        workspace,
        testImage: bundleImage(name, selection),
        runArgs,
        execs: defaultExecs(selection, workspace),
        stage: (staged) => staging.innerImage(staged, selection, context.force),
      };
    case "restart":
      return {
        name,
        workspace,
        testImage: bundleImage(name, selection),
        runArgs,
        execs: [ready(selection), loadInner(workspace)],
        restart: restartExecs(selection),
        stage: (staged) => staging.innerImage(staged, selection, context.force),
      };
    case "workload":
      return {
        name,
        workspace,
        testImage: bundleImage(name, selection),
        runArgs,
        execs: workloadExecs(selection, workspace),
        stage: (staged) => staging.workload(staged, selection, context.force),
      };
    case "smoke": {
      if (target === undefined) {
        throw new Error("The smoke scenario requires a target component and version");
      }
      return {
        name,
        workspace,
        testImage: smokeImage(selection, target),
        runArgs,
        execs: smokeExecs(selection, target.component),
      };
    }
  }
};

export const scenarios = {
  create: createScenario,
} as const;
