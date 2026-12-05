import type { ConfigDocument } from "@/scripts/tasks/features/config.js";
import type { Feature, FeatureStage } from "@/scripts/tasks/features/feature.js";

import type { Component } from "./generateConfig.js";
import {
  components,
  componentSchema,
  configPath,
  documentOf,
  generateConfig,
  parseConfig,
  readConfig,
} from "./generateConfig.js";
import { packFeatureBinary } from "./packBinary.js";
import { ensurePayload, loadSection, payloadPresent, sectionOf } from "./payload.js";

const repositories: Record<Component, string> = {
  bundle: "docker-in-docker",
  engine: "docker-in-docker/engine",
  buildx: "docker-in-docker/buildx",
  compose: "docker-in-docker/compose",
};

const hooks = ["install", "entrypoint"];

const stageOf = async (component: Component, key: string): Promise<FeatureStage> => {
  if (component === "bundle") {
    const section = sectionOf(await readConfig(), component, key);
    if (section.component !== "bundle") {
      throw new Error(`${configPath}: ${component} ${key} is not a bundle entry`);
    }
    const { entry } = section;
    return {
      placements: [
        { component: "engine", key: entry.engine, subdir: ["engine", entry.engine] },
        { component: "buildx", key: entry.buildx, subdir: ["buildx", entry.buildx] },
        { component: "compose", key: entry.compose, subdir: ["compose", entry.compose] },
      ],
      files: hooks,
      binary: true,
    };
  }
  return {
    placements: [{ component, key, subdir: [component, key] }],
    files: component === "engine" ? hooks : [],
    binary: component === "engine",
  };
};

export const dockerInDocker: Feature = {
  id: "docker-in-docker",
  configPath,
  components,
  document: async (): Promise<ConfigDocument> => documentOf(await readConfig()),
  parseDocument: (text, source) => documentOf(parseConfig(text, source)),
  generateConfig,
  repository: (component) => repositories[componentSchema.parse(component)],
  stage: (component, key) => stageOf(componentSchema.parse(component), key),
  payload: {
    ensure: async (component, key, arch, force) =>
      ensurePayload(await loadSection(componentSchema.parse(component), key), arch, force),
    present: async (component, key, arch) =>
      payloadPresent(await loadSection(componentSchema.parse(component), key), arch),
  },
  binary: { ensure: packFeatureBinary },
  gitTag: (component, canonical) => `features-docker-in-docker-${componentSchema.parse(component)}-${canonical}`,
};
