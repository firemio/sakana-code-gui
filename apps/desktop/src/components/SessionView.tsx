// The main pane: a session's transcript and composer, or the start screen
// for a session that does not exist yet, with the workspace files beside.

import { useEffect, useState } from "react";
import { FolderOpen, GitFork, PanelRight, MoreHorizontal, Pencil } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { basename, t } from "../i18n";
import { pickFolder } from "../platform";
import { useApp } from "../store";
import { Dropdown, IconButton, MenuItem, MenuSeparator, Spinner } from "../ui";
import { Composer } from "./Composer";
import { FilePanel } from "./FilePanel";
import { Transcript } from "./Transcript";

const selectSession = (state: Pick<ReturnType<typeof useApp.getState>, "active" | "sessions">) => {
  const active = state.active;
  return active?.kind === "session" ? state.sessions[active.id] : undefined;
};

const selectEntry = (state: Pick<ReturnType<typeof useApp.getState>, "active" | "entries">) => {
  const active = state.active;
  const id = active?.kind === "session" ? active.id : null;
  return id ? state.entries.find((entry) => entry.id === id) : undefined;
};

/** The session's title: the name it was given, else the title module's, else its first prompt. */
function titleOf(id: string): string {
  const { sessions, entries } = useApp.getState();
  const session = sessions[id];
  const entry = entries.find((e) => e.id === id);
  return session?.title || entry?.title || t("sidebar.untitled");
}

export function SessionView() {
  const { active, connection } = useApp(
    useShallow((state) => ({ active: state.active, connection: state.connection })),
  );
  const session = useApp((state) => selectSession(state));
  const entry = useApp((state) => selectEntry(state));
  const filePanelOpen = useApp((state) => state.filePanel.open);
  const setFilePanel = useApp((state) => state.setFilePanel);
  const scratch = useApp((state) => state.appInfo?.scratch_workspace);

  const isDraft = active?.kind === "draft";
  const project = isDraft ? active.project : (session?.project ?? entry?.project ?? "");
  const projectName = basename(project);
  const projectInfo = useApp((state) => state.projects.find((p) => p.path === project));
  const isChat = !!scratch && project === scratch;
  const title = active?.kind === "session" ? titleOf(active.id) : isChat ? t("app.newChat") : t("sidebar.newSession");

  // A closed session stays readable; its composer is replaced by a way back.
  const closed = session?.status === "closed";

  // The window's title follows what is on screen, as the taskbar shows it.
  useEffect(() => {
    document.title = active?.kind === "session" ? `${title} · Sakana Code` : "Sakana Code";
  }, [title, active?.kind]);

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        {active?.kind === "session" && (
          <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
            <TitleEditor sessionId={active.id} title={title} />
            {session?.status === "running" ? (
              <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted">
                <Spinner className="h-3 w-3" /> {t("session.running")}
              </span>
            ) : closed ? (
              <span className="shrink-0 text-[12px] text-faint">{t("session.closed")}</span>
            ) : session ? (
              <span className="shrink-0 text-[12px] text-faint">{t("session.idle")}</span>
            ) : null}
            {!isChat && project && (
              <span className="hidden min-w-0 items-center gap-1.5 truncate text-[12px] text-muted lg:flex">
                <span className="truncate font-mono">{projectName}</span>
                {projectInfo?.branch && <span className="shrink-0 rounded-md bg-inset px-1.5 py-0.5 font-mono text-[11px]">{projectInfo.branch}</span>}
              </span>
            )}
            <div className="flex-1" />
            {connection !== "open" && (
              <span className="flex items-center gap-1.5 text-[12px] text-warning">
                <Spinner className="h-3 w-3" /> {t("connect.disconnected")}
              </span>
            )}
            <IconButton label={t("menu.fork")} onClick={() => void useApp.getState().fork(active.id)} disabled={closed || !session}>
              <GitFork className="h-4 w-4" />
            </IconButton>
            {!isChat && (
              <IconButton label={t("menu.toggleFiles")} onClick={() => void setFilePanel(!filePanelOpen)} active={filePanelOpen}>
                <PanelRight className="h-4 w-4" />
              </IconButton>
            )}
            <Dropdown
              trigger={({ toggle }) => (
                <IconButton label={t("session.more")} onClick={toggle}>
                  <MoreHorizontal className="h-4 w-4" />
                </IconButton>
              )}
            >
              {(close) => (
                <>
                  <MenuItem
                    icon={<Pencil />}
                    onSelect={() => {
                      close();
                      useApp.setState({ renaming: active.id });
                    }}
                  >
                    {t("menu.rename")}
                  </MenuItem>
                  <MenuItem onSelect={() => { close(); void useApp.getState().compact(active.id); }}>{t("menu.compact")}</MenuItem>
                  <MenuItem
                    onSelect={() => {
                      close();
                      void useApp.getState().closeSession(active.id);
                    }}
                  >
                    {t("session.close")}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem
                    icon={<FolderOpen />}
                    onSelect={() => {
                      close();
                      const client = useApp.getState().client;
                      const path = session?.info?.transcript_path;
                      if (client && path) void client.call("app.reveal_path", { path }).catch(() => undefined);
                    }}
                  >
                    {t("sidebar.reveal")}
                  </MenuItem>
                  <MenuItem
                    danger
                    onSelect={() => {
                      close();
                      useApp.setState({
                        confirm: {
                          title: t("confirm.delete.title"),
                          body: t("confirm.delete.body", { name: titleOf(active.id) }),
                          confirmLabel: t("confirm.delete.ok"),
                          danger: true,
                          run: () => void useApp.getState().deleteSession(active.id),
                        },
                      });
                    }}
                  >
                    {t("sidebar.delete")}
                  </MenuItem>
                </>
              )}
            </Dropdown>
          </header>
        )}
        {active?.kind === "session" && !session ? (
          <MissingSession id={active.id} />
        ) : isDraft || active === null ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <div className="flex flex-1 flex-col items-center justify-center px-6 pb-10">
              <div className="mb-6 text-center">
                <h2 className="text-[26px] font-semibold tracking-tight">{t("home.greeting")}</h2>
                <p className="mt-1.5 text-[13.5px] text-muted">{t("home.hint")}</p>
              </div>
              <div className="w-full max-w-[820px]">
                {active?.kind === "draft" ? (
                  <Composer key={`draft-${active.project}`} />
                ) : (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => void useApp.getState().newChat()}
                      className="rounded-xl bg-accent px-4 py-2 text-[13.5px] font-medium text-on-accent transition-colors hover:bg-accent-hover"
                    >
                      {t("app.newChat")}
                    </button>
                  </div>
                )}
                <ProjectChips current={project} />
              </div>
            </div>
          </div>
        ) : (
          <>
            <Transcript session={session as NonNullable<typeof session>} />
            {closed ? (
              <div className="flex shrink-0 items-center justify-center gap-3 border-t border-border px-5 py-4 text-[13px] text-muted">
                <span>{t("session.closed")}</span>
                <button
                  type="button"
                  onClick={() => void useApp.getState().openSession(project, active?.kind === "session" ? active.id : undefined)}
                  className="rounded-lg border border-border px-2.5 py-1 text-[12.5px] font-medium text-fg transition-colors hover:bg-hover"
                >
                  {t("session.reopen")}
                </button>
              </div>
            ) : (
              <Composer key={active?.kind === "session" ? active.id : "none"} />
            )}
          </>
        )}
      </div>
      {filePanelOpen && !isChat && active?.kind === "session" && session && (
        <aside className="flex w-[42%] min-w-[320px] max-w-[760px] shrink-0 flex-col border-l border-border">
          <FilePanel project={project} />
        </aside>
      )}
    </div>
  );
}

