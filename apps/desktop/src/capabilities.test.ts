// The window's leave to open a link comes in two parts: the opener's command,
// and the addresses it may be given. A capability with the one and not the
// other refuses every link — browser sign-in first of all, which is how 0.1.0
// and 0.1.1 shipped.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const capability = JSON.parse(
  readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"),
) as { permissions: string[] };

describe("the main window's capability", () => {
  it("may open the addresses a link has", () => {
    const { permissions } = capability;
    const opensUrls = permissions.some((permission) => ["opener:default", "opener:allow-open-url"].includes(permission));
    const knowsWebAddresses = permissions.some((permission) =>
      ["opener:default", "opener:allow-default-urls"].includes(permission),
    );
    expect(opensUrls && knowsWebAddresses, `permissions: ${permissions.join(", ")}`).toBe(true);
  });
});
