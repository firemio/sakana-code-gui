// The sidebar: every project with its sessions, and the ad-hoc chats.

import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, ExternalLink, FilePlus2, Fish, FolderOpen, GitFork, MoreHorizontal, Pencil, Search, Settings, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import type { ProjectInfo, SessionEntry } from "@sakana-gui/protocol";

import { basename, relativeTime, t } from "../i18n";
import { pickFolder } from "../platform";
import { useApp } from "../store";
import { Dropdown, IconButton, MenuItem, MenuSeparator, Spinner } from "../ui";

export function Sidebar() {
  const { projects, entries, active, scratch } = useApp(
    useShallow((state) => ({
      projects: state.projects,
      entries: state.entries,
      active: state.active,
      scratch: state.appInfo?.scratch_workspace ?? null,
    })),
  );
  const showSession = useApp((state) => state.showSession);
  const startDraft = useApp((state) => state.startDraft);
  const newChat = useApp((state) => state.newChat);
  const openProject = useApp((state) => state.openProject);
  const setPaletteOpen = useApp((state) => state.setPaletteOpen);
  const setSettingsOpen = useApp((state) => state.setSettingsOpen);
  const setShortcutsOpen = useApp((state) => state.setShortcutsOpen);

  const groups = useMemo(() => {
    const chats: SessionEntry[] = [];
    const byProject = new Map<string, SessionEntry[]>();
    for (const entry of entries) {
      if (scratch && entry.project === scratch) chats.push(entry);
      else byProject.set(entry.project, [...(byProject.get(entry.project) ?? []), entry]);
    }
    // Recent projects first, in their order; then any project that only has sessions.
    const ordered: ProjectInfo[] = [];
    for (const project of projects) {
      if (scratch && project.path === scratch) continue;
      ordered.push(project);
    }
    for (const path of byProject.keys()) {
      if (!ordered.some((project) => project.path === path)) {
        ordered.push({ path, name: basename(path), exists: true, is_git_repo: false, branch: null, prompt_files: [] });
      }
    }
    return { chats, byProject, ordered };
  }, [entries, projects, scratch]);

  const activeId = active?.kind === "session" ? active.id : null;
  const activeProject = active?.kind === "session" ? (useApp.getState().sessions[active.id]?.project ?? null) : active?.kind === "draft" ? active.project : null;

  return (
    <div className="flex h-full w-full flex-col bg-sidebar">
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <Fish className="h-4 w-4" />
        </div>
        <span className="flex-1 text-[13.5px] font-semibold tracking-tight">{t("app.name")}</span>
        <IconButton label={t("app.newChat")} onClick={() => newChat()} size="sm">
          <FilePlus2 className="h-4 w-4" />
        </IconButton>
        <IconButton
          label={t("app.openProject")}
          size="sm"
          onClick={() =>
            void pickFolder(t("app.openProject"), t("home.pickProject")).then((path) => {
              if (path) void openProject(path);
            })
          }
        >
          <FolderOpen className="h-4 w-4" />
        </IconButton>
      </div>
      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="flex h-8 w-full items-center gap-2 rounded-lg border border-border bg-raised px-2.5 text-[12.5px] text-muted transition-colors hover:border-border-strong"
        >
          <Search className="h-3.5 w-3.5" />
          <span className="flex-1 text-left">{t("app.search")}</span>
          <kbd className="rounded border border-border bg-inset px-1 font-sans text-[10.5px] text-faint">Ctrl K</kbd>
        </button>
      </div>
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <Section title={t("sidebar.projects")}>
          {groups.ordered.length === 0 && <div className="px-2 py-1.5 text-[12px] text-faint">{t("home.noProjects")}</div>}
          {groups.ordered.map((project) => (
            <ProjectGroup
              key={project.path}
              project={project}
              sessions={groups.byProject.get(project.path) ?? []}
              activeId={activeId}
              active={activeProject === project.path}
              onNew={() => startDraft(project.path)}
              onOpen={(id) => void showSession(id)}
            />
          ))}
        </Section>
        <Section title={t("sidebar.chats")}>
          {groups.chats.length === 0 ? (
            <button type="button" onClick={() => newChat()} className="w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] text-muted transition-colors hover:bg-hover">
              {t("sidebar.noSessions")}
            </button>
          ) : (
            groups.chats.map((entry) => <SessionRow key={entry.id} entry={entry} active={entry.id === activeId} onOpen={() => void showSession(entry.id)} />)
          )}
        </Section>
      </nav>
      <div className="flex items-center gap-1 border-t border-border px-2 py-1.5">
        <IconButton label={t("app.shortcuts")} size="sm" onClick={() => setShortcutsOpen(true)}>
          <span className="text-[12px] font-medium">?</span>
        </IconButton>
        <div className="flex-1" />
        <span className="truncate text-[10.5px] text-faint" title={t("app.unofficial")}>
          {t("app.unofficial.short")}
        </span>
        <IconButton label={t("app.settings")} size="sm" onClick={() => setSettingsOpen(true)}>
          <Settings className="h-4 w-4" />
        </IconButton>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-2">
      <h3 className="px-2.5 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-faint">{title}</h3>
      {children}
    </section>
  );
}

