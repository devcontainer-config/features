import { readFile } from "node:fs/promises";
import path from "node:path";

import { $ } from "execa";
import type { Bundle } from "sigstore";
import { z } from "zod";

import { workspaces } from "@/scripts/project.js";

import type { DockerArch } from "../architecture.js";
import { dockerArchOptions } from "../architecture.js";
import type { Version } from "../githubReleases.js";
import { compareVersions } from "../githubReleases.js";
import { imageRef, listTags, platformManifests, withImageFiles } from "../oci.js";
import { sha256File } from "../raw.js";
import type { BundlePolicy, BundleVerifiers, Signer } from "../sigstore.js";
import { bundleSchema, createBundleVerifiers, fulcioExtension, messageOf, statementOf } from "../sigstore.js";

export const repository = "dockereng/packaging";

const tagVersion = /^docker-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/u;

const identityPattern = "https://github\\.com/docker/github-builder/\\.github/workflows/bake\\.yml@[0-9a-f]{40}";

// The repository and ref whose release workflow builds the engine payload.
const caller = {
  repository: "https://github.com/docker/packaging",
  ref: "refs/heads/main",
} as const;

const buildConfigURI = `${caller.repository}/.github/workflows/release-docker.yml@${caller.ref}`;
const configSourceURI = `${caller.repository}.git#${caller.ref}:pkg/docker`;

// Fulcio certificate extension OIDs for the GitHub Actions identity.
const oid = {
  sourceRepositoryURI: "1.3.6.1.4.1.57264.1.12",
  sourceRepositoryDigest: "1.3.6.1.4.1.57264.1.13",
  sourceRepositoryRef: "1.3.6.1.4.1.57264.1.14",
  buildConfigURI: "1.3.6.1.4.1.57264.1.18",
  buildConfigDigest: "1.3.6.1.4.1.57264.1.19",
  runInvocationURI: "1.3.6.1.4.1.57264.1.21",
} as const;

const policy: BundlePolicy = {
  mirrorURL: "https://tuf-repo-cdn.sigstore.dev",
  identityPattern,
  issuer: "https://token.actions.githubusercontent.com",
  extensions: {
    [oid.sourceRepositoryURI]: caller.repository,
    [oid.sourceRepositoryRef]: caller.ref,
    [oid.buildConfigURI]: buildConfigURI,
  },
};

const statementSchema = z.looseObject({
  predicateType: z.literal("https://slsa.dev/provenance/v1"),
  subject: z.array(
    z.looseObject({ name: z.string().optional(), digest: z.looseObject({ sha256: z.string().optional() }) }),
  ),
  predicate: z.looseObject({
    buildDefinition: z.looseObject({
      externalParameters: z.looseObject({
        configSource: z.looseObject({
          uri: z.string(),
          digest: z.looseObject({ sha1: z.string() }),
          path: z.string(),
        }),
        request: z.looseObject({ args: z.record(z.string(), z.string()) }),
      }),
    }),
    runDetails: z.looseObject({ builder: z.looseObject({ id: z.string() }) }),
  }),
});

type Statement = z.infer<typeof statementSchema>;

export interface EnginePin {
  manifest: string;
  sha256: string;
}

export interface EngineDiscovery {
  version: string;
  number: Version;
  pins: Record<DockerArch, EnginePin>;
}

export const tagOf = (version: string): string => `docker-v${version}`;

export const tarballOf = (version: string, arch: DockerArch): string => `static/linux/${arch}/docker-${version}.tgz`;

const bundleOf = (version: string, arch: DockerArch): string => `static/linux/${arch}/docker-${version}.sigstore.json`;

const $$git = $({ stdio: ["ignore", "pipe", "pipe"], verbose: "full", cwd: workspaces });

