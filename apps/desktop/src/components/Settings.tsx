// The settings dialog: general preferences, the account, the tools and
// sandbox, the system report, and about.

import { useEffect, useState } from "react";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import type { Usage } from "@sakana-gui/protocol";

import { formatTime, t } from "../i18n";
import { openExternal } from "../platform";
import { useApp, type SettingsTab } from "../store";
import { RELEASES_URL } from "../update";
import { WaitingForBrowser } from "./Overlays";
import { Button, Modal, Row, Segmented, Switch } from "../ui";

const TABS: { id: SettingsTab; label: "settings.general" | "settings.account" | "settings.tools" | "settings.system" | "settings.about" }[] = [
  { id: "general", label: "settings.general" },
  { id: "account", label: "settings.account" },
  { id: "tools", label: "settings.tools" },
  { id: "system", label: "settings.system" },
  { id: "about", label: "settings.about" },
];

const UPGRADE_URL = "https://github.com/SakanaAI/SakanaCode";
const CONSOLE_URL = "https://console.sakana.ai";

export function SettingsDialog() {
  const { open, tab, setSettingsOpen } = useApp(
    useShallow((state) => ({ open: state.settingsOpen, tab: state.settingsTab, setSettingsOpen: state.setSettingsOpen })),
  );
  if (!open) return null;
  return (
    <Modal title={t("settings.title")} onClose={() => setSettingsOpen(false)} width="max-w-3xl">
      <div className="flex min-h-[440px] gap-6">
        <nav className="flex w-[150px] shrink-0 flex-col gap-0.5">
          {TABS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => setSettingsOpen(true, entry.id)}
              className={`rounded-lg px-3 py-1.5 text-left text-[13px] transition-colors ${
                tab === entry.id ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover hover:text-fg"
              }`}
            >
              {t(entry.label)}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1">
          {tab === "general" && <General />}
          {tab === "account" && <Account />}
          {tab === "tools" && <Tools />}
          {tab === "system" && <System />}
          {tab === "about" && <About />}
        </div>
      </div>
    </Modal>
  );
}

function General() {
  const { settings, setSettings } = useApp(
    useShallow((state) => ({ settings: state.settings, setSettings: state.setSettings })),
  );
  const [engine, setEngine] = useState(settings.defaultEngine ?? "");
  useEffect(() => setEngine(settings.defaultEngine ?? ""), [settings.defaultEngine]);
  const saveEngine = () => {
    const value = engine.trim();
    void setSettings({ defaultEngine: value && value !== "builtin" ? value : null });
  };
  return (
    <div className="divide-y divide-border">
      <Row label={t("settings.theme")}>
        <Segmented
          value={settings.theme}
          onChange={(theme) => void setSettings({ theme })}
          options={[
            { value: "system", label: t("settings.theme.system") },
            { value: "light", label: t("settings.theme.light") },
            { value: "dark", label: t("settings.theme.dark") },
          ]}
        />
      </Row>
      <Row label={t("settings.language")}>
        <Segmented
          value={settings.language}
          onChange={(language) => void setSettings({ language })}
          options={[
            { value: "ja", label: "日本語" },
            { value: "en", label: "English" },
          ]}
        />
      </Row>
      <Row label={t("settings.enterKey")} hint={t("settings.enterKey.hint")}>
        <Switch checked={settings.enterSends} onChange={(enterSends) => void setSettings({ enterSends })} label={t("settings.enterKey")} />
      </Row>
      <Row label={t("settings.sidebar")} hint={t("settings.sidebar.hint")}>
        <Switch checked={settings.sidebarCollapsed} onChange={(sidebarCollapsed) => void setSettings({ sidebarCollapsed })} label={t("settings.sidebar")} />
      </Row>
      <Row label={t("settings.defaultEngine")} hint={t("settings.defaultEngine.hint")}>
        <input
          value={engine}
          spellCheck={false}
          placeholder="builtin"
          onChange={(event) => setEngine(event.target.value)}
          onBlur={saveEngine}
          onKeyDown={(event) => {
            if (event.key === "Enter") saveEngine();
          }}
          className="w-[280px] rounded-lg border border-border bg-inset px-2 py-1 font-mono text-[12.5px] outline-none focus:border-border-strong"
        />
      </Row>
    </div>
  );
}

