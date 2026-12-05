import type { ConfigDocument } from "@/scripts/tasks/features/config.js";
import type { Feature, FeatureStage } from "@/scripts/tasks/features/feature.js";

import type { FeatureConfig } from "./generateConfig.js";
import { configPath, generateConfig, parseConfig, readConfig } from "./generateConfig.js";
import { packFeatureBinary } from "./packBinary.js";
import { derive, ensurePayload, loadSection, payloadPresent } from "./payload.js";

const component = "code-server";

export const documentOf = (config: FeatureConfig): ConfigDocument => ({
  revision: config.revision,
  namespaces: [{ name: component, versions: config.versions, aliases: config.aliases }],
});

const files = ["install", "launch", "postStart"];

export const codeServer: Feature = {
  id: "code-server",
  configPath,
  components: [component],
  document: async () => documentOf(await readConfig()),
  parseDocument: (text, source) => documentOf(parseConfig(text, source)),
  generateConfig,
  repository: () => "code-server",
  stage: (component, key): FeatureStage => ({
    placements: [{ component, key, subdir: ["code-server"] }],
    files,
    binary: true,
  }),
  payload: {
    ensure: async (_component, key, arch, force) => ensurePayload(await loadSection(key), arch, force),
    present: async (_component, key, arch) => payloadPresent(derive(await loadSection(key), arch)),
  },
  binary: { ensure: packFeatureBinary },
  gitTag: (_component, canonical) => `features-code-server-${canonical}`,
};