// The commit the packaging tag resolves to, read from the Moby repository the archive was built from.
const tagCommit = async (version: string): Promise<string> => {
  const ref = `refs/tags/docker-v${version}^{}`;
  const { stdout } = await $$git`git ls-remote ${["https://github.com/moby/moby", ref]}`;
  const line = stdout.split("\n").find((candidate) => candidate.endsWith(`\t${ref}`));
  if (line === undefined) {
    throw new Error(`git ls-remote https://github.com/moby/moby ${ref}: no such tag`);
  }
  const [commit] = line.split("\t");
  if (!/^[0-9a-f]{40}$/u.test(commit)) {
    throw new Error(`git ls-remote https://github.com/moby/moby ${ref}: unexpected output ${JSON.stringify(line)}`);
  }
  return commit;
};

const metadataOf = (text: string): Map<string, string> => {
  const values = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line === "") {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator < 1) {
      throw new Error(`metadata.env: malformed line ${JSON.stringify(line)}`);
    }
    values.set(line.slice(0, separator), line.slice(separator + 1));
  }
  return values;
};

const extensionOf = (signer: Signer, oid: string, source: string): string => {
  const value = fulcioExtension(signer, oid);
  if (value === undefined) {
    throw new Error(`${source}: the certificate has no extension ${oid}`);
  }
  return value;
};

const argumentOf = (args: Record<string, string>, key: string, source: string): string => {
  const value = args[key];
  if (value === undefined) {
    throw new Error(`${source}: the statement has no ${key}`);
  }
  return value;
};

interface CallerIdentity {
  sourceDigest: string;
  buildConfigDigest: string;
  runInvocationURI: string;
}

const callerIdentity = (signer: Signer, source: string): CallerIdentity => ({
  sourceDigest: extensionOf(signer, oid.sourceRepositoryDigest, source),
  buildConfigDigest: extensionOf(signer, oid.buildConfigDigest, source),
  runInvocationURI: extensionOf(signer, oid.runInvocationURI, source),
});

// The verified certificate authorizes the caller; the statement's config source and run details must agree with it.
const assertCaller = (statement: Statement, identity: CallerIdentity, source: string): void => {
  const { configSource } = statement.predicate.buildDefinition.externalParameters;
  if (configSource.digest.sha1 !== identity.sourceDigest) {
    throw new Error(
      `${source}: the configSource digest ${configSource.digest.sha1} does not match the source certificate digest ${identity.sourceDigest}`,
    );
  }
  if (configSource.digest.sha1 !== identity.buildConfigDigest) {
    throw new Error(
      `${source}: the configSource digest ${configSource.digest.sha1} does not match the build config certificate digest ${identity.buildConfigDigest}`,
    );
  }
  if (configSource.uri !== configSourceURI) {
    throw new Error(`${source}: the configSource uri ${configSource.uri} does not match ${configSourceURI}`);
  }
  if (configSource.path !== "Dockerfile") {
    throw new Error(`${source}: the configSource path ${configSource.path} does not match Dockerfile`);
  }
  const builderId = statement.predicate.runDetails.builder.id;
  if (builderId !== identity.runInvocationURI) {
    throw new Error(
      `${source}: the runDetails builder id ${builderId} does not match the certificate run invocation ${identity.runInvocationURI}`,
    );
  }
};

