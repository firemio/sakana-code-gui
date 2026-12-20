// `latest.json` is what every copy of the app reads to learn of a new release.
// An address in it that does not answer, or a signature that is not what the
// updater takes, is an update that is offered and cannot be taken.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { assetNames, buildLatest, missingTargets, nameOnThePage, signaturesIn } from "./latest-json.mjs";

const SIGNATURE = "untrusted comment: signature from tauri secret key\nRUQ…\ntrusted comment: …\nFIRST…\n";
const signed = (name) => ({ name, signature: SIGNATURE });
const EVERY_WAY = [
  signed("Sakana Code GUI_0.1.3_x64-setup.exe"),
  signed("Sakana Code GUI_0.1.3_x64_en-US.msi"),
  signed("Sakana Code GUI_0.1.3_amd64.AppImage"),
  signed("Sakana Code GUI_0.1.3_amd64.deb"),
  signed("Sakana Code GUI-0.1.3-1.x86_64.rpm"),
];
const build = (files, extra = {}) =>
  buildLatest({
    tag: "v0.1.3",
    version: "0.1.3",
    repo: "firemio/sakana-code-gui",
    pubDate: "2026-12-21T05:00:00Z",
    files,
    assets: files.map((file) => nameOnThePage(file.name)),
    ...extra,
  });

test("every way the app is installed is found under its own name", () => {
  const latest = build(EVERY_WAY);
  assert.equal(latest.version, "0.1.3");
  assert.equal(latest.notes, "https://github.com/firemio/sakana-code-gui/releases/tag/v0.1.3");
  assert.equal(latest.pub_date, "2026-12-21T05:00:00Z");
  assert.deepEqual(Object.keys(latest.platforms).sort(), [
    "linux-x86_64-appimage",
    "linux-x86_64-deb",
    "linux-x86_64-rpm",
    "windows-x86_64",
    "windows-x86_64-msi",
    "windows-x86_64-nsis",
  ]);
});

test("the addresses are the names the release page gives the files", () => {
  const { platforms } = build(EVERY_WAY);
  const page = "https://github.com/firemio/sakana-code-gui/releases/download/v0.1.3/";
  assert.equal(platforms["windows-x86_64-nsis"].url, `${page}Sakana.Code.GUI_0.1.3_x64-setup.exe`);
  assert.equal(platforms["windows-x86_64-msi"].url, `${page}Sakana.Code.GUI_0.1.3_x64_en-US.msi`);
  assert.equal(platforms["linux-x86_64-appimage"].url, `${page}Sakana.Code.GUI_0.1.3_amd64.AppImage`);
  assert.equal(platforms["linux-x86_64-deb"].url, `${page}Sakana.Code.GUI_0.1.3_amd64.deb`);
  assert.equal(platforms["linux-x86_64-rpm"].url, `${page}Sakana.Code.GUI-0.1.3-1.x86_64.rpm`);
});

test("an MSI zipped, as an older bundler made it, is found as the MSI", () => {
  const { platforms } = build([signed("Sakana Code GUI_0.1.3_x64_en-US.msi.zip")]);
  assert.deepEqual(Object.keys(platforms), ["windows-x86_64-msi"]);
});

test("a way of installing the app that the release offers nothing for is named", () => {
  const latest = build([signed("Sakana Code GUI_0.1.3_x64-setup.exe")]);
  assert.deepEqual(missingTargets(latest, ["windows-x86_64-nsis", "windows-x86_64-msi", "linux-x86_64-appimage"]), ["windows-x86_64-msi", "linux-x86_64-appimage"]);
  assert.deepEqual(missingTargets(latest, []), []);
});

test("a copy that cannot say which Windows installer put it there takes the NSIS one", () => {
  const { platforms } = build(EVERY_WAY);
  assert.equal(platforms["windows-x86_64"], platforms["windows-x86_64-nsis"]);
});

