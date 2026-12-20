#!/usr/bin/env node
// `latest.json`: what the app's updater reads to learn of a newer release —
// for each way the app is installed, where the file is and the signature it
// was given as it was built.
//
//   node tools/release/latest-json.mjs --tag v0.1.3 --dir artifacts --assets assets.json > latest.json
//
// `--dir` holds the release's files as the build left them, each updater
// artifact beside its `.sig`. `--assets` is what the release page says it
// has (`gh release view <tag> --json assets`): the page writes a space in a
// file's name as a dot, and the address in `latest.json` must be the one that
// answers. A signature with no file on the page stops the whole thing.
//
//   --tag <v…>          the release, for the addresses
//   --version <x.y.z>   defaults to the tag without its `v`
//   --repo <owner/name> defaults to the `origin` the checkout has
//   --notes <text>      what the updater shows of the release; the page's address by default
//   --pub-date <time>   when the release was made; now by default
//   --dir <dir>         the release's files
//   --assets <file>     the page's list, as `gh release view` writes it
//   --expect <targets>  comma-separated targets that must be there, as `windows-x86_64-nsis`
//   --out <file>        where to write; the standard output by default

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

/** How a file the bundler signs is installed, as the updater names what it looks for. */
const KINDS = [
  { test: /-setup\.exe$/, kind: "nsis" },
  { test: /\.msi\.zip$/, kind: "msi" },
  { test: /\.msi$/, kind: "msi" },
  { test: /\.AppImage$/, kind: "appimage" },
  { test: /\.deb$/, kind: "deb" },
  { test: /\.rpm$/, kind: "rpm" },
  { test: /\.app\.tar\.gz$/, kind: "app" },
];

const OS_OF = { nsis: "windows", msi: "windows", appimage: "linux", deb: "linux", rpm: "linux", app: "darwin" };

/** How every minisign file, a signature or a key, begins once read. */
const UNTRUSTED = "untrusted comment:";

/** The architecture a file's name says it is for, as the updater names it. */
function archOf(name) {
  if (/(^|[_\-.])(x86_64|amd64|x64)([_\-.]|$)/.test(name)) return "x86_64";
  if (/(^|[_\-.])(aarch64|arm64)([_\-.]|$)/.test(name)) return "aarch64";
  return null;
}

/** The names a file is looked up under, most specific first. */
function targetsFor(kind, arch) {
  const os = OS_OF[kind];
  // Windows: the NSIS installer also stands for a copy that cannot say which installer put it there.
  return kind === "nsis" ? [`${os}-${arch}-nsis`, `${os}-${arch}`] : [`${os}-${arch}-${kind}`];
}

/** The name the release page gives a file: every space a dot. */
export const nameOnThePage = (name) => name.replaceAll(" ", ".");

/**
 * The `latest.json` for a release.
 *
 * `files` are `{ name, signature }` pairs — a file and what the updater takes
 * as its signature — `assets` the names the release page lists. A signed file
 * that is unknown here, or is not on the page, is an error: an entry that
 * points at nothing is an update that is offered and cannot be taken.
 */
export function buildLatest({ tag, version, repo, notes, pubDate, files, assets }) {
  const platforms = {};
  for (const file of files) {
    const kind = KINDS.find((candidate) => candidate.test.test(file.name))?.kind;
    if (!kind) throw new Error(`${file.name} is signed, but is not a way the app is installed`);
    const arch = archOf(file.name);
    if (!arch) throw new Error(`${file.name} is signed, but its name does not say which machines it is for`);
    const asset = nameOnThePage(file.name);
    if (!assets.includes(asset)) throw new Error(`${file.name} is signed, but the release has no ${asset}`);
    const entry = { signature: file.signature, url: `https://github.com/${repo}/releases/download/${tag}/${asset}` };
    for (const target of targetsFor(kind, arch)) platforms[target] = entry;
  }
  return {
    version,
    notes: notes ?? `https://github.com/${repo}/releases/tag/${tag}`,
    pub_date: pubDate,
    platforms,
  };
}

/**
 * What the updater takes as a signature: encoded, so that decoded it is
 * minisign's text. The bundler writes a `.sig` that way already; `tauri signer
 * sign` and minisign itself leave the text.
 */
export function signatureOf(content, name) {
  const text = content.trim();
  if (text.startsWith(UNTRUSTED)) return Buffer.from(text).toString("base64");
  if (Buffer.from(text, "base64").toString("utf8").startsWith(UNTRUSTED)) return text;
  throw new Error(`${name} is not a signature: it is neither minisign's text nor that, encoded`);
}

/** Every `.sig` in `dir`, with the name of the file it signs. */
export function signaturesIn(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sig"))
    .map((entry) => {
      const name = entry.name.slice(0, -4);
      return { name, signature: signatureOf(readFileSync(join(entry.parentPath, entry.name), "utf8"), name) };
    });
}

/** The names on the release page: a bare list, or what `gh release view --json assets` writes. */
export function assetNames(assets) {
  const list = Array.isArray(assets) ? assets : assets?.assets;
  if (!Array.isArray(list)) throw new TypeError("the release's assets must be a list of names, or what `gh release view --json assets` gives");
  return list.map((asset) => (typeof asset === "string" ? asset : asset?.name));
}

/** The targets `expected` that `latest` offers nothing for. */
export const missingTargets = (latest, expected) => expected.filter((target) => !latest.platforms[target]);

const run = () => {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      tag: { type: "string" },
      version: { type: "string" },
      repo: { type: "string" },
      notes: { type: "string" },
      "pub-date": { type: "string" },
      dir: { type: "string" },
      assets: { type: "string" },
      out: { type: "string" },
      expect: { type: "string" },
    },
  });
  if (!values.tag || !values.dir) {
    console.error("usage: latest-json.mjs --tag <v…> --dir <dir> [--assets assets.json] [--expect a,b] [--out file]");
    process.exit(2);
  }
  const repo =
    values.repo ??
    execFileSync("git", ["config", "--get", "remote.origin.url"], { encoding: "utf8" })
      .trim()
      .replace(/^.*github\.com[/:]/, "")
      .replace(/\.git$/, "");
  const files = signaturesIn(resolve(values.dir));
  if (files.length === 0) {
    console.error(`nothing in ${values.dir} is signed: the build was given no key`);
    process.exit(1);
  }
  const latest = buildLatest({
    tag: values.tag,
    version: values.version ?? values.tag.replace(/^v/, ""),
    repo,
    notes: values.notes,
    pubDate: values["pub-date"] ?? new Date().toISOString(),
    files,
    // Told nothing of the page, every signed file is taken to be on it under its dotted name.
    assets: values.assets ? assetNames(JSON.parse(readFileSync(values.assets, "utf8"))) : files.map((file) => nameOnThePage(file.name)),
  });
  // A way of installing the app that the release then offers nothing for is
  // a copy that never learns of an update.
  const missing = missingTargets(latest, (values.expect ?? "").split(",").map((target) => target.trim()).filter(Boolean));
  if (missing.length > 0) {
    console.error(`the release offers nothing for ${missing.join(", ")}`);
    process.exit(1);
  }
  const text = `${JSON.stringify(latest, null, 2)}\n`;
  if (values.out) writeFileSync(values.out, text);
  else process.stdout.write(text);
  console.error(`latest.json for ${latest.version}: ${Object.keys(latest.platforms).join(", ")}`);
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) run();
