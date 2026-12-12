// spell-checker:ignore tlog
import type { Bundle } from "sigstore";
import { z } from "zod";

import { githubApiHeaders } from "./github.js";
import type { BundlePolicy } from "./sigstore.js";
import { bundleSchema, createBundleVerifiers, escapeRegExp, messageOf, statementOf } from "./sigstore.js";
import { uncompress } from "./snappy.js";

const releasePredicateType = "https://in-toto.io/attestation/release/v0.2";
const slsaPredicateType = "https://slsa.dev/provenance/v1";
const releaseIdentity = "https://dotcom.releases.github.com";
const githubActionsIssuer = "https://token.actions.githubusercontent.com";
const releaseMirrorURL = "https://tuf-repo.github.com";
const slsaMirrorURL = "https://tuf-repo-cdn.sigstore.dev";

const attestationEntrySchema = z.looseObject({ bundle_url: z.string() });

const attestationsSchema = z.object({ attestations: z.array(attestationEntrySchema) });

const statementTypeSchema = z.looseObject({ predicateType: z.string() });

const releaseStatementSchema = z.looseObject({
  predicateType: z.literal(releasePredicateType),
  subject: z.array(
    z.looseObject({ name: z.string().optional(), digest: z.looseObject({ sha256: z.string().optional() }) }),
  ),
  predicate: z.looseObject({ repository: z.string(), tag: z.string(), purl: z.string() }),
});

const slsaStatementSchema = z.looseObject({
  predicateType: z.literal(slsaPredicateType),
  subject: z.array(z.looseObject({ digest: z.looseObject({ sha256: z.string().optional() }) })),
});

type AttestationEntry = z.infer<typeof attestationEntrySchema>;
type ReleaseStatement = z.infer<typeof releaseStatementSchema>;

const releasePolicy: BundlePolicy = {
  mirrorURL: releaseMirrorURL,
  identityPattern: escapeRegExp(releaseIdentity),
  tlogThreshold: 0,
  ctLogThreshold: 0,
};

const slsaPolicy = (identity: string): BundlePolicy => ({
  mirrorURL: slsaMirrorURL,
  identityPattern: escapeRegExp(identity),
  issuer: githubActionsIssuer,
});

export interface AttestationSubject {
  repository: string;
  sha256: string;
  url: string;
}

// A statement the artifact must carry: its predicate type, the certificate policy its bundles must satisfy, and its claims.
export interface AttestationRequirement {
  predicateType: string;
  policy: BundlePolicy;
  assert(statement: unknown, subject: AttestationSubject, source: string): void;
}