/** The title in the header; click to rename. */
function TitleEditor({ sessionId, title }: { sessionId: string; title: string }) {
  const renaming = useApp((state) => state.renaming === sessionId);
  const renameSession = useApp((state) => state.renameSession);
  const [value, setValue] = useState(title);
  useEffect(() => setValue(title), [title]);
  if (!renaming) {
    return (
      <button
        type="button"
        onClick={() => useApp.setState({ renaming: sessionId })}
        title={t("session.rename")}
        className="group flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-[14px] font-semibold hover:bg-hover"
      >
        <span className="truncate">{title}</span>
        <Pencil className="h-3 w-3 shrink-0 text-faint opacity-0 group-hover:opacity-100" />
      </button>
    );
  }
  return (
    <form
      className="min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        useApp.setState({ renaming: null });
        if (value.trim() !== title) void renameSession(sessionId, value.trim());
      }}
    >
      <input
        autoFocus
        value={value}
        placeholder={t("session.namePlaceholder")}
        onChange={(event) => setValue(event.target.value)}
        onBlur={() => {
          useApp.setState({ renaming: null });
          if (value.trim() !== title) void renameSession(sessionId, value.trim());
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setValue(title);
            useApp.setState({ renaming: null });
          }
        }}
        className="w-[320px] max-w-full rounded-md border border-border-strong bg-raised px-2 py-0.5 text-[14px] font-semibold outline-none"
      />
    </form>
  );
}

/** The projects a draft can start in, to switch without leaving the composer. */
function ProjectChips({ current }: { current: string }) {
  const projects = useApp((state) => state.projects);
  const scratch = useApp((state) => state.appInfo?.scratch_workspace);
  const startDraft = useApp((state) => state.startDraft);
  const openProject = useApp((state) => state.openProject);
  return (
    <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[12.5px]">
      <button
        type="button"
        onClick={() => void startDraft(scratch ?? current)}
        disabled={!scratch}
        className={`rounded-full border px-3 py-1 transition-colors disabled:opacity-50 ${current === scratch ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:bg-hover"}`}
      >
        {t("app.newChat")}
      </button>
      {projects
        .filter((project) => project.path !== scratch)
        .slice(0, 6)
        .map((project) => (
          <button
            key={project.path}
            type="button"
            title={project.path}
            onClick={() => void startDraft(project.path)}
            className={`flex max-w-[220px] items-center gap-1.5 rounded-full border px-3 py-1 transition-colors ${
              current === project.path ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:bg-hover"
            }`}
          >
            <FolderOpen className="h-3 w-3 shrink-0" />
            <span className="truncate">{project.name}</span>
            {project.branch && <span className="truncate font-mono text-[11px] opacity-70">{project.branch}</span>}
          </button>
        ))}
      <button
        type="button"
        onClick={() => void pickFolder(t("app.openProject"), t("home.pickProject")).then((path) => (path ? openProject(path) : undefined))}
        className="rounded-full border border-dashed border-border-strong px-3 py-1 text-muted transition-colors hover:bg-hover hover:text-fg"
      >
        + {t("home.pickProject")}
      </button>
    </div>
  );
}

/** A session that is listed but not open yet, or one that no longer exists. */
function MissingSession({ id }: { id: string }) {
  const listed = useApp((state) => state.entries.some((entry) => entry.id === id));
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-muted">
      {listed ? (
        <>
          <Spinner />
          {t("files.loading")}
        </>
      ) : (
        <>
          <span>{t("session.missing")}</span>
          <button
            type="button"
            onClick={() => void useApp.getState().newChat()}
            className="rounded-lg border border-border px-2.5 py-1 text-[12.5px] font-medium text-fg transition-colors hover:bg-hover"
          >
            {t("app.newChat")}
          </button>
        </>
      )}
    </div>
  );
}
