import { hash } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

import winston from "winston";
import writeFileAtomic from "write-file-atomic";

import { parseConfig } from "./config.js";

interface FileContent {
  bytes: Buffer;
  hash: string;
}

const readFileContent = async (filePath: string): Promise<FileContent | undefined> => {
  const bytes = await readFile(filePath).catch(() => undefined);
  return bytes === undefined ? undefined : { bytes, hash: hash("sha256", bytes) };
};

const writeFileContent = async (filePath: string, content: FileContent) => {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFileAtomic(filePath, content.bytes);
};

export const createMappingSync = (sourcePath: string, targetPath: string) => {
  let syncedHash: string | undefined;

  return async (eventSource: "source" | "target") => {
    const eventPath = eventSource === "source" ? sourcePath : targetPath;
    const otherPath = eventSource === "source" ? targetPath : sourcePath;
    const eventContent = await readFileContent(eventPath);
    const eventHash = eventContent?.hash ?? "";
    if (eventHash === syncedHash) {
      return;
    }
    if (eventContent === undefined) {
      if (eventSource === "target") {
        // Target deletion leaves the source in place.
        syncedHash = undefined;
      } else {
        await rm(targetPath, { force: true });
        syncedHash = "";
      }
    } else {
      const otherContent = await readFileContent(otherPath);
      if (otherContent?.hash !== eventHash) {
        await writeFileContent(otherPath, eventContent);
      }
      syncedHash = eventHash;
    }
  };
};

export const sync = async (projectRoot: string) => {
  const mappings = await parseConfig(projectRoot);
  for (const { sourcePath, targetPath } of mappings) {
    winston.info(`[sync] ${sourcePath} -> ${targetPath}`);
    const source = await readFileContent(sourcePath);
    if (source === undefined) {
      continue;
    }
    const target = await readFileContent(targetPath);
    if (target?.hash !== source.hash) {
      await writeFileContent(targetPath, source);
    }
  }
};
