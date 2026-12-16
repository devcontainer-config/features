import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";

import { $$ } from "@/scripts/shell.js";

import { download } from "./download.js";

// Whether the archive's single top directory is removed, and which members are taken.
export type Extraction =
  // Strip the top directory and keep every member.
  | { strip: "top" }
  // Strip the top directory and keep `top` or the listed members under it.
  | { strip: "top"; top: string; entries?: readonly string[] }
  // Keep every member at its archive path.
  | { strip: "none" };

export interface Archive {
  cache: string;
  extract: Extraction;
}

export interface Tarball extends Archive {
  url: string;
  sha256: string;
}

// The tar arguments that select the archive members the extraction describes.
const extractionArguments = (extract: Extraction): string[] => {
  switch (extract.strip) {
    case "none":
      return [];
    case "top": {
      if (!("top" in extract)) {
        return ["--strip-components=1"];
      }
      const members =
        extract.entries === undefined ? [extract.top] : extract.entries.map((entry) => `${extract.top}/${entry}`);
      return ["--strip-components=1", ...members];
    }
  }
};

// Extracts the archive into a temporary tree and replaces the cache in one rename.
export const unpackArchive = async (archivePath: string, archive: Archive): Promise<void> => {
  const tempPath = `${archive.cache}.tmp`;
  const extractedPath = path.join(tempPath, "extracted");
  await rm(tempPath, { recursive: true, force: true });
  await mkdir(extractedPath, { recursive: true });
  await $$`tar ${["-xzf", archivePath, "-C", extractedPath, ...extractionArguments(archive.extract)]}`;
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
