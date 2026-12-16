import path from "node:path";

import type { DockerArch } from "../architecture.js";
import { isDirectory, isFile, ridFor } from "../architecture.js";
import { imageRef, withImageFiles } from "../oci.js";
import { payloadPath } from "../paths.js";
import { sha256File, stageAsset } from "../raw.js";
import { unpackArchive } from "../tarball.js";
import { repository, tagOf, tarballOf } from "./engine.js";
import type { ArtifactVersion, BundleVersion, Component, EngineVersion, FeatureConfig } from "./generateConfig.js";
import { configPath, readConfig } from "./generateConfig.js";

export interface EngineSection {
  component: "engine";
  key: string;
  entry: EngineVersion;
}

export interface ArtifactSection {
  component: "buildx" | "compose";
  key: string;
  entry: ArtifactVersion;
}

export interface BundleSection {
  component: "bundle";
  key: string;
  entry: BundleVersion;
}

export type Section = EngineSection | ArtifactSection | BundleSection;

const entryOf = <Entry>(config: FeatureConfig, component: Component, key: string): Entry => {
  const versions = config.components[component].versions as Record<string, Entry>;
  const entry = versions[key];
  if (entry === undefined) {
    throw new Error(`Version ${key} is not in ${configPath} component ${component}`);
  }
  return entry;
};

export const sectionOf = (config: FeatureConfig, component: Component, key: string): Section => {
  switch (component) {
    case "engine":
      return { component, key, entry: entryOf<EngineVersion>(config, component, key) };
    case "buildx":
    case "compose":
      return { component, key, entry: entryOf<ArtifactVersion>(config, component, key) };
    case "bundle":
      return { component, key, entry: entryOf<BundleVersion>(config, component, key) };
  }
};

export const loadSection = async (component: Component, key: string): Promise<Section> =>
  sectionOf(await readConfig(), component, key);

const assetName = (component: "buildx" | "compose"): string =>
  component === "buildx" ? "docker-buildx" : "docker-compose";

const cachePathOf = (section: EngineSection | ArtifactSection, arch: DockerArch): string => {
  const directory = payloadPath("docker-in-docker", section.component, section.key, arch);
  return section.component === "engine" ? directory : path.join(directory, assetName(section.component));
};

const componentPresent = (section: EngineSection | ArtifactSection, arch: DockerArch): Promise<boolean> => {
  const cache = cachePathOf(section, arch);
  return section.component === "engine" ? isDirectory(cache) : isFile(cache);
};

export const payloadPresent = async (section: Section, arch: DockerArch): Promise<boolean> => {
  switch (section.component) {
    case "engine":
    case "buildx":
    case "compose":
      return componentPresent(section, arch);
    case "bundle": {
      const config = await readConfig();
      for (const component of ["engine", "buildx", "compose"] as const) {
        if (
          !(await componentPresent(
            sectionOf(config, component, section.entry[component]) as EngineSection | ArtifactSection,
            arch,
          ))
        ) {
          return false;
        }
      }
      return true;
    }
  }
};

const ensureEngine = async (section: EngineSection, arch: DockerArch, force: boolean): Promise<void> => {
  if (!force && (await componentPresent(section, arch))) {
    console.log(`Payload already present at ${cachePathOf(section, arch)}; skipping fetch`);
    return;
  }
  const pin = section.entry[ridFor(arch)];
  const member = tarballOf(section.key, arch);
  const ref = imageRef(repository, tagOf(section.key), pin.manifest);
  await withImageFiles(ref, arch, [member], async (directory) => {
    const tarball = path.join(directory, member);
    const actual = await sha256File(tarball);
    if (actual !== pin.sha256) {
      throw new Error(`${ref}: the tarball sha256 ${actual} does not match the configured ${pin.sha256}`);
    }
    await unpackArchive(tarball, {
      cache: cachePathOf(section, arch),
      extract: { strip: "top", top: "docker" },
    });
  });
};

const ensureArtifact = async (section: ArtifactSection, arch: DockerArch, force: boolean): Promise<void> => {
  const cache = cachePathOf(section, arch);
  if (!force && (await isFile(cache))) {
    console.log(`Payload already present at ${cache}; skipping fetch`);
    return;
  }
  const artifact = section.entry[ridFor(arch)];
  await stageAsset(cache, { url: artifact.url, sha256: artifact.sha256, mode: 0o755 });
};

export const ensurePayload = async (section: Section, arch: DockerArch, force: boolean): Promise<void> => {
  switch (section.component) {
    case "engine":
      await ensureEngine(section, arch, force);
      return;
    case "buildx":
    case "compose":
      await ensureArtifact(section, arch, force);
      return;
    case "bundle": {
      const config = await readConfig();
      for (const component of ["engine", "buildx", "compose"] as const) {
        await ensurePayload(sectionOf(config, component, section.entry[component]), arch, force);
      }
      return;
    }
  }
};