export interface Attestations {
  // Every returned statement of a required predicate type must verify and satisfy the requirement, and each requirement
  // must match at least one statement.
  verify(subject: AttestationSubject, requirements: readonly AttestationRequirement[]): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

export interface ReleaseClaims {
  repository: string;
  tag: string;
  purl: string;
}

const describe = (subject: AttestationSubject, predicateType: string): string =>
  `${subject.repository} sha256:${subject.sha256} ${predicateType}`;

const assetName = (url: string): string => {
  const name = new URL(url).pathname.split("/").at(-1);
  if (name === undefined || name === "") {
    throw new Error(`${url}: the URL carries no file name`);
  }
  return decodeURIComponent(name);
};

const bundleOf = async (entry: AttestationEntry, source: string, index: number): Promise<Bundle> => {
  const url = entry.bundle_url;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${source}: attestation ${index}: GET ${url} → HTTP ${response.status}`);
  }
  try {
    const json: unknown = JSON.parse(
      Buffer.from(uncompress(new Uint8Array(await response.arrayBuffer()))).toString("utf8"),
    );
    return bundleSchema.parse(json) as Bundle;
  } catch (error) {
    throw new Error(`${source}: attestation ${index}: cannot decode the bundle at ${url}: ${messageOf(error)}`, {
      cause: error,
    });
  }
};

const assertReleaseClaims = (
  statement: ReleaseStatement,
  claims: ReleaseClaims,
  subject: AttestationSubject,
  source: string,
): void => {
  const { predicate } = statement;
  if (predicate.repository !== claims.repository) {
    throw new Error(`${source}: release repository ${predicate.repository} does not match ${claims.repository}`);
  }
  if (predicate.tag !== claims.tag) {
    throw new Error(`${source}: release tag ${predicate.tag} does not match ${claims.tag}`);
  }
  if (predicate.purl !== claims.purl) {
    throw new Error(`${source}: release purl ${predicate.purl} does not match ${claims.purl}`);
  }
  const name = assetName(subject.url);
  if (!statement.subject.some((entry) => entry.name === name && entry.digest.sha256 === subject.sha256)) {
    throw new Error(`${source}: no subject names ${name} with sha256 ${subject.sha256}`);
  }
};

export const releaseAttestation = (claims: ReleaseClaims): AttestationRequirement => ({
  predicateType: releasePredicateType,
  policy: releasePolicy,
  assert: (statement, subject, source) => {
    const parsed = releaseStatementSchema.safeParse(statement);
    if (!parsed.success) {
      throw new Error(`${source}: ${z.prettifyError(parsed.error)}`);
    }
    assertReleaseClaims(parsed.data, claims, subject, source);
  },
});

export const slsaProvenance = (identity: string): AttestationRequirement => ({
  predicateType: slsaPredicateType,
  policy: slsaPolicy(identity),
  assert: (statement, subject, source) => {
    const parsed = slsaStatementSchema.safeParse(statement);
    if (!parsed.success) {
      throw new Error(`${source}: ${z.prettifyError(parsed.error)}`);
    }
    if (!parsed.data.subject.some((entry) => entry.digest.sha256 === subject.sha256)) {
      throw new Error(`${source}: no subject carries sha256 ${subject.sha256}`);
    }
  },
});

export const createAttestations = async (): Promise<Attestations> => {
  const verifiers = await createBundleVerifiers();

  const verify = async (
    subject: AttestationSubject,
    requirements: readonly AttestationRequirement[],
  ): Promise<void> => {
    if (requirements.length === 0) {
      throw new Error(`sha256:${subject.sha256}: no attestation requirement`);
    }
    const requiredTypes = new Set<string>();
    for (const { predicateType } of requirements) {
      if (requiredTypes.has(predicateType)) {
        throw new Error(`sha256:${subject.sha256}: two requirements name ${predicateType}`);
      }
      requiredTypes.add(predicateType);
    }

    const url = `https://api.github.com/repos/${subject.repository}/attestations/sha256:${subject.sha256}`;
    const response = await fetch(url, { headers: githubApiHeaders() });
    if (!response.ok) {
      throw new Error(`GET ${url} → HTTP ${response.status}`);
    }
    const parsed = attestationsSchema.safeParse(await response.json());
    if (!parsed.success) {
      throw new Error(`GET ${url}: ${z.prettifyError(parsed.error)}`);
    }

    const satisfied = new Set<string>();
    for (const [index, entry] of parsed.data.attestations.entries()) {
      const bundle = await bundleOf(entry, url, index);
      const statement = statementOf(bundle, `${url}: attestation ${index}`);
      const type = statementTypeSchema.safeParse(statement);
      if (!type.success) {
        throw new Error(`${url}: attestation ${index} has no predicateType`);
      }
      const requirement = requirements.find((candidate) => candidate.predicateType === type.data.predicateType);
      if (requirement === undefined) {
        continue;
      }
      const source = `${describe(subject, requirement.predicateType)}: attestation ${index}`;
      try {
        await verifiers.verify(bundle, requirement.policy);
      } catch (error) {
        throw new Error(`${source}: verification failed: ${messageOf(error)}`, { cause: error });
      }
      requirement.assert(statement, subject, source);
      satisfied.add(requirement.predicateType);
    }
    for (const { predicateType } of requirements) {
      if (!satisfied.has(predicateType)) {
        throw new Error(`${url}: no ${predicateType} attestation`);
      }
    }
  };

  return {
    verify,
    [Symbol.asyncDispose]: async () => {
      await verifiers[Symbol.asyncDispose]();
    },
  };
};
