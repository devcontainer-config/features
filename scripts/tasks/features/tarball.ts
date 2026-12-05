import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";

import { $$ } from "@/scripts/shell.js";

import { download } from "./download.js";

export interface Extraction {
  // The single archive directory the members are stripped of.
  top: string;
  // The members to extract; omitted means the whole top directory.
  entries?: readonly string[];
}

export interface Archive {
  cache: string;
  extract?: Extraction;
}

export interface Tarball extends Archive {
  url: string;
  sha256: string;
}

// Extracts the archive into a temporary tree and replaces the cache in one rename.
export const unpackArchive = async (archivePath: string, archive: Archive): Promise<void> => {
  const tempPath = `${archive.cache}.tmp`;
  const extractedPath = path.join(tempPath, "extracted");
  await rm(tempPath, { recursive: true, force: true });
  await mkdir(extractedPath, { recursive: true });
  const extract = archive.extract;
  let members: readonly string[] = [];
  if (extract !== undefined) {
    members = extract.entries === undefined ? [extract.top] : extract.entries.map((entry) => `${extract.top}/${entry}`);
  }
  await $$`tar ${["-xzf", archivePath, "-C", extractedPath, "--strip-components=1", ...members]}`;
  await rm(archive.cache, { recursive: true, force: true });
  await rename(extractedPath, archive.cache);
  await rm(tempPath, { recursive: true, force: true });
  console.log(`Payload written to ${archive.cache}`);
};

export const stageTarball = async (tarball: Tarball): Promise<void> => {
  const tempPath = `${tarball.cache}.download`;
  await rm(tempPath, { recursive: true, force: true });
  await mkdir(tempPath, { recursive: true });
  try {
    const archivePath = path.join(tempPath, "archive.tar.gz");
    const actual = await download(tarball.url, archivePath);
    if (actual !== tarball.sha256) {
      throw new Error(`${tarball.url}: sha256 ${actual} does not match the configured ${tarball.sha256}`);
    }
    await unpackArchive(archivePath, tarball);
  } finally {
    await rm(tempPath, { recursive: true, force: true });
  }
};
