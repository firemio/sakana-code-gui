// The app updating itself, through the shell's updater: what there is, and
// taking it.
//
// A release is signed as it is built, and the shell checks that signature
// against the public key it was built with before it runs a byte of it.

import type { Update } from "@tauri-apps/plugin-updater";

import { inTauri } from "./platform";

/** Where the releases are, for a copy that cannot update itself. */
export const RELEASES_URL = "https://github.com/firemio/sakana-code-gui/releases";

/** How this copy can take an update. `none` where the releases carry nothing that could be put in its place. */
export type UpdateKind = "installer" | "appimage" | "deb" | "rpm" | "none";

/** A release newer than this one. */
export interface FoundUpdate {
  version: string;
  /**
   * Download it and put it in place. `beforeInstall` runs once it is all
   * here — the last moment before anything is replaced. It resolves only
   * where the new version lands beside this one and has to be started: on
   * Windows the installer takes over and restarts the app itself.
   */
  install: (onProgress: (received: number, total: number | null) => void, beforeInstall: () => Promise<void>) => Promise<void>;
  /** Let go of what was downloaded for it. */
  release: () => Promise<void>;
}

const isWindows = () => /Windows NT/.test(navigator.userAgent);

let asked: Promise<UpdateKind> | null = null;

/** Ask the shell how this copy can be updated — the once. */
export function updateKind(): Promise<UpdateKind> {
  asked ??= (async () => {
    if (!inTauri()) return "none";
    const { invoke } = await import("@tauri-apps/api/core");
    const kind = await invoke<string>("update_kind").catch(() => "none");
    return (["installer", "appimage", "deb", "rpm"] as const).find((known) => known === kind) ?? "none";
  })();
  return asked;
}

/** Look for a release newer than this one; `null` when there is none. */
export async function findUpdate(): Promise<FoundUpdate | null> {
  const { check } = await import("@tauri-apps/plugin-updater");
  const update: Update | null = await check();
  if (!update) return null;
  return {
    version: update.version,
    install: async (onProgress, beforeInstall) => {
      let total: number | null = null;
      let received = 0;
      await update.download((event) => {
        if (event.event === "Started") total = event.data.contentLength ?? null;
        else if (event.event === "Progress") onProgress((received += event.data.chunkLength), total);
      });
      await beforeInstall();
      // On Windows this does not come back: the installer takes over.
      await update.install();
      await update.close();
      if (!isWindows()) {
        const { relaunch } = await import("@tauri-apps/plugin-process");
        await relaunch();
      }
    },
    release: () => update.close().catch(() => undefined),
  };
}
