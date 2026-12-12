import path from "node:path";

import { z } from "zod";

import { projectRoot } from "@/scripts/project.js";
import { checkTagNamespace, configFile } from "@/scripts/tasks/features/config.js";

import type { Attestations } from "../attestations.js";
import { createAttestations, slsaProvenance } from "../attestations.js";
import type { TrackedRelease, Version } from "../githubReleases.js";
import { artifactOf, trackedRelease, versionAliases } from "../githubReleases.js";

export const configPath = path.resolve(projectRoot, "features/ripgrep/config.json");

export const targets = ["x86_64-unknown-linux-musl", "aarch64-unknown-linux-musl"] as const;
export type Target = (typeof targets)[number];

const repository = "BurntSushi/ripgrep";
const minimumVersion: Version = [15, 2, 0];

const artifactSchema = z.object({ url: z.string(), sha256: z.string() });

const versionEntrySchema = z.strictObject({
  "x86_64-unknown-linux-musl": artifactSchema,
  "aarch64-unknown-linux-musl": artifactSchema,
});

const aliasTableSchema = z.record(z.string(), z.array(z.string()));

export const featureConfigSchema = z.strictObject({
  revision: z.int().min(1),
  versions: z.record(z.string(), versionEntrySchema),
  aliases: aliasTableSchema,
});

export type VersionEntry = z.infer<typeof versionEntrySchema>;
export type FeatureConfig = z.infer<typeof featureConfigSchema>;

const validateConfig = (config: FeatureConfig, source: string): void => {
  checkTagNamespace({
    source,
    revision: config.revision,
    versions: config.versions,
    aliases: config.aliases,
    requiredClaims: ["latest"],
  });
};

const config = configFile({ path: configPath, schema: featureConfigSchema, validate: validateConfig });

export const parseConfig = config.parse;
export const readConfig = config.read;

const assetName = (release: TrackedRelease, target: Target): string => `ripgrep-${release.version}-${target}.tar.gz`;

const workflowIdentity = (release: TrackedRelease): string =>
  `https://github.com/${repository}/.github/workflows/release.yml@refs/tags/${release.tag}`;

const versionEntry = async (attestations: Attestations, release: TrackedRelease): Promise<VersionEntry> => {
  const requirements = [slsaProvenance(workflowIdentity(release))];
  const entries = await Promise.all(
    targets.map(async (target) => {
      const artifact = artifactOf(release, assetName(release, target));
      await attestations.verify({ repository, ...artifact }, requirements);
      return [target, artifact] as const;
    }),
  );
  return Object.fromEntries(entries) as VersionEntry;
};

export const generateConfig = async (): Promise<void> => {
  await using attestations = await createAttestations();
  const release = await trackedRelease(repository, minimumVersion);
  const document: FeatureConfig = {
    revision: await config.revision(),
    versions: { [release.version]: await versionEntry(attestations, release) },
    aliases: { [release.version]: versionAliases(release) },
  };
  await config.write(document);
};