function ProjectGroup({
  project,
  sessions,
  activeId,
  active,
  onNew,
  onOpen,
}: {
  project: ProjectInfo;
  sessions: SessionEntry[];
  activeId: string | null;
  active: boolean;
  onNew: () => void;
  onOpen: (id: string) => void;
}) {
  const [open, setOpen] = useState(true);
  const openProject = useApp((state) => state.openProject);
  const removeProject = useApp((state) => state.removeProject);
  const running = sessions.filter((session) => session.status === "running").length;
  return (
    <div>
      <div className={`group/proj flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-hover ${active ? "bg-hover" : ""}`}>
        <button type="button" onClick={() => setOpen((value) => !value)} className="flex min-w-0 flex-1 items-center gap-1 px-1.5 py-1 text-left" title={project.path}>
          {open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-faint" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-faint" />}
          <FolderOpen className={`h-3.5 w-3.5 shrink-0 ${project.exists ? "text-muted" : "text-faint"}`} />
          <span className={`truncate text-[13px] font-medium ${project.exists ? "" : "text-faint line-through"}`}>{project.name}</span>
          {project.branch && <span className="truncate font-mono text-[11px] text-faint">{project.branch}</span>}
          {running > 0 && <Spinner className="ml-auto h-3 w-3 shrink-0" />}
        </button>
        <span className="flex shrink-0 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/proj:opacity-100">
          <IconButton label={t("sidebar.newSession")} size="sm" onClick={onNew}>
            <FilePlus2 className="h-3.5 w-3.5" />
          </IconButton>
          <Dropdown
            trigger={({ toggle }) => (
              <IconButton label={t("session.more")} size="sm" onClick={toggle}>
                <MoreHorizontal className="h-3.5 w-3.5" />
              </IconButton>
            )}
          >
            {(close) => (
              <>
                <MenuItem onSelect={() => { close(); void openProject(project.path); }}>{t("app.openProject")}</MenuItem>
                <MenuItem danger onSelect={() => { close(); void removeProject(project.path); }}>
                  {t("sidebar.removeProject")}
                </MenuItem>
              </>
            )}
          </Dropdown>
        </span>
      </div>
      {open && (
        <div className="ml-3 border-l border-border pl-1.5">
          {sessions.length === 0 ? (
            <button type="button" onClick={onNew} className="w-full rounded-lg px-2 py-1 text-left text-[12px] text-faint transition-colors hover:bg-hover hover:text-fg">
              {t("sidebar.noSessions")}
            </button>
          ) : (
            sessions.map((entry) => <SessionRow key={entry.id} entry={entry} active={entry.id === activeId} onOpen={() => onOpen(entry.id)} />)
          )}
        </div>
      )}
    </div>
  );
}

function SessionRow({ entry, active, onOpen }: { entry: SessionEntry; active: boolean; onOpen: () => void }) {
  const fork = useApp((state) => state.fork);
  const deleteSession = useApp((state) => state.deleteSession);
  const renameSession = useApp((state) => state.renameSession);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(entry.title);
  return (
    <div className={`group/row flex items-center rounded-lg pr-1 transition-colors hover:bg-hover ${active ? "bg-hover" : ""}`}>
      {editing ? (
        <form
          className="min-w-0 flex-1 px-2 py-1"
          onSubmit={(event) => {
            event.preventDefault();
            setEditing(false);
            void renameSession(entry.id, name.trim());
          }}
        >
          <input
            autoFocus
            value={name}
            placeholder={t("session.namePlaceholder")}
            onChange={(event) => setName(event.target.value)}
            onBlur={() => {
              setEditing(false);
              void renameSession(entry.id, name.trim());
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setName(entry.title);
                setEditing(false);
              }
            }}
            className="w-full rounded border border-border-strong bg-raised px-1.5 py-0.5 text-[13px] outline-none"
          />
        </form>
      ) : (
        <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-[5px] text-left" title={entry.title}>
          <span className="shrink-0">
            {entry.status === "running" ? (
              <Spinner className="h-3 w-3" />
            ) : (
              <span className={`block h-1.5 w-1.5 rounded-full ${active ? "bg-accent" : "bg-border-strong"}`} />
            )}
          </span>
          <span className={`min-w-0 flex-1 truncate text-[13px] ${active ? "font-medium" : ""}`}>{entry.title}</span>
          <span className="shrink-0 text-[11px] text-faint">{relativeTime(entry.updated_ms)}</span>
        </button>
      )}
      <span className={`shrink-0 transition-opacity focus-within:opacity-100 group-hover/row:opacity-100 ${editing ? "pointer-events-none opacity-0" : "opacity-0"}`}>
        <Dropdown
          trigger={({ toggle }) => (
            <IconButton label={t("session.more")} size="sm" onClick={toggle}>
              <MoreHorizontal className="h-3.5 w-3.5" />
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuItem
                icon={<Pencil />}
                onSelect={() => {
                  close();
                  setName(entry.title);
                  setEditing(true);
                }}
              >
                {t("sidebar.rename")}
              </MenuItem>
              <MenuItem icon={<GitFork />} onSelect={() => { close(); void fork(entry.id); }}>
                {t("sidebar.fork")}
              </MenuItem>
              <MenuItem
                icon={<ExternalLink />}
                onSelect={() => {
                  close();
                  const client = useApp.getState().client;
                  const session = useApp.getState().sessions[entry.id];
                  const path = session?.info?.transcript_path;
                  if (client && path) void client.call("app.reveal_path", { path }).catch(() => undefined);
                }}
              >
                {t("sidebar.reveal")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                danger
                icon={<Trash2 />}
                onSelect={() => {
                  close();
                  useApp.setState({
                    confirm: {
                      title: t("confirm.delete.title"),
                      body: t("confirm.delete.body", { name: entry.title }),
                      confirmLabel: t("confirm.delete.ok"),
                      danger: true,
                      run: () => void deleteSession(entry.id),
                    },
                  });
                }}
              >
                {t("sidebar.delete")}
              </MenuItem>
            </>
          )}
        </Dropdown>
      </span>
    </div>
  );
}