function Account() {
  const { auth, login, startBrowserLogin, cancelLogin, setApiKey, logout } = useApp(
    useShallow((state) => ({
      auth: state.auth,
      login: state.login,
      startBrowserLogin: state.startBrowserLogin,
      cancelLogin: state.cancelLogin,
      setApiKey: state.setApiKey,
      logout: state.logout,
    })),
  );
  const [key, setKey] = useState("");
  const [pasting, setPasting] = useState(false);
  const [usage, setUsage] = useState<Usage | null>(null);
  const signedIn = auth?.signed_in ?? false;

  const refreshUsage = async () => {
    const client = useApp.getState().client;
    if (!client || !useApp.getState().auth?.signed_in) return;
    try {
      setUsage(await client.call("auth.usage"));
    } catch {
      setUsage(null);
    }
  };
  useEffect(() => {
    void refreshUsage();
  }, [signedIn]);

  const via = auth?.key_source === "env" ? t("signedIn.env") : t("signedIn.store");
  const saveKey = async () => {
    const trimmed = key.trim();
    if (!trimmed) return;
    await setApiKey(trimmed);
    setKey("");
    setPasting(false);
  };

  return (
    <div className="divide-y divide-border">
      <Row label={signedIn ? t("settings.signedIn") : t("settings.signIn")} hint={signedIn ? t("signedIn.via", { source: via }) : t("signin.body")}>
        {signedIn && (
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setPasting((value) => !value)}>
              {t("settings.changeKey")}
            </Button>
            <Button onClick={() => void logout()}>{t("settings.signOut")}</Button>
          </div>
        )}
      </Row>
      <WaitingForBrowser
        pasteInstead={() => {
          cancelLogin();
          setPasting(true);
        }}
      />
      {!login && pasting && (
        <form
          className="flex flex-wrap items-center gap-2 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            void saveKey();
          }}
        >
          <input
            autoFocus
            value={key}
            onChange={(event) => setKey(event.target.value)}
            placeholder={t("signin.keyPlaceholder")}
            spellCheck={false}
            className="w-[280px] rounded-lg border border-border bg-inset px-2.5 py-1.5 font-mono text-[12.5px] outline-none focus:border-border-strong"
          />
          <Button variant="primary" type="submit" disabled={!key.trim()}>
            {t("signin.save")}
          </Button>
          <Button variant="ghost" onClick={() => setPasting(false)}>
            {t("signin.cancel")}
          </Button>
          <a
            href={CONSOLE_URL}
            onClick={(event) => {
              event.preventDefault();
              void openExternal(CONSOLE_URL);
            }}
            className="text-xs text-accent underline"
          >
            {t("signin.getkey")}
          </a>
        </form>
      )}
      {!login && !pasting && !signedIn && (
        <div className="flex items-center gap-2 py-4">
          <Button variant="primary" onClick={() => void startBrowserLogin()}>
            {t("signin.browser")}
          </Button>
          <Button onClick={() => setPasting(true)}>{t("signin.paste")}</Button>
        </div>
      )}
      {signedIn && (
        <div className="py-4">
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13.5px] font-medium">{t("settings.usage")}</span>
            <Button variant="ghost" onClick={() => void refreshUsage()}>
              <RefreshCw className="h-3.5 w-3.5" /> {t("settings.usage.refresh")}
            </Button>
          </div>
          {usage?.window_usage || usage?.weekly_usage ? (
            <div className="space-y-3">
              {usage.window_usage && <Meter label={t("settings.usage.window")} percent={usage.window_usage.usage_percent} resets={usage.window_usage.reset_at} />}
              {usage.weekly_usage && <Meter label={t("settings.usage.week")} percent={usage.weekly_usage.usage_percent} resets={usage.weekly_usage.reset_at} />}
            </div>
          ) : (
            <div className="text-[13px] text-muted">{usage ? t("settings.usage.unavailable") : t("files.loading")}</div>
          )}
          {usage?.pay_as_you_go && (
            <div className="mt-3 flex items-center justify-between border-t border-border pt-3 text-[13px]">
              <span className="text-muted">{t("settings.usage.balance")}</span>
              <span className="font-mono">${(usage.pay_as_you_go.available_amount_micro_usd / 1_000_000).toFixed(2)}</span>
            </div>
          )}
        </div>
      )}
      {auth?.key_source === "env" && <div className="pt-3 text-xs text-muted">{t("signin.envKey")}</div>}
      <Row label={t("settings.baseurl")} hint={signedIn ? undefined : t("settings.baseurl.hint")}>
        <span className="max-w-[320px] truncate font-mono text-[12px] text-muted">{auth?.base_url || "—"}</span>
      </Row>
    </div>
  );
}

