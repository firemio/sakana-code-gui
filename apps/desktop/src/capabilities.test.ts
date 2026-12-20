// What the shell lets the window do comes in parts, and a capability with the
// one and not the other refuses the whole thing. The opener's command without
// the addresses it may be given refused every link — browser sign-in first of
// all, which is how 0.1.0 and 0.1.1 shipped.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const capability = JSON.parse(
  readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"),
) as { permissions: string[] };

/** Whether any of `names` is granted — a plugin's default set, or the permission on its own. */
function granted(names: string[]): boolean {
  return names.some((name) => capability.permissions.includes(name));
}

describe("the main window's capability", () => {
  it("may open the addresses a link has", () => {
    const opensUrls = granted(["opener:default", "opener:allow-open-url"]);
    const knowsWebAddresses = granted(["opener:default", "opener:allow-default-urls"]);
    expect(opensUrls && knowsWebAddresses, `permissions: ${capability.permissions.join(", ")}`).toBe(true);
  });

  it("may look for an update, take it, and restart into it", () => {
    const checks = granted(["updater:default", "updater:allow-check"]);
    const installs = granted(["updater:default", "updater:allow-download-and-install"]);
    const restarts = granted(["process:default", "process:allow-restart"]);
    expect(checks && installs && restarts, `permissions: ${capability.permissions.join(", ")}`).toBe(true);
  });
});
