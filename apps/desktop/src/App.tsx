// The app: the sidebar and the main pane, the overlays above them, the
// keyboard shortcuts that work everywhere, and the start-up that reaches the
// runtime before anything else is shown.

import { useEffect } from "react";
import { isRuntimeUrl, storedRuntimeUrl } from "@sakana-gui/protocol";

import {
  CommandPalette,
  ConfirmDialog,
  ConnectScreen,
  ImageViewer,
  ShortcutsOverlay,
  SignInScreen,
  Toasts,
  TrustDialog,
} from "./components/Overlays";
import { SettingsDialog } from "./components/Settings";
import { SessionView } from "./components/SessionView";
import { JUMP_TO_BOTTOM } from "./components/Transcript";
import { Sidebar } from "./components/Sidebar";
import { t } from "./i18n";
import { inTauri, pickFolder } from "./platform";
import { useApp } from "./store";

/** A blank page with the spinner, while the runtime answers. */
function LoadingScreen() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 bg-bg text-muted">
      <span className="spin h-5 w-5 rounded-full border-2 border-border-strong border-t-accent" />
      <span className="text-[13px]">{t("connect.connecting")}</span>
    </div>
  );
}

export default function App() {
  const client = useApp((state) => state.client);
  const booting = useApp((state) => state.booting);
  const bootError = useApp((state) => state.bootError);
  const signedIn = useApp((state) => state.auth?.signed_in ?? null);
  const sidebarCollapsed = useApp((state) => state.settings.sidebarCollapsed);

  // The shell brings its own runtime; a browser takes the address from the
  // page's URL or the last one that worked, and asks otherwise.
  useEffect(() => {
    if (inTauri()) {
      void useApp.getState().boot();
      return;
    }
    const url = storedRuntimeUrl();
    if (url && isRuntimeUrl(url)) void useApp.getState().boot(url);
  }, []);

  // With the runtime up, and nothing held up for it: is there a newer
  // release? A development run is no release to be behind.
  useEffect(() => {
    if (!client || !inTauri() || import.meta.env.DEV) return;
    const timer = setTimeout(() => void useApp.getState().checkForUpdate({ quiet: true }), 4000);
    return () => clearTimeout(timer);
  }, [client]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const state = useApp.getState();
      const code = event.code;
      const shift = event.shiftKey;
      // The browser's own Ctrl+N/T/W and the rest belong to the app here.
      switch (code) {
        case "KeyN":
          if (!shift) {
            event.preventDefault();
            state.newChat();
          }
          break;
        case "KeyO":
          event.preventDefault();
          void pickFolder(t("app.openProject"), t("home.pickProject")).then((path) => (path ? state.openProject(path) : undefined));
          break;
        case "KeyK":
          event.preventDefault();
          state.setPaletteOpen(!state.paletteOpen);
          break;
        case "Comma":
          event.preventDefault();
          state.setSettingsOpen(!state.settingsOpen);
          break;
        case "KeyB":
          event.preventDefault();
          void state.setSettings({ sidebarCollapsed: !state.settings.sidebarCollapsed });
          break;
        case "BracketLeft":
          event.preventDefault();
          if (shift) state.stepSession(-1);
          else state.navigateBack();
          break;
        case "BracketRight":
          event.preventDefault();
          if (shift) state.stepSession(1);
          else state.navigateForward();
          break;
        case "Period":
          event.preventDefault();
          void state.setFilePanel(!state.filePanel.open);
          break;
        case "KeyM":
          if (shift) {
            event.preventDefault();
            useApp.setState({ pickerRequest: "mode" });
          }
          break;
        case "KeyI":
          event.preventDefault();
          useApp.setState({ pickerRequest: "model" });
          break;
        case "Slash":
          event.preventDefault();
          state.setShortcutsOpen(!state.shortcutsOpen);
          break;
        case "End":
          event.preventDefault();
          window.dispatchEvent(new Event(JUMP_TO_BOTTOM));
          break;
        default:
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!client) {
    if (booting) return <LoadingScreen />;
    return (
      <>
        <ConnectScreen error={bootError} />
        <Toasts />
      </>
    );
  }

  // Without a key there is nothing to run; the sign-in screen takes over.
  if (signedIn === false) {
    return (
      <>
        <SignInScreen />
        <Toasts />
      </>
    );
  }

  return (
    <div className="flex h-full bg-bg text-fg">
      {!sidebarCollapsed && (
        <aside className="w-[264px] shrink-0">
          <Sidebar />
        </aside>
      )}
      <SessionView />
      <CommandPalette />
      <ShortcutsOverlay />
      <SettingsDialog />
      <TrustDialog />
      <ConfirmDialog />
      <ImageViewer />
      <Toasts />
    </div>
  );
}
