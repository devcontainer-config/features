import { claimedKey } from "@/scripts/tasks/features/config.js";
import { dockerInDocker } from "@/scripts/tasks/features/docker-in-docker/feature.js";
import type {
  BundleVersion,
  Component,
  FeatureConfig,
} from "@/scripts/tasks/features/docker-in-docker/generateConfig.js";
import { configPath, documentOf, readConfig } from "@/scripts/tasks/features/docker-in-docker/generateConfig.js";
import { imageEntry } from "@/scripts/tasks/features/imageEntries.js";

export interface ComponentImage {
  component: Component;
  key: string;
  ref: string;
}

export interface SelectionTarget {
  component: Component;
  key: string;
}

export interface Selection {
  components: Record<Component, ComponentImage>;
}

const componentImage = (
  config: FeatureConfig,
  component: Component,
  key: string,
  channel: string,
  prefix: string,
): ComponentImage => ({
  component,
  key,
  ref: imageEntry(dockerInDocker, documentOf(config), prefix, channel, { component, key }).canonical,
});

const derive = async (channel: string, prefix: string, target?: SelectionTarget): Promise<Selection> => {
  const config = await readConfig();
  const bundleKey =
    target?.component === "bundle"
      ? target.key
      : claimedKey(config.components.bundle.aliases, "latest", `${configPath} component bundle`);
  const bundle: BundleVersion | undefined = config.components.bundle.versions[bundleKey];
  if (bundle === undefined) {
    throw new Error(`${configPath}: component bundle has no version ${bundleKey}`);
  }
  const keyOf = (component: "engine" | "buildx" | "compose"): string =>
    target?.component === component ? target.key : bundle[component];
  return {
    components: {
      bundle: componentImage(config, "bundle", bundleKey, channel, prefix),
      engine: componentImage(config, "engine", keyOf("engine"), channel, prefix),
      buildx: componentImage(config, "buildx", keyOf("buildx"), channel, prefix),
      compose: componentImage(config, "compose", keyOf("compose"), channel, prefix),
    },
  };
};

export const selection = { derive } as const;
