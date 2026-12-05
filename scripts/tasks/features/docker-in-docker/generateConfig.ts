import path from "node:path";

import { z } from "zod";

import { projectRoot } from "@/scripts/project.js";
import type { ConfigDocument } from "@/scripts/tasks/features/config.js";
import { checkTagNamespace, configFile } from "@/scripts/tasks/features/config.js";

import { dockerArchOptions, ridFor } from "../architecture.js";
import { artifactOf, trackedRelease, versionAliasesOf } from "../githubReleases.js";
import type { EnginePin } from "./engine.js";
import { discoverEngine } from "./engine.js";

export const configPath = path.resolve(projectRoot, "features/docker-in-docker/config.json");

export const components = ["engine", "buildx", "compose", "bundle"] as const;
export type Component = (typeof components)[number];

export const componentSchema = z.enum(components);

const artifactSchema = z.strictObject({ url: z.string(), sha256: z.string() });
const enginePinSchema = z.strictObject({ manifest: z.string(), sha256: z.string() });

const engineVersionSchema = z.strictObject({
  "linux-x64": enginePinSchema,
  "linux-arm64": enginePinSchema,
});

const artifactVersionSchema = z.strictObject({
  "linux-x64": artifactSchema,
  "linux-arm64": artifactSchema,
});

const bundleVersionSchema = z.strictObject({
  engine: z.string(),
  buildx: z.string(),
  compose: z.string(),
});

const aliasTableSchema = z.record(z.string(), z.array(z.string()));

const componentEntrySchema = <S extends z.ZodType>(versions: S) =>
  z.strictObject({ versions: z.record(z.string(), versions), aliases: aliasTableSchema });

export const featureConfigSchema = z.strictObject({
  revision: z.int().min(1),
  components: z.strictObject({
    engine: componentEntrySchema(engineVersionSchema),
    buildx: componentEntrySchema(artifactVersionSchema),
    compose: componentEntrySchema(artifactVersionSchema),
    bundle: componentEntrySchema(bundleVersionSchema),
  }),
});

export type EngineVersion = z.infer<typeof engineVersionSchema>;
export type ArtifactVersion = z.infer<typeof artifactVersionSchema>;
export type BundleVersion = z.infer<typeof bundleVersionSchema>;
export type FeatureConfig = z.infer<typeof featureConfigSchema>;

const bundleKeyPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.0$/u;

