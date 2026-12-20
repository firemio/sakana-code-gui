// The check of a published release is only worth running if it says no to a
// file that was not signed, or signed by another key, or signed for another
// version — and yes to the signatures the Tauri CLI makes.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";

import { verifyRelease, verifySignature } from "./verify-release.mjs";

/** A public key and a signer, in minisign's boxes; the Tauri CLI's own, in shape. */
function keyPair(keyId = "0123456789abcdef") {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  // A DER SubjectPublicKeyInfo for Ed25519 is a fixed 12 bytes, then the key.
  const key = publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const id = Buffer.from(keyId, "hex");
  const pubkey = Buffer.from(`untrusted comment: minisign public key\n${Buffer.concat([Buffer.from("Ed"), id, key]).toString("base64")}\n`).toString("base64");
  const signFile = (bytes, { prehashed = true, version = "1.2.3", comment = true, file = "app-setup.exe" } = {}) => {
    const digest = createHash("blake2b512").update(bytes).digest();
    const signed = sign(null, prehashed ? digest : bytes, privateKey);
    const trusted = `timestamp:1700000000\tfile:${file}${version === null ? "" : `\tversion:${version}`}`;
    const lines = [
      "untrusted comment: signature from tauri secret key",
      Buffer.concat([Buffer.from(prehashed ? "ED" : "Ed"), id, signed]).toString("base64"),
      `trusted comment: ${trusted}`,
      sign(null, comment ? Buffer.concat([signed, Buffer.from(trusted)]) : Buffer.from("something else"), privateKey).toString("base64"),
    ];
    return Buffer.from(`${lines.join("\n")}\n`).toString("base64");
  };
  return { pubkey, signFile };
}

const FILE = Buffer.from("the installer, as the bundler made it");

test("a file signed by the key, for the version offered, passes", () => {
  const { pubkey, signFile } = keyPair();
  assert.deepEqual(verifySignature(FILE, signFile(FILE), pubkey), { version: "1.2.3", file: "app-setup.exe" });
  // Both of minisign's Ed25519 signatures: over the file's hash, and over the file.
  assert.deepEqual(verifySignature(FILE, signFile(FILE, { prehashed: false }), pubkey), { version: "1.2.3", file: "app-setup.exe" });
});

test("a file that is not what was signed fails", () => {
  const { pubkey, signFile } = keyPair();
  assert.throws(() => verifySignature(Buffer.from("another file"), signFile(FILE), pubkey), /does not match its signature/);
});

test("a signature by another key fails", () => {
  const { signFile } = keyPair("0123456789abcdef");
  const { pubkey } = keyPair("fedcba9876543210");
  assert.throws(() => verifySignature(FILE, signFile(FILE), pubkey), /made by another key/);
});

test("a signature whose comment was replaced fails", () => {
  const { pubkey, signFile } = keyPair();
  assert.throws(() => verifySignature(FILE, signFile(FILE, { comment: false }), pubkey), /comment is not signed/);
});

test("what is not a minisign signature fails, not falls over", () => {
  const { pubkey } = keyPair();
  assert.throws(() => verifySignature(FILE, Buffer.from("not a signature").toString("base64"), pubkey), /the signature is empty, not Ed25519/);
  assert.throws(() => verifySignature(FILE, Buffer.from("a\nTFM=\nb\nc\nd").toString("base64"), pubkey), /not Ed25519/);
});

test("every entry of a release is checked, against the version offered and the file at its address", async () => {
  const { pubkey, signFile } = keyPair();
  const good = signFile(FILE);
  const latest = {
    version: "1.2.3",
    platforms: {
      "windows-x86_64": { url: "https://example.test/app-setup.exe", signature: good },
      "linux-x86_64-appimage": { url: "https://example.test/app.AppImage", signature: signFile(FILE, { version: "1.2.2" }) },
      "linux-x86_64-deb": { url: "https://example.test/missing.deb", signature: good },
    },
  };
  const loaded = [];
  const results = await verifyRelease(latest, pubkey, async (url) => {
    loaded.push(url);
    if (url.endsWith("missing.deb")) throw new Error("404 Not Found");
    return FILE;
  });
  assert.deepEqual(results, [
    { target: "windows-x86_64", url: "https://example.test/app-setup.exe", ok: true },
    { target: "linux-x86_64-appimage", url: "https://example.test/app.AppImage", ok: false, error: "signed for 1.2.2, offered as 1.2.3" },
    { target: "linux-x86_64-deb", url: "https://example.test/missing.deb", ok: false, error: "404 Not Found" },
  ]);
  assert.deepEqual(loaded, ["https://example.test/app-setup.exe", "https://example.test/app.AppImage", "https://example.test/missing.deb"]);
});

test("a file offered under two names is fetched the once", async () => {
  const { pubkey, signFile } = keyPair();
  const entry = { url: "https://example.test/app-setup.exe", signature: signFile(FILE) };
  let loads = 0;
  const results = await verifyRelease({ version: "1.2.3", platforms: { "windows-x86_64": entry, "windows-x86_64-nsis": entry } }, pubkey, async () => {
    loads++;
    return FILE;
  });
  assert.deepEqual(results.map((result) => result.ok), [true, true]);
  assert.equal(loads, 1);
});
