import { claimedKey } from "@/scripts/tasks/features/config.js";
import { imageEntry } from "@/scripts/tasks/features/imageEntries.js";
import { documentOf, node as nodeFeature } from "@/scripts/tasks/features/node/feature.js";
import type { FeatureConfig } from "@/scripts/tasks/features/node/generateConfig.js";
import { configPath, readConfig } from "@/scripts/tasks/features/node/generateConfig.js";

import type { ComponentImage } from "../lifecycle.js";

export type Selection = ComponentImage;

const selectedKey = (config: FeatureConfig, key: string | undefined): string =>
  key ?? claimedKey(config.aliases, "latest", configPath);

const derive = async (channel: string, prefix: string, key?: string): Promise<Selection> => {
  const config = await readConfig();
  const selected = selectedKey(config, key);
  const { canonical } = imageEntry(nodeFeature, documentOf(config), prefix, channel, {
    component: "node",
    key: selected,
  });
  return { component: "node", key: selected, ref: canonical };
};

export const selection = { derive } as const;
