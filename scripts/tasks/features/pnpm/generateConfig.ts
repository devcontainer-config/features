import path from "node:path";

import { z } from "zod";

import { projectRoot } from "@/scripts/project.js";
import { checkTagNamespace, configFile } from "@/scripts/tasks/features/config.js";

import type { DockerArch } from "../architecture.js";
import { dockerArchOptions, ridFor } from "../architecture.js";
import type { Attestations } from "../attestations.js";
import { createAttestations, releaseAttestation, slsaProvenance } from "../attestations.js";
import type { TrackedRelease } from "../githubReleases.js";
import { artifactOf, compareVersions, highestRelease, stableReleases } from "../githubReleases.js";

const repository = "pnpm/pnpm";

export const configPath = path.resolve(projectRoot, "features/pnpm/config.json");

export interface SupportedMajor {
  major: number;
  // The last supported day, inclusive; a major without a published EOL has none.
  eol?: string;
}

// The support set read from pnpm's SECURITY.md; a refresh fails until a change here lands.
export const supportedMajors: readonly SupportedMajor[] = [{ major: 11, eol: "2027-04-30" }, { major: 12 }];

const assetArch: Record<DockerArch, string> = { amd64: "x64", arm64: "arm64" };

const artifactSchema = z.strictObject({ url: z.string(), sha256: z.string() });

const versionEntrySchema = z.strictObject({
  "linux-x64": artifactSchema,
  "linux-arm64": artifactSchema,
});

const aliasTableSchema = z.record(z.string(), z.array(z.string()));

export const featureConfigSchema = z.strictObject({
  revision: z.int().min(1),
  versions: z.record(z.string(), versionEntrySchema),
  aliases: aliasTableSchema,
});

export type Artifact = z.infer<typeof artifactSchema>;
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

export const utcToday = (): string => new Date().toISOString().slice(0, 10);

// Fails before any pin resolves when the hardcoded support set needs maintenance.
export const checkSupport = (releases: readonly TrackedRelease[], today: string): void => {
  const maximum = Math.max(...supportedMajors.map(({ major }) => major));
  const newest = new Map<number, TrackedRelease>();
  for (const release of releases) {
    const major = release.number[0];
    if (major <= maximum) {
      continue;
    }
    const current = newest.get(major);
    if (current === undefined || compareVersions(release.number, current.number) > 0) {
      newest.set(major, release);
    }
  }
  const hardcoded = supportedMajors.map(({ major }) => major).join(", ");
  const problems = [...newest.entries()]
    .sort(([left], [right]) => left - right)
    .map(
      ([major, release]) =>
        `pnpm ${release.version} is a major newer than the hardcoded support set (${hardcoded}); add ${major} to features/pnpm/generateConfig.ts`,
    );
  for (const { major, eol } of supportedMajors) {
    if (eol !== undefined && eol < today) {
      problems.push(`pnpm ${major} reached its expected EOL ${eol}; remove it from features/pnpm/generateConfig.ts`);
    }
  }
  if (problems.length > 0) {
    throw new Error(problems.join("\n"));
  }
};

const trackedOfMajor = (releases: readonly TrackedRelease[], major: number): TrackedRelease => {
  const candidates = releases.filter((release) => release.number[0] === major);
  if (candidates.length === 0) {
    throw new Error(`No stable release of ${repository} with major ${major}`);
  }
  return highestRelease(candidates, `${repository} major ${major}`);
};

const assetName = (arch: DockerArch): string => `pnpm-linux-${assetArch[arch]}.tar.gz`;

const resolveArtifacts = async (attestations: Attestations, release: TrackedRelease): Promise<VersionEntry> => {
  const { tag } = release;
  const claims = { repository, tag, purl: `pkg:github/${repository}@${tag}` };
  const identity = `https://github.com/${repository}/.github/workflows/release.yml@refs/tags/${tag}`;
  const requirements = [releaseAttestation(claims), slsaProvenance(identity)];
  const entries = await Promise.all(
    dockerArchOptions.map(async (arch) => {
      const artifact = artifactOf(release, assetName(arch));
      await attestations.verify({ repository, ...artifact }, requirements);
      return [ridFor(arch), artifact] as const;
    }),
  );
  return Object.fromEntries(entries) as VersionEntry;
};

export const generateConfig = async (): Promise<void> => {
  const today = utcToday();
  const releases = await stableReleases(repository);
  checkSupport(releases, today);
  const pins = supportedMajors.map(({ major }) => trackedOfMajor(releases, major));
  await using attestations = await createAttestations();
  const versions: Record<string, VersionEntry> = {};
  const aliases: Record<string, string[]> = {};
  for (const release of pins) {
    versions[release.version] = await resolveArtifacts(attestations, release);
    aliases[release.version] = [`${release.number[0]}.${release.number[1]}`, `${release.number[0]}`];
  }
  const latest = highestRelease(pins, repository);
  aliases[latest.version].push("latest");
  const document: FeatureConfig = {
    revision: await config.revision(),
    versions,
    aliases,
  };
  await config.write(document);
};
