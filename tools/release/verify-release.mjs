#!/usr/bin/env node
// Checks a release as the app's updater takes it: is every file `latest.json`
// offers signed with the key the app was built with, and for the version it
// is said to be? Run it after publishing a release — the first app that
// takes an update is a user's.
//
//   node tools/release/verify-release.mjs
//   node tools/release/verify-release.mjs --latest http://127.0.0.1:4322/latest.json --pubkey <base64>
//   node tools/release/verify-release.mjs --dir artifacts
//
//   --latest <url|file>  where to read `latest.json`; the app's update endpoint by default
//   --pubkey <base64>    the key the app is built with; the app's own by default
//   --dir <dir>          take the files from here, as the build left them, instead of the page

import { createHash, createPublicKey, verify } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { nameOnThePage } from "./latest-json.mjs";

// How minisign names what an Ed25519 signature covers: the file itself, or its BLAKE2b hash.
const SIGNED = "Ed";
const PREHASHED = "ED";
const KEY = "Ed";

const decode = (base64) => Buffer.from(base64, "base64");

/** An Ed25519 public key in the form Node verifies with. */
function signingKey(key) {
  // A DER SubjectPublicKeyInfo for Ed25519 is a fixed 12 bytes, then the key.
  const prefix = Buffer.from("302a300506032b6570032100", "hex");
  return createPublicKey({ key: Buffer.concat([prefix, key]), format: "der", type: "spki" });
}

/** The field `name` of a signature's trusted comment, which is `name:value` pairs separated by tabs. */
const fieldOf = (comment, name) => comment.split("\t").find((part) => part.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;

/**
 * Whether `signature` — a `.sig` as the updater is given it — is the signature
 * of `bytes`, made by `pubkey`, the public key as the app is built with.
 * Throws where it is not; returns what the signature says it signed.
 */
export function verifySignature(bytes, signature, pubkey) {
  const keyLines = decode(pubkey).toString("utf8").split(/\r?\n/);
  const keyBox = decode(keyLines[1] ?? "");
  if (keyBox.subarray(0, 2).toString() !== KEY) throw new Error("the public key is not Ed25519");
  // Two bytes of algorithm, eight of key id, then the key.
  const key = signingKey(keyBox.subarray(10, 42));

  const lines = decode(signature).toString("utf8").split(/\r?\n/);
  const box = decode(lines[1] ?? "");
  const algorithm = box.subarray(0, 2).toString();
  if (algorithm !== SIGNED && algorithm !== PREHASHED) throw new Error(`the signature is ${algorithm || "empty"}, not Ed25519`);
  if (!box.subarray(2, 10).equals(keyBox.subarray(2, 10))) throw new Error("the signature was made by another key");
  if (!lines[2]?.startsWith("trusted comment: ")) throw new Error("the signature has no trusted comment");
  const comment = lines[2].slice("trusted comment: ".length);
  const signed = box.subarray(10, 74);
  const coversComment = decode(lines[3] ?? "");
  // Two bytes of algorithm, eight of key id, then the 64-byte signature.
  const message = algorithm === PREHASHED ? createHash("blake2b512").update(bytes).digest() : bytes;
  if (!verify(null, message, key, signed)) throw new Error("the file does not match its signature");
  // The comment is signed in turn, over the signature and the comment.
  if (!verify(null, Buffer.concat([signed, Buffer.from(comment)]), key, coversComment)) throw new Error("the signature's comment is not signed");
  return { version: fieldOf(comment, "version"), file: fieldOf(comment, "file") };
}

/**
 * Every entry of a `latest.json` against the file it points at. `load` gives
 * the file at an address, and throws where there is none.
 */
export async function verifyRelease(latest, pubkey, load) {
  const files = new Map();
  const file = async (url) => {
    if (!files.has(url)) files.set(url, await load(url));
    return files.get(url);
  };
  const results = [];
  for (const [target, entry] of Object.entries(latest.platforms)) {
    try {
      const signed = verifySignature(await file(entry.url), entry.signature, pubkey);
      // What the app insists on: a number can be written beside any signature, so the signature carries the version too.
      if (signed.version !== latest.version) throw new Error(`signed for ${signed.version ?? "no version"}, offered as ${latest.version}`);
      results.push({ target, url: entry.url, ok: true });
    } catch (error) {
      results.push({ target, url: entry.url, ok: false, error: error.message });
    }
  }
  return results;
}

const run = async () => {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: { latest: { type: "string" }, pubkey: { type: "string" }, dir: { type: "string" } },
  });
  // What the app is built with: the release it looks at, and the key it trusts.
  const config = JSON.parse(readFileSync(new URL("../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8")).plugins.updater;
  const source = values.latest ?? config.endpoints[0];
  const latest = JSON.parse(/^https?:/.test(source) ? await (await fetch(source)).text() : readFileSync(source, "utf8"));

  let load;
  if (values.dir) {
    const root = resolve(values.dir);
    const names = new Map(
      readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => [nameOnThePage(entry.name), join(entry.parentPath, entry.name)]),
    );
    load = async (url) => {
      const name = url.split("/").pop();
      if (!names.has(name)) throw new Error(`not in ${values.dir}`);
      return readFileSync(names.get(name));
    };
  } else {
    load = async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return Buffer.from(await response.arrayBuffer());
    };
  }

  const results = await verifyRelease(latest, values.pubkey ?? config.pubkey, load);
  for (const result of results) console.log(`${result.ok ? "ok     " : "FAILED "} ${result.target}  ${result.url}${result.ok ? "" : `: ${result.error}`}`);
  if (results.length === 0) {
    console.log(`FAILED  ${latest.version} offers nothing`);
    process.exit(1);
  }
  if (results.some((result) => !result.ok)) process.exit(1);
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await run();
