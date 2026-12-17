// The workspace beside the chat: a file tree, and open files in tabs.

import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, File, FileCode2, Folder, FolderOpen, Image as ImageIcon, X } from "lucide-react";
import type { DirEntry, FileContent } from "@sakana-gui/protocol";
import { shownPath } from "@sakana-gui/protocol";

import { formatSize, t } from "../i18n";
import { useShallow } from "zustand/react/shallow";
import { useApp } from "../store";
import { highlightText } from "./Markdown";
import { IconButton } from "../ui";

export function FilePanel({ project }: { project: string }) {
  const { tabs, active, openFile, closeFile } = useApp(
    useShallow((state) => ({
      tabs: state.filePanel.tabs,
      active: state.filePanel.active,
      openFile: state.openFile,
      closeFile: state.closeFile,
    })),
  );
  const [showTree, setShowTree] = useState(true);
  const current = active ?? tabs.at(-1)?.path ?? null;
  return (
    <div className="@container flex h-full min-w-0">
      {/* The tree only when there is room for it beside a readable file. */}
      {showTree && (
        <div className="hidden w-[200px] shrink-0 flex-col border-r border-border @[540px]:flex">
          <div className="flex h-9 items-center gap-1 border-b border-border px-2">
            <span className="flex-1 truncate px-1 text-[12px] font-medium">{t("files.title")}</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto py-1">
            <Tree root={project} onOpen={(path) => void openFile(path)} />
          </div>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-9 items-center gap-1 border-b border-border pl-1 pr-1.5">
          <IconButton label={t("files.title")} size="sm" onClick={() => setShowTree((value) => !value)} active={showTree}>
            <FolderOpen className="h-3.5 w-3.5" />
          </IconButton>
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
            {tabs.length === 0 && <span className="px-2 text-[12px] text-faint">{t("files.empty")}</span>}
            {tabs.map((tab) => {
              const short = tab.path.slice(project.length + 1).split(/[\\/]/).filter(Boolean);
              const label = short.at(-1) ?? tab.path;
              const dir = short.length > 1 ? short.slice(0, -1).join("/") : "";
              return (
                <button
                  key={tab.path}
                  type="button"
                  onClick={() => void openFile(tab.path)}
                  title={tab.path}
                  className={`group/tab flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] transition-colors ${
                    tab.path === current ? "bg-hover text-fg" : "text-muted hover:bg-hover"
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5 shrink-0 text-faint" />
                  <span className="max-w-[160px] truncate">{label}</span>
                  {dir && <span className="hidden max-w-[90px] truncate text-[11px] text-faint xl:inline">{dir}</span>}
                  <span
                    role="button"
                    tabIndex={-1}
                    className="ml-0.5 hidden rounded p-0.5 text-faint hover:bg-active hover:text-fg group-hover/tab:inline-block"
                    onClick={(event) => {
                      event.stopPropagation();
                      void closeFile(tab.path);
                    }}
                  >
                    <X className="h-3 w-3" />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="min-h-0 flex-1">{current ? <Viewer path={current} project={project} /> : <div className="flex h-full items-center justify-center text-[13px] text-faint">{t("files.empty")}</div>}</div>
      </div>
    </div>
  );
}

/** One directory's children, loaded when first opened. */
function Tree({ root, onOpen }: { root: string; onOpen: (path: string) => void }) {
  return (
    <div className="px-1">
      <Dir path={root} name={root.split(/[\\/]/).filter(Boolean).at(-1) ?? root} depth={0} onOpen={onOpen} defaultOpen />
    </div>
  );
}

function Dir({
  path,
  name,
  depth,
  onOpen,
  defaultOpen = false,
}: {
  path: string;
  name: string;
  depth: number;
  onOpen: (path: string) => void;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [entries, setEntries] = useState<DirEntry[] | null>(null);
  useEffect(() => {
    if (!open || entries) return;
    const client = useApp.getState().client;
    client
      ?.call("fs.list_dir", { path })
      .then(setEntries)
      .catch(() => setEntries([]));
  }, [open, entries, path]);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-1 rounded px-1 py-[3px] text-left text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg"
        style={{ paddingLeft: 4 + depth * 12 }}
        title={path}
      >
        {open ? <ChevronDown className="h-3 w-3 shrink-0 text-faint" /> : <ChevronRight className="h-3 w-3 shrink-0 text-faint" />}
        {open ? <FolderOpen className="h-3.5 w-3.5 shrink-0 text-faint" /> : <Folder className="h-3.5 w-3.5 shrink-0 text-faint" />}
        <span className="truncate">{name}</span>
      </button>
      {open && entries && (
        <div>
          {entries.map((entry) =>
            entry.is_dir ? (
              <Dir key={entry.path} path={entry.path} name={entry.name} depth={depth + 1} onOpen={onOpen} />
            ) : (
              <button
                key={entry.path}
                type="button"
                onClick={() => onOpen(entry.path)}
                className="flex w-full items-center gap-1 rounded px-1 py-[3px] text-left text-[12.5px] text-muted transition-colors hover:bg-hover hover:text-fg"
                style={{ paddingLeft: 19 + depth * 12 }}
                title={`${entry.name}${entry.size != null ? ` · ${formatSize(entry.size)}` : ""}`}
              >
                <File className="h-3.5 w-3.5 shrink-0 text-faint" />
                <span className="truncate">{entry.name}</span>
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}

/** A file's contents: code highlighted, an image shown, the rest described. */
function Viewer({ path, project }: { path: string; project: string }) {
  const [content, setContent] = useState<FileContent | null>(null);
  const [html, setHtml] = useState<string | null>(null);
  // Why the file could not be read, with the runtime's own words for it.
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setHtml(null);
    setFailure(null);
    const client = useApp.getState().client;
    if (!client) return;
    client
      .call("fs.read_file", { path })
      .then(async (file) => {
        if (cancelled) return;
        setContent(file);
        // Highlighting is a nicety: if it fails, the text still shows.
        if (file.text !== null) setHtml(await highlightText(file.text.replace(/\r\n/g, "\n"), path));
      })
      .catch((cause: unknown) => {
        if (!cancelled) setFailure(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      cancelled = true;
    };
  }, [path]);
  if (failure) {
    return (
      <div className="flex h-full items-center justify-center gap-1 px-6 text-center text-[13px] text-faint">
        {t("files.unreadable")}
        <span className="text-muted">({failure})</span>
      </div>
    );
  }
  if (!content) {
    return <div className="flex h-full items-center justify-center text-[13px] text-faint">{t("files.loading")}</div>;
  }
  // Named as the project spells it: the folder quiet, the file itself clear.
  const shown = shownPath(path, project);
  const cut = shown.lastIndexOf("/");
  const dir = cut > 0 ? shown.slice(0, cut) : "";
  const name = shown.slice(cut + 1);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-1 font-mono text-[11.5px]" title={path}>
        <span className="min-w-0 truncate">
          {dir && <span className="text-faint">{dir}/</span>}
          <span className="text-muted">{name}</span>
        </span>
        <span className="shrink-0 text-faint">{formatSize(content.size)}</span>
        {content.truncated && <span className="shrink-0 text-warning">{t("files.tooLarge")}</span>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {content.data_url ? (
          <div className="flex items-start justify-center p-4">
            <img src={content.data_url} alt={path} className="max-w-full rounded-lg" />
          </div>
        ) : content.binary ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-[13px] text-faint">
            <ImageIcon className="h-5 w-5" />
            {t("files.binary", { size: formatSize(content.size) })}
          </div>
        ) : html ? (
          // Wrapped to the panel's width: a viewer is for reading, not for wide lines.
          <div className="codeblock lined rounded-none border-0 [&_pre]:whitespace-pre-wrap [&_pre]:break-words [&_pre]:p-0" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <pre className="px-3 py-2 font-mono text-[12.3px] leading-[1.55]">{content.text}</pre>
        )}
      </div>
    </div>
  );
}
