import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { $ } from "execa";
import { z } from "zod";

import { workspaces } from "@/scripts/project.js";

import type { DockerArch } from "./architecture.js";
import { dockerArchOptions } from "./architecture.js";

const dockerHub = "registry-1.docker.io";
const tokenURL = "https://auth.docker.io/token";

const manifestMediaTypes = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

const registryHost = /^[A-Za-z0-9.-]+(?::[0-9]+)?$/u;

// The optional registry host that replaces Docker Hub for local generation and fetch runs.
export const registryMirror = (): string | undefined => {
  const value = process.env.REGISTRY_MIRROR;
  if (value === undefined || value === "") {
    return undefined;
  }
  if (!registryHost.test(value)) {
    throw new Error(`REGISTRY_MIRROR ${value}: expected a registry host with an optional port`);
  }
  return value;
};

const tokenSchema = z.object({ token: z.string() });

const tokens = new Map<string, Promise<string>>();

const fetchToken = async (repository: string): Promise<string> => {
  const url = `${tokenURL}?service=registry.docker.io&scope=repository:${repository}:pull`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`GET ${url} → HTTP ${response.status}`);
  }
  const parsed = tokenSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(`GET ${url}: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data.token;
};

// An anonymous pull token for the Docker Hub registry API.
const bearer = (repository: string): Promise<string> => {
  let token = tokens.get(repository);
  if (token === undefined) {
    token = fetchToken(repository);
    tokens.set(repository, token);
  }
  return token;
};

const get = async (url: string, token: string): Promise<Response> => {
  const response = await fetch(url, { headers: { accept: manifestMediaTypes, authorization: `Bearer ${token}` } });
  if (!response.ok) {
    throw new Error(`GET ${url} → HTTP ${response.status}`);
  }
  return response;
};

const tagsSchema = z.looseObject({ tags: z.array(z.string()) });

const nextLink = (header: string): string | undefined => {
  for (const part of header.split(",")) {
    const match = /^<([^>]+)>;\s*rel="?next"?$/u.exec(part.trim());
    if (match?.[1] !== undefined) {
      return match[1];
    }
  }
  return undefined;
};

// Every tag of a repository, following the registry's next links.
export const listTags = async (repository: string): Promise<string[]> => {
  const token = await bearer(repository);
  const tags: string[] = [];
  // Discovery always reads Docker Hub: a pull-through mirror lists only the tags it has already cached.
  let url: string | undefined = `https://${dockerHub}/v2/${repository}/tags/list?n=1000`;
  while (url !== undefined) {
    const response = await get(url, token);
    const parsed = tagsSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error(`GET ${url}: ${z.prettifyError(parsed.error)}`);
    }
    tags.push(...parsed.data.tags);
    const link = response.headers.get("link");
    const next = link === null ? undefined : nextLink(link);
    url = next === undefined ? undefined : new URL(next, url).toString();
  }
  return tags;
};

const platformSchema = z.looseObject({
  digest: z.string(),
  platform: z.looseObject({ os: z.string(), architecture: z.string() }).optional(),
});

const indexSchema = z.looseObject({ manifests: z.array(platformSchema).optional() });

// The manifest digest of each supported platform of an image index.
export const platformManifests = async (repository: string, reference: string): Promise<Record<DockerArch, string>> => {
  const url = `https://${dockerHub}/v2/${repository}/manifests/${reference}`;
  const response = await get(url, await bearer(repository));
  const parsed = indexSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(`GET ${url}: ${z.prettifyError(parsed.error)}`);
  }
  const manifests = parsed.data.manifests;
  if (manifests === undefined) {
    throw new Error(`GET ${url}: expected an image index, found a single manifest`);
  }
  const pins = {} as Record<DockerArch, string>;
  for (const arch of dockerArchOptions) {
    const matches = manifests.filter(
      (manifest) => manifest.platform?.os === "linux" && manifest.platform.architecture === arch,
    );
    if (matches.length !== 1) {
      throw new Error(`GET ${url}: expected one linux/${arch} manifest, found ${matches.length}`);
    }
    pins[arch] = matches[0].digest;
  }
  return pins;
};

export const imageRef = (repository: string, tag: string, digest: string): string => {
  const mirror = registryMirror();
  return `${mirror === undefined ? "" : `${mirror}/`}${repository}:${tag}@${digest}`;
};

const $$pull = $({ stdin: "ignore", verbose: "full", cwd: workspaces });
const $$capture = $({ stdio: ["ignore", "pipe", "pipe"], verbose: "full", cwd: workspaces });

// Pulls one platform of an image, exports its filesystem and extracts the named files for `action`.
export const withImageFiles = async <T>(
  ref: string,
  arch: DockerArch,
  files: readonly string[],
  action: (directory: string) => Promise<T>,
): Promise<T> => {
  const platform = `linux/${arch}`;
  await $$pull`docker pull ${["--platform", platform, ref]}`;
  const { stdout } = await $$capture`docker create ${["--platform", platform, ref, "/bin/true"]}`;
  const container = stdout.trim();
  const directory = await mkdtemp(path.join(tmpdir(), "devcontainer-image-"));
  try {
    const archive = path.join(directory, "image.tar");
    await $$pull`docker export ${["--output", archive, container]}`;
    await $$pull`tar ${["-xf", archive, "-C", directory, ...files]}`;
    return await action(directory);
  } finally {
    await $$pull`docker rm ${["--force", container]}`;
    await rm(directory, { recursive: true, force: true });
  }
};