function Meter({ label, percent, resets }: { label: string; percent: number; resets: string | null }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between text-[13px]">
        <span className="text-muted">{label}</span>
        <span className="font-mono">{percent.toFixed(1)}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-inset">
        <div
          className={`h-full rounded-full transition-[width] duration-300 ${percent >= 90 ? "bg-danger" : percent >= 70 ? "bg-warning" : "bg-accent"}`}
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
      {resets && <div className="mt-1 text-[11.5px] text-faint">{t("settings.usage.resets", { when: formatTime(resets) })}</div>}
    </div>
  );
}

function Tools() {
  const system = useApp((state) => state.system);
  const sandbox = system?.sandbox;
  return (
    <div className="divide-y divide-border">
      <Row
        label={t("settings.sandbox")}
        hint={sandbox?.enforced && sandbox.backend ? t("settings.sandbox.ok", { backend: sandbox.backend }) : t("settings.sandbox.none")}
      >
        <span className={`rounded-md px-2 py-0.5 text-[12px] font-medium ${sandbox?.enforced ? "bg-success-soft text-success" : "bg-warning-soft text-warning"}`}>
          {sandbox?.enforced ? (sandbox.backend ?? "ok") : t("settings.sandbox.off")}
        </span>
      </Row>
      {!sandbox?.enforced && sandbox?.error && (
        <div className="py-2 font-mono text-[11.5px] text-faint">{sandbox.error}</div>
      )}
      {sandbox?.warning && <div className="py-3 text-[13px] leading-relaxed text-warning">{sandbox.warning}</div>}
      <div className="py-4">
        <div className="mb-2 text-[13.5px] font-medium">{t("settings.middleware")}</div>
        {system?.middleware_disabled_by_env && <div className="mb-2 text-xs text-warning">{t("settings.middleware.disabled")}</div>}
        <div className="space-y-1">
          {(system?.middleware ?? []).map((module) => (
            <div key={module.id} className="flex items-start gap-3 rounded-lg px-2 py-1.5 hover:bg-hover">
              <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${module.enabled ? "bg-success" : "bg-danger"}`} />
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[12.5px]">{module.id}</div>
                {module.description && <div className="text-xs text-muted">{module.description}</div>}
                {module.error && <div className="mt-0.5 font-mono text-[11.5px] text-danger">{module.error.code}: {module.error.message}</div>}
              </div>
            </div>
          ))}
          {system && system.middleware.length === 0 && <div className="px-2 text-[13px] text-muted">{t("settings.middleware.none")}</div>}
          {!system && <div className="px-2 text-[13px] text-muted">{t("files.loading")}</div>}
        </div>
      </div>
    </div>
  );
}

/** Where this version stands against the latest release, and the way there. */
function UpdateControl() {
  const { update, checkForUpdate, installUpdate } = useApp(
    useShallow((state) => ({ update: state.update, checkForUpdate: state.checkForUpdate, installUpdate: state.installUpdate })),
  );
  const busy = update.state === "checking" || update.state === "downloading" || update.state === "installing";
  const status = (() => {
    switch (update.state) {
      case "idle":
        return null;
      case "checking":
        return t("update.checking");
      case "current":
        return t("update.current");
      case "available":
        return t("update.available", { version: update.version });
      case "downloading":
        return update.total
          ? t("update.downloadingAt", { percent: Math.min(100, Math.round((update.received / update.total) * 100)) })
          : t("update.downloading");
      case "installing":
        return t("update.installing");
      case "unsupported":
        return t("update.unsupported");
      case "failed":
        return update.message;
    }
  })();
  const releasePage = (
    <a
      href={RELEASES_URL}
      onClick={(event) => {
        event.preventDefault();
        void openExternal(RELEASES_URL).catch(() => undefined);
      }}
      className="text-accent underline"
    >
      {t("update.releasePage")}
    </a>
  );
  // An update in hand keeps its button: taken again if taking it failed.
  const inHand = update.state === "available" || update.state === "downloading" || update.state === "installing";
  return (
    <Row label={t("update.title")} hint={status}>
      <div className="flex items-center gap-4">
        {update.state === "unsupported" ? (
          releasePage
        ) : (
          <>
            {inHand ? (
              <Button variant="primary" disabled={busy} onClick={() => void installUpdate()}>
                {t("update.install")}
              </Button>
            ) : (
              <Button disabled={busy} onClick={() => void checkForUpdate()}>
                {update.state === "checking" ? t("update.checking") : t("update.check")}
              </Button>
            )}
            {/* Where looking failed, the page may still have it. */}
            {update.state === "failed" && releasePage}
          </>
        )}
      </div>
    </Row>
  );
}

function System() {
  const { appInfo, system } = useApp(
    useShallow((state) => ({ appInfo: state.appInfo, system: state.system })),
  );
  const [logs, setLogs] = useState<string[]>([]);
  const [logPath, setLogPath] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    useApp.getState()
      .client?.call("app.logs", { lines: 200 })
      .then((result) => {
        if (cancelled) return;
        setLogs(result.lines);
        setLogPath(result.path);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);
  const path = (label: string, value: string | null | undefined) => (
    <div className="flex items-baseline gap-3 py-1">
      <span className="w-[150px] shrink-0 text-[12.5px] text-muted">{label}</span>
      <span className="min-w-0 break-all font-mono text-[12px]">{value ?? "—"}</span>
    </div>
  );
  return (
    <div className="space-y-5">
      <div>
        <div className="mb-2 text-[13.5px] font-medium">{t("settings.versions")}</div>
        <div className="font-mono text-[12.5px] leading-relaxed text-muted">
          <div>sakana-code-gui {appInfo?.version ?? "—"}</div>
          <div>sakanacode-core {appInfo?.core_version ?? "—"}</div>
          <div>
            {appInfo?.platform ?? "—"}/{appInfo?.arch ?? "—"} · {system?.provider ?? "—"}
          </div>
        </div>
      </div>
      <UpdateControl />
      <div>
        <div className="mb-2 text-[13.5px] font-medium">{t("settings.paths")}</div>
        {path(t("settings.home"), appInfo?.sakana_home)}
        {path(t("settings.sessions"), appInfo?.session_store)}
        {path(t("settings.scratch"), appInfo?.scratch_workspace)}
        {path(t("settings.log"), logPath)}
      </div>
      <div>
        <div className="mb-2 text-[13.5px] font-medium">{t("settings.logs")}</div>
        <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-inset p-2 font-mono text-[11px] leading-relaxed text-muted">
          {logs.join("\n") || "—"}
        </pre>
      </div>
    </div>
  );
}

function About() {
  return (
    <div className="space-y-3 text-[13.5px] leading-relaxed text-muted">
      <p>{t("settings.about.body")}</p>
      <p>{t("settings.about.windows")}</p>
      <p>
        <a
          href={UPGRADE_URL}
          onClick={(event) => {
            event.preventDefault();
            void openExternal(UPGRADE_URL);
          }}
          className="inline-flex items-center gap-1 text-accent underline"
        >
          {t("settings.about.upstream")} <ExternalLink className="h-3 w-3" />
        </a>
      </p>
      <p className="text-xs text-faint">{t("app.unofficial")}</p>
    </div>
  );
}
