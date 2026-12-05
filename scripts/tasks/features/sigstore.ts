import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Bundle, BundleVerifier } from "sigstore";
import { createVerifier } from "sigstore";
import { z } from "zod";

export type Signer = ReturnType<BundleVerifier["verify"]>;

export const bundleSchema = z.looseObject({
  mediaType: z.string(),
  dsseEnvelope: z.looseObject({ payload: z.string(), payloadType: z.string() }),
});

export interface BundlePolicy {
  mirrorURL: string;
  // The certificate identity as a regular expression body; the verifier anchors it.
  identityPattern: string;
  issuer?: string;
  // Expected Fulcio certificate extension values, keyed by dotted OID.
  extensions?: Readonly<Record<string, string>>;
  tlogThreshold?: number;
  ctLogThreshold?: number;
}

export interface BundleVerifiers {
  verify(bundle: Bundle, policy: BundlePolicy): Promise<Signer>;
  [Symbol.asyncDispose](): Promise<void>;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const statementOf = (bundle: Bundle, source: string): unknown => {
  const envelope = bundle.dsseEnvelope;
  if (envelope === undefined) {
    throw new Error(`${source}: the bundle has no DSSE envelope`);
  }
  try {
    return JSON.parse(Buffer.from(envelope.payload, "base64").toString("utf8")) as unknown;
  } catch (error) {
    throw new Error(`${source}: the DSSE payload is not JSON: ${messageOf(error)}`, { cause: error });
  }
};

const fulcioOIDPrefix = "1.3.6.1.4.1.57264.1.";

// Fulcio stores the extensions from 1.3.6.1.4.1.57264.1.8 up as DER UTF8String; the earlier ones hold raw text.
const derUtf8String = (value: Buffer, oid: string): string => {
  if (value[0] !== 0x0c) {
    throw new Error(`certificate extension ${oid} is not a DER UTF8String`);
  }
  const first = value[1];
  if (first === undefined) {
    throw new Error(`certificate extension ${oid} has no DER length`);
  }
  let length = first;
  let offset = 2;
  if (first >= 0x80) {
    const count = first & 0x7f;
    if (count === 0 || count > 4 || value.length < 2 + count) {
      throw new Error(`certificate extension ${oid} has an invalid DER length`);
    }
    length = value.subarray(2, 2 + count).reduce((total, byte) => total * 256 + byte, 0);
    offset += count;
  }
  if (offset + length !== value.length) {
    throw new Error(`certificate extension ${oid} has a DER length ${length} over ${value.length - offset} bytes`);
  }
  return value.subarray(offset, offset + length).toString("utf8");
};

export const fulcioExtension = (signer: Signer, oid: string): string | undefined => {
  if (!oid.startsWith(fulcioOIDPrefix)) {
    throw new Error(`${oid} is not a Fulcio certificate extension`);
  }
  const extension = signer.identity?.oids?.find((candidate) => candidate.oid?.id.join(".") === oid);
  if (extension === undefined) {
    return undefined;
  }
  return Number(oid.slice(fulcioOIDPrefix.length)) >= 8
    ? derUtf8String(extension.value, oid)
    : extension.value.toString("utf8");
};

export const escapeRegExp = (text: string): string => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

// One TUF cache and one verifier per policy; the anchor is fetched on first use and kept for the process.
export const createBundleVerifiers = async (): Promise<BundleVerifiers> => {
  const cachePath = await mkdtemp(path.join(tmpdir(), "devcontainer-sigstore-"));
  const verifiers = new Map<string, Promise<BundleVerifier>>();

  const verifierFor = (policy: BundlePolicy): Promise<BundleVerifier> => {
    const key = JSON.stringify([policy]);
    let verifier = verifiers.get(key);
    if (verifier === undefined) {
      verifier = (async () => {
        const anchorURL = `${policy.mirrorURL}/1.root.json`;
        const response = await fetch(anchorURL);
        if (!response.ok) {
          throw new Error(`GET ${anchorURL} → HTTP ${response.status}`);
        }
        const anchorPath = path.join(cachePath, "anchors", `${createHash("sha256").update(key).digest("hex")}.json`);
        await mkdir(path.dirname(anchorPath), { recursive: true });
        await writeFile(anchorPath, new Uint8Array(await response.arrayBuffer()));
        return createVerifier({
          tufMirrorURL: policy.mirrorURL,
          tufRootPath: anchorPath,
          tufCachePath: cachePath,
          certificateIdentityURI: `^(?:${policy.identityPattern})$`,
          ...(policy.issuer === undefined ? {} : { certificateIssuer: policy.issuer }),
          ...(policy.tlogThreshold === undefined ? {} : { tlogThreshold: policy.tlogThreshold }),
          ...(policy.ctLogThreshold === undefined ? {} : { ctLogThreshold: policy.ctLogThreshold }),
        });
      })();
      verifiers.set(key, verifier);
    }
    return verifier;
  };

  return {
    verify: async (bundle, policy) => {
      try {
        const verifier = await verifierFor(policy);
        const signer = verifier.verify(bundle);
        for (const [oid, expected] of Object.entries(policy.extensions ?? {})) {
          const actual = fulcioExtension(signer, oid);
          if (actual !== expected) {
            throw new Error(`certificate extension ${oid}: expected ${expected}, got ${actual ?? "none"}`);
          }
        }
        return signer;
      } catch (error) {
        throw new Error(`bundle verification failed: ${messageOf(error)}`, { cause: error });
      }
    },
    async [Symbol.asyncDispose]() {
      await rm(cachePath, { recursive: true, force: true });
    },
  };
};