test("the other machines are told apart by their names", () => {
  const { platforms } = build([
    signed("Sakana Code GUI_0.1.3_arm64-setup.exe"),
    signed("Sakana Code GUI_0.1.3_aarch64.AppImage"),
    signed("Sakana Code GUI-0.1.3-1.aarch64.rpm"),
  ]);
  assert.deepEqual(Object.keys(platforms).sort(), [
    "linux-aarch64-appimage",
    "linux-aarch64-rpm",
    "windows-aarch64",
    "windows-aarch64-nsis",
  ]);
});

test("a signature whose file is not on the release page stops the release", () => {
  const files = [signed("Sakana Code GUI_0.1.3_x64-setup.exe")];
  assert.throws(() => build(files, { assets: [] }), /Sakana Code GUI_0\.1\.3_x64-setup\.exe is signed, but the release has no Sakana\.Code\.GUI_0\.1\.3_x64-setup\.exe/);
});

test("a signed file that is no way to install the app stops the release", () => {
  assert.throws(() => build([signed("Sakana Code GUI_0.1.3_x64-setup.exe.zip")]), /is signed, but is not a way the app is installed/);
});

test("a signed file that does not say which machines it is for stops the release", () => {
  assert.throws(() => build([signed("Sakana Code GUI_0.1.3-setup.exe")]), /is signed, but its name does not say which machines it is for/);
});

test("the updater is given what decodes to minisign's text, from either kind of `.sig`", () => {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
  try {
    mkdirSync(join(dir, "nsis"));
    mkdirSync(join(dir, "appimage"));
    // As the bundler writes it: minisign's text, encoded — a single line.
    const nsisText = "untrusted comment: signature from tauri secret key\nRUQnsis\ntrusted comment: timestamp:1\tfile:setup.exe\tversion:0.1.3\nFIRSTnsis\n";
    const nsis = Buffer.from(nsisText).toString("base64");
    // As `tauri signer sign` and minisign leave it: the text.
    const appimageText = "untrusted comment: signature from tauri secret key\nRUQappimage\ntrusted comment: timestamp:1\tfile:app.AppImage\tversion:0.1.3\nFIRSTappimage\n";
    writeFileSync(join(dir, "nsis", "Sakana Code GUI_0.1.3_x64-setup.exe.sig"), nsis);
    writeFileSync(join(dir, "nsis", "Sakana Code GUI_0.1.3_x64-setup.exe"), "not read");
    writeFileSync(join(dir, "appimage", "Sakana Code GUI_0.1.3_amd64.AppImage.sig"), appimageText);

    const files = signaturesIn(dir).sort((a, b) => a.name.localeCompare(b.name));
    assert.deepEqual(files, [
      { name: "Sakana Code GUI_0.1.3_amd64.AppImage", signature: Buffer.from(appimageText.trim()).toString("base64") },
      { name: "Sakana Code GUI_0.1.3_x64-setup.exe", signature: nsis },
    ]);
    // And both are taken for what they are.
    assert.deepEqual(Object.keys(build(files).platforms), ["linux-x86_64-appimage", "windows-x86_64-nsis", "windows-x86_64"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a `.sig` that is no signature stops the release", () => {
  const dir = mkdtempSync(join(tmpdir(), "latest-json-"));
  try {
    writeFileSync(join(dir, "Sakana Code GUI_0.1.3_x64-setup.exe.sig"), "d3JvbmcgZW5jb2Rpbmc=\n");
    assert.throws(() => signaturesIn(dir), /Sakana Code GUI_0\.1\.3_x64-setup\.exe is not a signature/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the page's list is read as `gh` writes it, or as a bare list of names", () => {
  const page = { name: "v0.1.3", assets: [{ name: "Sakana.Code.GUI_0.1.3_x64-setup.exe", size: 1 }], body: "" };
  assert.deepEqual(assetNames(page), ["Sakana.Code.GUI_0.1.3_x64-setup.exe"]);
  assert.deepEqual(assetNames(["a", "b"]), ["a", "b"]);
  assert.throws(() => assetNames({ name: "v0.1.3" }), /must be a list of names/);
});
