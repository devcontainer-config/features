import path from "node:path";

import { z } from "zod";

import { projectRoot } from "@/scripts/project.js";
import { checkTagNamespace, configFile } from "@/scripts/tasks/features/config.js";

import { rids } from "../architecture.js";
import type { Version } from "../githubReleases.js";
import { compareVersions } from "../githubReleases.js";

const scheduleUrl = "https://raw.githubusercontent.com/nodejs/Release/main/schedule.json";
const indexUrl = "https://nodejs.org/download/release/index.json";
const releaseUrl = "https://nodejs.org/download/release";
const versionPattern = /^v(\d+)\.(\d+)\.(\d+)$/u;
const sha256Schema = z.hex().length(64);

export const configPath = path.resolve(projectRoot, "features/node/config.json");

const scheduleEntrySchema = z.object({
  start: z.iso.date(),
  end: z.iso.date(),
  lts: z.iso.date().optional(),
});

const scheduleSchema = z.record(z.string(), scheduleEntrySchema);

const indexEntrySchema = z.object({
  version: z.string(),
  files: z.array(z.string()),
});

const indexSchema = z.array(indexEntrySchema);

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

type ScheduleEntry = z.infer<typeof scheduleEntrySchema>;
type IndexEntry = z.infer<typeof indexEntrySchema>;
export type Artifact = z.infer<typeof artifactSchema>;
export type VersionEntry = z.infer<typeof versionEntrySchema>;
export type FeatureConfig = z.infer<typeof featureConfigSchema>;

const validateConfig = (config: FeatureConfig, source: string): void => {
  checkTagNamespace({
    source,
    revision: config.revision,
    versions: config.versions,
    aliases: config.aliases,
    requiredClaims: ["latest", "lts"],
  });
};

const config = configFile({ path: configPath, schema: featureConfigSchema, validate: validateConfig });

export const parseConfig = config.parse;
export const readConfig = config.read;

const fetchText = async (url: string): Promise<string> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} → HTTP ${response.status}`);
  }
  return response.text();
};

const fetchJson = async <S extends z.ZodType>(url: string, schema: S): Promise<z.infer<S>> => {
  const result = schema.safeParse(JSON.parse(await fetchText(url)));
  if (!result.success) {
    throw new Error(`GET ${url}: ${z.prettifyError(result.error)}`);
  }
  return result.data;
};

export const utcToday = (): string => new Date().toISOString().slice(0, 10);

interface SupportedLine {
  major: number;
  schedule: ScheduleEntry;
}

// The integer release lines whose support window contains `today`; `end` is the last supported day.
export const supportedLines = (schedule: z.infer<typeof scheduleSchema>, today: string): SupportedLine[] =>
  Object.entries(schedule)
    .flatMap(([key, entry]): SupportedLine[] => {
      const major = Number(key.slice(1));
      if (!key.startsWith("v") || !Number.isInteger(major) || major < 0 || entry.start > today || today > entry.end) {
        return [];
      }
      return [{ major, schedule: entry }];
    })
    .sort((left, right) => left.major - right.major);

interface Patch {
  version: string;
  number: Version;
}

// The highest stable patch of `major` in the index, which must publish both glibc Linux builds.
const latestPatch = (index: readonly IndexEntry[], major: number, source: string): Patch => {
  const patches = index.flatMap((entry): (Patch & { files: readonly string[] })[] => {
    const match = versionPattern.exec(entry.version);
    if (match === null) {
      return [];
    }
    const number: Version = [Number(match[1]), Number(match[2]), Number(match[3])];
    return number[0] === major ? [{ version: entry.version.slice(1), number, files: entry.files }] : [];
  });
  const [first, ...rest] = patches;
  if (first === undefined) {
    throw new Error(`${source} carries no stable Node.js ${major} release`);
  }
  const highest = rest.reduce(
    (best, candidate) => (compareVersions(candidate.number, best.number) > 0 ? candidate : best),
    first,
  );
  for (const rid of rids) {
    if (!highest.files.includes(rid)) {
      throw new Error(`${source}: Node.js ${highest.version} has no ${rid} build`);
    }
  }
  return { version: highest.version, number: highest.number };
};

const parseShasums = (text: string, source: string): Map<string, string> => {
  const hashes = new Map<string, string>();
  for (const [index, line] of text.split("\n").entries()) {
    if (line === "") {
      continue;
    }
    const fields = line.split("  ");
    const [sha256, name] = fields;
    if (fields.length !== 2 || name === "" || !sha256Schema.safeParse(sha256).success) {
      throw new Error(`${source}: line ${index + 1} is not "<sha256>  <file>": ${line}`);
    }
    if (hashes.has(name)) {
      throw new Error(`${source}: ${name} is listed twice`);
    }
    hashes.set(name, sha256);
  }
  return hashes;
};

const resolvePins = async (patch: Patch): Promise<VersionEntry> => {
  const source = `${releaseUrl}/v${patch.version}/SHASUMS256.txt`;
  const hashes = parseShasums(await fetchText(source), source);
  return Object.fromEntries(
    rids.map((rid) => {
      const name = `node-v${patch.version}-${rid}.tar.gz`;
      const sha256 = hashes.get(name);
      if (sha256 === undefined) {
        throw new Error(`${source} has no entry for ${name}`);
      }
      return [rid, { url: `${releaseUrl}/v${patch.version}/${name}`, sha256 }];
    }),
  ) as VersionEntry;
};

interface LinePin extends Patch {
  major: number;
  schedule: ScheduleEntry;
  entry: VersionEntry;
}

const aliasesOf = (lines: readonly LinePin[], today: string): Record<string, string[]> => {
  const aliases = Object.fromEntries(
    lines.map((line) => [line.version, [`${line.number[0]}.${line.number[1]}`, `${line.number[0]}`]]),
  );
  const lts = lines
    .filter((line) => line.schedule.lts !== undefined && line.schedule.lts <= today)
    .reduce<LinePin | undefined>(
      (best, line) => (best === undefined || line.major > best.major ? line : best),
      undefined,
    );
  if (lts === undefined) {
    throw new Error(
      `No supported Node.js line has reached LTS on ${today}: ${lines.map((line) => line.version).join(", ")}`,
    );
  }
  const latest = lines.reduce((best, line) => (compareVersions(line.number, best.number) > 0 ? line : best));
  aliases[lts.version].push("lts");
  aliases[latest.version].push("latest");
  return aliases;
};

export const generateConfig = async (): Promise<void> => {
  const today = utcToday();
  const schedule = await fetchJson(scheduleUrl, scheduleSchema);
  const index = await fetchJson(indexUrl, indexSchema);
  const lines = supportedLines(schedule, today);
  if (lines.length === 0) {
    throw new Error(`No Node.js release line is supported on ${today}`);
  }
  const pins = await Promise.all(
    lines.map(async (line): Promise<LinePin> => {
      const patch = latestPatch(index, line.major, indexUrl);
      return { ...patch, major: line.major, schedule: line.schedule, entry: await resolvePins(patch) };
    }),
  );
  const document: FeatureConfig = {
    revision: await config.revision(),
    versions: Object.fromEntries(pins.map((pin) => [pin.version, pin.entry])),
    aliases: aliasesOf(pins, today),
  };
  await config.write(document);
};