const bundleKey = (key: string, source: string): { major: number; minor: number } => {
  const match = bundleKeyPattern.exec(key);
  if (match?.[1] === undefined || match[2] === undefined) {
    throw new Error(`${source}: bundle version ${key} does not have the form <major>.<minor>.0`);
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
};

const validateConfig = (config: FeatureConfig, source: string): void => {
  for (const component of components) {
    const { versions, aliases } = config.components[component];
    checkTagNamespace({
      source: `${source} component ${component}`,
      revision: config.revision,
      versions,
      aliases,
      requiredClaims: ["latest"],
    });
  }
  const keys = Object.keys(config.components.bundle.versions);
  if (keys.length !== 1) {
    throw new Error(`${source}: the bundle namespace must have exactly one version, found ${keys.length}`);
  }
  const [key] = keys;
  bundleKey(key, source);
  const entry = config.components.bundle.versions[key];
  for (const component of ["engine", "buildx", "compose"] as const) {
    if (!Object.hasOwn(config.components[component].versions, entry[component])) {
      throw new Error(
        `${source}: bundle ${key} references ${component} ${entry[component]}, which is not in the config`,
      );
    }
  }
};

const config = configFile({ path: configPath, schema: featureConfigSchema, validate: validateConfig });

export const parseConfig = config.parse;
export const readConfig = config.read;

export const documentOf = (config: FeatureConfig): ConfigDocument => ({
  revision: config.revision,
  namespaces: components.map((component) => ({
    name: component,
    versions: config.components[component].versions,
    aliases: config.components[component].aliases,
  })),
});

interface ComponentEntry<Entry> {
  key: string;
  entry: Entry;
  aliases: string[];
}

interface Resolved {
  engine: ComponentEntry<EngineVersion>;
  buildx: ComponentEntry<ArtifactVersion>;
  compose: ComponentEntry<ArtifactVersion>;
}

const engineVersionOf = (pins: Record<(typeof dockerArchOptions)[number], EnginePin>): EngineVersion =>
  Object.fromEntries(dockerArchOptions.map((arch) => [ridFor(arch), pins[arch]])) as EngineVersion;

const resolvedComponents = async (): Promise<Resolved> => {
  const engine = await discoverEngine();
  const buildx = await trackedRelease("docker/buildx");
  const compose = await trackedRelease("docker/compose");
  return {
    engine: { key: engine.version, entry: engineVersionOf(engine.pins), aliases: versionAliasesOf(engine.number) },
    buildx: {
      key: buildx.version,
      entry: {
        "linux-x64": artifactOf(buildx, `buildx-v${buildx.version}.linux-amd64`),
        "linux-arm64": artifactOf(buildx, `buildx-v${buildx.version}.linux-arm64`),
      },
      aliases: versionAliasesOf(buildx.number),
    },
    compose: {
      key: compose.version,
      entry: {
        "linux-x64": artifactOf(compose, "docker-compose-linux-x86_64"),
        "linux-arm64": artifactOf(compose, "docker-compose-linux-aarch64"),
      },
      aliases: versionAliasesOf(compose.number),
    },
  };
};

const entryOf = <Entry>(
  entry: ComponentEntry<Entry>,
): {
  versions: Record<string, Entry>;
  aliases: Record<string, string[]>;
} => ({
  versions: { [entry.key]: entry.entry },
  aliases: { [entry.key]: entry.aliases },
});

const versionMapsDiffer = (existing: FeatureConfig, resolved: Resolved): boolean =>
  JSON.stringify({
    engine: existing.components.engine.versions,
    buildx: existing.components.buildx.versions,
    compose: existing.components.compose.versions,
  }) !==
  JSON.stringify({
    engine: { [resolved.engine.key]: resolved.engine.entry },
    buildx: { [resolved.buildx.key]: resolved.buildx.entry },
    compose: { [resolved.compose.key]: resolved.compose.entry },
  });

const nextBundle = (existing: FeatureConfig | undefined, resolved: Resolved): ComponentEntry<BundleVersion> => {
  const refs: BundleVersion = {
    engine: resolved.engine.key,
    buildx: resolved.buildx.key,
    compose: resolved.compose.key,
  };
  if (existing === undefined) {
    return { key: "1.0.0", entry: refs, aliases: ["latest"] };
  }
  const bundle = existing.components.bundle;
  const [key] = Object.keys(bundle.versions);
  if (key === undefined) {
    throw new Error(`${configPath}: the bundle namespace has no version`);
  }
  const unchanged =
    !versionMapsDiffer(existing, resolved) && JSON.stringify(bundle.versions[key]) === JSON.stringify(refs);
  if (unchanged) {
    return { key, entry: refs, aliases: ["latest"] };
  }
  const { major, minor } = bundleKey(key, configPath);
  return { key: `${major}.${minor + 1}.0`, entry: refs, aliases: ["latest"] };
};

const nextRevision = (existing: FeatureConfig | undefined, next: FeatureConfig): number => {
  if (existing === undefined) {
    return 1;
  }
  let changed = false;
  for (const component of components) {
    const before = existing.components[component].versions;
    const after = next.components[component].versions;
    for (const key of Object.keys(after)) {
      if (Object.hasOwn(before, key) && JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
        changed = true;
      }
    }
  }
  return changed ? existing.revision + 1 : existing.revision;
};

const readExisting = async (): Promise<FeatureConfig | undefined> => {
  try {
    return await readConfig();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
};

export const generateConfig = async (): Promise<void> => {
  const existing = await readExisting();
  const resolved = await resolvedComponents();
  const bundle = nextBundle(existing, resolved);
  const document: FeatureConfig = {
    revision: 0,
    components: {
      engine: entryOf(resolved.engine),
      buildx: entryOf(resolved.buildx),
      compose: entryOf(resolved.compose),
      bundle: entryOf(bundle),
    },
  };
  document.revision = nextRevision(existing, document);
  await config.write(document);
};
