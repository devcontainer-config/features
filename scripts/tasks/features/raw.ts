import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chmod, mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";

import { download } from "./download.js";

export const sha256File = async (filePath: string): Promise<string> => {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) {
    hash.update(chunk as Buffer);
  }
  return hash.digest("hex");
};

export interface Asset {
  url: string;
  sha256: string;
  mode: number;
}

// Downloads one file, verifies its sha256 and replaces the cache file in one rename.
export const stageAsset = async (cache: string, asset: Asset): Promise<void> => {
  const tempPath = `${cache}.tmp`;
  await rm(tempPath, { recursive: true, force: true });
  await mkdir(tempPath, { recursive: true });
  try {
    const downloaded = path.join(tempPath, path.basename(cache));
    const actual = await download(asset.url, downloaded);
    if (actual !== asset.sha256) {
      throw new Error(`${asset.url}: sha256 ${actual} does not match the configured ${asset.sha256}`);
    }
    await chmod(downloaded, asset.mode);
    await mkdir(path.dirname(cache), { recursive: true });
    await rename(downloaded, cache);
  } finally {
    await rm(tempPath, { recursive: true, force: true });
  }
  console.log(`Payload written to ${cache}`);
};