const assertScripts = (args: Record<string, string>, buildConfigDigest: string, source: string): void => {
  const value = argumentOf(args, "input:git_state_scripts", source);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${source}: the input:git_state_scripts ${value} is not a URL`);
  }
  const ref = url.searchParams.get("ref");
  if (ref !== caller.ref) {
    throw new Error(`${source}: the input:git_state_scripts ref ${ref ?? "none"} does not match ${caller.ref}`);
  }
  const checksum = url.searchParams.get("checksum");
  if (checksum !== buildConfigDigest) {
    throw new Error(
      `${source}: the input:git_state_scripts checksum ${checksum ?? "none"} does not match ${buildConfigDigest}`,
    );
  }
};

const assertArgs = (args: Record<string, string>, version: string, commit: string, source: string): void => {
  const expected: Record<string, string> = {
    "build-arg:PKG_REF": commit,
    "build-arg:PKG_REPO": "https://github.com/docker/docker.git",
    "build-arg:DOCKER_VERSION": version,
    "build-arg:PKG_NAME": "docker",
    "build-arg:TEST_ONLY": "0",
    "build-arg:CLI_REPO": "https://github.com/docker/cli.git",
  };
  for (const [key, expectedValue] of Object.entries(expected)) {
    const actual = argumentOf(args, key, source);
    if (actual !== expectedValue) {
      throw new Error(`${source}: ${key} ${actual} does not match ${expectedValue}`);
    }
  }
  const cliRef = argumentOf(args, "build-arg:CLI_REF", source);
  if (!/^[0-9a-f]{40}$/u.test(cliRef)) {
    throw new Error(`${source}: build-arg:CLI_REF ${cliRef} is not a 40-character commit`);
  }
};

const assertSubject = (
  statement: Statement,
  version: string,
  arch: DockerArch,
  actual: string,
  source: string,
): void => {
  const member = tarballOf(version, arch);
  const matched = statement.subject.find((entry) => entry.name === member);
  if (matched === undefined) {
    throw new Error(`${source}: no subject names ${member}`);
  }
  if (matched.digest.sha256 !== actual) {
    throw new Error(`${source}: the subject sha256 ${matched.digest.sha256 ?? "none"} does not match ${actual}`);
  }
};

const pinOf = async (
  directory: string,
  version: string,
  arch: DockerArch,
  commit: string,
  verifiers: BundleVerifiers,
): Promise<string> => {
  const tarball = path.join(directory, tarballOf(version, arch));
  const actual = await sha256File(tarball);

  const bundleName = bundleOf(version, arch);
  const bundle = bundleSchema.parse(JSON.parse(await readFile(path.join(directory, bundleName), "utf-8"))) as Bundle;
  let signer: Signer;
  try {
    signer = await verifiers.verify(bundle, policy);
  } catch (error) {
    throw new Error(`${bundleName}: ${messageOf(error)}`, { cause: error });
  }

  const statement = statementSchema.safeParse(statementOf(bundle, bundleName));
  if (!statement.success) {
    throw new Error(`${bundleName}: ${z.prettifyError(statement.error)}`);
  }

  const identity = callerIdentity(signer, bundleName);
  assertCaller(statement.data, identity, bundleName);
  const { args } = statement.data.predicate.buildDefinition.externalParameters.request;
  assertScripts(args, identity.buildConfigDigest, bundleName);
  assertArgs(args, version, commit, bundleName);
  assertSubject(statement.data, version, arch, actual, bundleName);

  const metadata = metadataOf(await readFile(path.join(directory, "metadata.env"), "utf-8"));
  if (metadata.get("REF") !== commit) {
    throw new Error(`metadata.env: REF ${metadata.get("REF") ?? "none"} does not match ${commit}`);
  }
  return actual;
};

// The newest stable packaging release with a verified per-platform bundle.
export const discoverEngine = async (): Promise<EngineDiscovery> => {
  const versions = (await listTags(repository)).flatMap((tag) => {
    const match = tagVersion.exec(tag);
    if (match?.[1] === undefined) {
      return [];
    }
    const number = match[1].split(".").map(Number) as unknown as Version;
    return [{ version: match[1], number }];
  });
  if (versions.length === 0) {
    throw new Error(`${repository}: no docker-v<major>.<minor>.<patch> tag`);
  }
  const latest = versions.reduce((best, candidate) =>
    compareVersions(candidate.number, best.number) > 0 ? candidate : best,
  );
  const tag = tagOf(latest.version);
  const manifests = await platformManifests(repository, tag);
  const commit = await tagCommit(latest.version);

  await using verifiers = await createBundleVerifiers();
  const pins = {} as Record<DockerArch, EnginePin>;
  for (const arch of dockerArchOptions) {
    const manifest = manifests[arch];
    const sha256 = await withImageFiles(
      imageRef(repository, tag, manifest),
      arch,
      [tarballOf(latest.version, arch), bundleOf(latest.version, arch), "metadata.env"],
      async (directory) => pinOf(directory, latest.version, arch, commit, verifiers),
    );
    pins[arch] = { manifest, sha256 };
  }
  return { version: latest.version, number: latest.number, pins };
};
