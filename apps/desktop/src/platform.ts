// What differs between the desktop shell (Tauri) and a plain browser.
//
// The desktop app embeds the runtime and reaches it through a Tauri channel;
// in a browser the same UI runs against the standalone `sakana-runtime` over
// WebSocket. Native dialogs exist only in the shell, so the browser falls
// back to asking for a path.

import { WebSocketTransport, isRuntimeUrl, type RpcNotification, type RpcResponse, type Transport, type TransportStatus } from "@sakana-gui/protocol";

/** Whether this window runs inside the Tauri shell. */
export const inTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const platform: "tauri" | "browser" = inTauri() ? "tauri" : "browser";

/** The channel transport of the desktop shell. */
async function tauriTransport(): Promise<Transport> {
  const { invoke, Channel } = await import("@tauri-apps/api/core");
  const messageHandlers = new Set<(message: RpcResponse | RpcNotification) => void>();
  const statusHandlers = new Set<(status: TransportStatus) => void>();
  const channel = new Channel<RpcNotification>();
  channel.onmessage = (message) => {
    for (const handler of messageHandlers) handler(message);
  };
  statusHandlers.forEach((handler) => handler("connecting"));
  await invoke("runtime_subscribe", { channel });
  statusHandlers.forEach((handler) => handler("open"));
  return {
    kind: "tauri",
    // `invoke` is async; the request id is read back out of the text so a
    // failed command can still answer its caller.
    send(text: string) {
      let id: unknown = null;
      try {
        id = (JSON.parse(text) as { id?: unknown }).id ?? null;
      } catch {
        // Not ours to report; the caller's timeout covers it.
      }
      invoke<string>("runtime_rpc", { request: text })
        .then((response) => {
          for (const handler of messageHandlers) handler(JSON.parse(response) as RpcResponse);
        })
        .catch((error: unknown) => {
          const response: RpcResponse = {
            id: typeof id === "number" ? id : -1,
            ok: false,
            error: { code: "internal", message: error instanceof Error ? error.message : String(error) },
          };
          for (const handler of messageHandlers) handler(response);
        });
    },
    close() {
      // The channel lives as long as the window.
    },
    onMessage(handler) {
      messageHandlers.add(handler);
      return () => messageHandlers.delete(handler);
    },
    onStatus(handler) {
      statusHandlers.add(handler);
      return () => statusHandlers.delete(handler);
    },
  };
}

/** The transport for this environment: the shell's channel, or a WebSocket. */
export async function createTransport(url?: string | null): Promise<Transport> {
  if (inTauri()) return tauriTransport();
  if (!url || !isRuntimeUrl(url)) throw new Error("no runtime URL");
  return new WebSocketTransport(url);
}

/** Ask for a folder: a native dialog in the shell, a prompt in a browser. */
export async function pickFolder(title: string, browserPrompt: string): Promise<string | null> {
  if (inTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title });
    return typeof picked === "string" ? picked : null;
  }
  const typed = window.prompt(browserPrompt);
  return typed && typed.trim() ? typed.trim() : null;
}

/** Ask for files to attach. */
export async function pickFiles(title: string): Promise<string[]> {
  if (inTauri()) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: false, multiple: true, title });
    if (!picked) return [];
    return Array.isArray(picked) ? picked : [picked];
  }
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    // Browsers expose no path; the runtime keeps files by path, so in a
    // browser only the names can be shown. The desktop shell does this properly.
    input.addEventListener("change", () => {
      const names = Array.from(input.files ?? []).map((file) => file.name);
      window.alert(
        names.length
          ? `Attachments need the desktop app (or a runtime URL): chose ${names.join(", ")}`
          : "",
      );
      resolve([]);
    });
    input.click();
  });
}

/** Open a web page in the system browser. Refused, it says which address, and why. */
export async function openExternal(url: string): Promise<void> {
  if (inTauri()) {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    // The shell refuses an address as a bare string: an Error carries it on
    // to whoever reports the failure.
    await openUrl(url).catch((error: unknown) => {
      throw new Error(`could not open ${url}: ${error instanceof Error ? error.message : String(error)}`);
    });
    return;
  }
  window.open(url, "_blank", "noopener");
}

/** Whether a dialog can be opened without a prompt. */
export const hasNativeDialogs = inTauri();

/** A system notification, where the shell can show one. */
export async function notify(title: string, body?: string): Promise<void> {
  if (!inTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("notify", { title, body: body || null }).catch(() => undefined);
}

/** The words of the confirmation the shell shows before quitting on a running turn. */
export interface QuitPrompt {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
}

/** Tell the shell what the quit confirmation says, in the UI's language. */
export async function setQuitPrompt(prompt: QuitPrompt): Promise<void> {
  if (!inTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_quit_prompt", { prompt }).catch(() => undefined);
}
