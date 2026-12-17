// The conversation: what the user sent, what the model did, in order.
//
// Each user message opens a segment; what answered it follows — the model's
// reasoning, its web searches, its tool calls (grouped into runs), and its
// text — rendered from the reducer's blocks and nothing else.

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowDown,
  Bot,
  Brain,
  Check,
  ChevronRight,
  FileImage,
  FilePen,
  FilePlus2,
  FileText,
  Globe,
  Info,
  Terminal,
  Wrench,
} from "lucide-react";
import {
  describeTool,
  displayText,
  editPreview,
  segments,
  stripPragmas,
  writePreview,
  type AssistantBlock,
  type EditPreview,
  type ErrorBlock,
  type NoticeBlock,
  type ReasoningBlock,
  type SearchBlock,
  type SessionState,
  type ToolBlock,
  type UserBlock,
} from "@sakana-gui/protocol";

import { formatDuration, formatTime, t, type Key } from "../i18n";
import { CopyButton, joinPath, Markdown } from "./Markdown";
import { DiffView } from "./DiffView";
import { Collapse, Spinner } from "../ui";
import { useApp } from "../store";

/** Follow the bottom while the reader is there; let them scroll up in peace. */
function useStickToBottom(signal: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => {
    const element = ref.current;
    if (element && stuck.current) element.scrollTop = element.scrollHeight;
  }, [signal]);
  // Content that grows after it arrived (highlighted code, images) is followed too.
  useEffect(() => {
    const element = ref.current;
    const content = element?.firstElementChild;
    if (!element || !content) return;
    const observer = new ResizeObserver(() => {
      if (stuck.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, []);
  return {
    ref,
    atBottom,
    onScroll: () => {
      const element = ref.current;
      if (!element) return;
      stuck.current = element.scrollHeight - element.scrollTop - element.clientHeight < 96;
      setAtBottom(stuck.current);
    },
    jump: () => {
      const element = ref.current;
      if (!element) return;
      element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
      stuck.current = true;
      setAtBottom(true);
    },
  };
}

/** The window event that asks the transcript on screen to scroll to its end. */
export const JUMP_TO_BOTTOM = "sakana:jump-to-bottom";

/** An image the user attached, loaded from the session's kept files. */
function KeptImage({ sessionId, path, name }: { sessionId: string; path?: string; name: string }) {
  const [source, setSource] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!path) return;
    const client = useApp.getState().client;
    client
      ?.call("session.attachment", { session_id: sessionId, path })
      .then((result) => {
        if (!cancelled) setSource(result.data_url);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sessionId, path]);
  if (!source) return null;
  return <KeptThumb source={source} alt={name} />;
}

function KeptThumb({ source, alt }: { source: string; alt: string }) {
  const setZoom = useApp((state) => state.setZoom);
  return (
    <button type="button" onClick={() => setZoom({ source, alt })} aria-label={t("image.zoom")} className="block">
      <img src={source} alt={alt} className="max-h-56 max-w-[320px] rounded-xl border border-border object-cover" />
    </button>
  );
}

const UserMessage = memo(function UserMessage({ block, session }: { block: UserBlock; session: SessionState }) {
  const images = block.attachments.filter((a) => a.mime.startsWith("image/"));
  const files = block.attachments.filter((a) => !a.mime.startsWith("image/"));
  return (
    <div className="flex flex-col items-end gap-1.5">
      {block.text && (
        <div
          className={`max-w-[78%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-bubble px-4 py-2.5 text-[14.5px] leading-relaxed ${
            block.pending ? "opacity-60" : ""
          }`}
        >
          {block.text}
        </div>
      )}
      {images.length > 0 && (
        <div className="flex max-w-[78%] flex-wrap justify-end gap-2">
          {images.map((image) => (
            <KeptImage key={image.sha256 || image.name} sessionId={session.id} path={image.path} name={image.name} />
          ))}
        </div>
      )}
      {files.length > 0 && (
        <div className="flex max-w-[78%] flex-wrap justify-end gap-1.5">
          {files.map((file) => (
            <span key={file.sha256 || file.name} className="rounded-lg border border-border bg-inset px-2 py-1 text-xs text-muted">
              📎 {file.name}
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-1.5 pr-1 text-[11px] text-faint">
        {block.steered && <span className="rounded bg-accent-soft px-1.5 py-px text-accent">{t("block.steered")}</span>}
        {block.isCmd && <span className="font-mono">{t("slash.commands")}</span>}
      </div>
    </div>
  );
});

const AssistantMessage = memo(function AssistantMessage({ block }: { block: AssistantBlock }) {
  const text = displayText(block.text);
  return (
    <div className="group/answer min-w-0">
      {text ? (
        <Markdown text={text} />
      ) : block.streaming ? (
        <ThinkingDots />
      ) : null}
      {block.streaming && text && <Caret />}
      {!block.streaming && text && (
        <div className="mt-1 flex h-6 items-center opacity-0 transition-opacity focus-within:opacity-100 group-hover/answer:opacity-100">
          <CopyButton text={stripPragmas(block.text)} />
        </div>
      )}
    </div>
  );
});

function ThinkingDots() {
  return (
    <span className="inline-flex items-center gap-1 py-2" aria-label={t("block.thinking")}>
      <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-faint" />
      <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-faint" />
      <span className="thinking-dot h-1.5 w-1.5 rounded-full bg-faint" />
    </span>
  );
}

function Caret() {
  return <span className="ml-px inline-block h-[1.05em] w-[2px] translate-y-[0.2em] bg-accent" aria-hidden />;
}

const Reasoning = memo(function Reasoning({ block }: { block: ReasoningBlock }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="group/reasoning">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex items-center gap-1.5 rounded-md text-[12.5px] text-faint transition-colors hover:text-muted"
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
        <Brain className="h-3.5 w-3.5" />
        <span>{block.streaming ? t("block.thinking") : t("block.thought", { duration: formatDuration(Math.min(block.text.length * 18, 120_000)) })}</span>
      </button>
      <Collapse open={open}>
        <div className="border-l border-border pl-4 pt-1.5">
          <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-muted">{displayText(block.text)}</div>
        </div>
      </Collapse>
    </div>
  );
});

const Search = memo(function Search({ block }: { block: SearchBlock }) {
  return (
    <div className="flex items-center gap-2 text-[12.5px] text-muted">
      {block.status === "searching" ? <Spinner className="h-3 w-3" /> : <Globe className={`h-3.5 w-3.5 ${block.status === "failed" ? "text-danger" : "text-faint"}`} />}
      <span>
        {searchKind(block.kind)}
        {block.text && (
          <span className="ml-1.5 font-mono text-[12px] text-faint">
            {block.status === "failed" ? `✗ ${block.text}` : block.text}
          </span>
        )}
      </span>
    </div>
  );
});

const SEARCH_KINDS: Record<string, Key> = {
  "Web search": "search.web",
  "Open page": "search.open",
  "Find in page": "search.find",
};

/** A web search's kind, in the UI's language (the core names it in English). */
const searchKind = (kind: string): string => (SEARCH_KINDS[kind] ? t(SEARCH_KINDS[kind] as Key) : kind);

/** The icon a tool's row wears. */
function toolIcon(block: ToolBlock) {
  const meta = describeTool(block.tool, block.args);
  const Icon =
    meta.kind === "shell"
      ? Terminal
      : meta.kind === "read_image"
        ? FileImage
        : meta.kind === "read"
          ? FileText
          : meta.kind === "write"
            ? FilePlus2
            : meta.kind === "edit" || meta.kind === "patch"
              ? FilePen
              : meta.kind === "agent"
                ? Bot
                : Wrench;
  return { meta, Icon };
}

const Output = memo(function Output({ text, exitCode }: { text: string; exitCode: number | null }) {
  const body = text.replace(/^exit code -?\d+\n(?:elapsed [\d.]+s\n)?/, "");
  const exit = /^exit code (-?\d+)/.exec(text);
  const code = exitCode ?? (exit ? Number(exit[1]) : null);
  if (!body.trim() && code === null) return <div className="px-3 py-2 text-xs text-faint">{t("block.noOutput")}</div>;
  return (
    <div className="relative">
      <div className="absolute right-2 top-2">
        <CopyButton text={body} />
      </div>
      <pre className="max-h-80 overflow-auto px-3 py-2 font-mono text-[12px] leading-relaxed text-muted">{body || " "}</pre>
    </div>
  );
});

/** A tool call's change to the workspace, for its diff and its row's count. */
const changeOf = (block: ToolBlock): EditPreview | null =>
  editPreview(block.tool, block.args) ?? writePreview(block.tool, block.args, block.before);

/** What a tool call shows when opened. */
function ToolDetails({ block }: { block: ToolBlock }) {
  const { meta } = toolIcon(block);
  const parsed = (() => {
    try {
      return JSON.parse(block.args) as Record<string, unknown>;
    } catch {
      return null;
    }
  })();
  const preview = changeOf(block);
  return (
    <div className="space-y-2 border-t border-border px-3 py-2.5">
      {preview ? (
        <DiffView files={preview.files} />
      ) : meta.kind === "shell" ? (
        <pre className="overflow-x-auto whitespace-pre-wrap break-all rounded-lg bg-inset px-3 py-2 font-mono text-[12px]">{String(parsed?.command ?? block.args)}</pre>
      ) : (
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[12px]">
          {parsed ? (
            Object.entries(parsed).map(([key, value]) => (
              <div key={key} className="contents">
                <span className="text-faint">{key}</span>
                <span className="whitespace-pre-wrap break-all text-muted">
                  {typeof value === "string" ? value : JSON.stringify(value)}
                </span>
              </div>
            ))
          ) : (
            <span className="col-span-2 whitespace-pre-wrap break-all text-muted">{block.args}</span>
          )}
        </div>
      )}
      {block.images.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {block.images.map((source, index) => (
            <KeptThumb key={index} source={source} alt="" />
          ))}
        </div>
      )}
      {block.output != null && (
        <div>
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-faint">{t("block.output")}</div>
          <div className="overflow-hidden rounded-lg bg-inset">
            <Output text={block.output} exitCode={block.exitCode} />
          </div>
        </div>
      )}
    </div>
  );
}

const ToolRow = memo(function ToolRow({ block, project }: { block: ToolBlock; project: string }) {
  const [open, setOpen] = useState(false);
  const { meta, Icon } = toolIcon(block);
  // The change is only sized while the row is folded, and shown once it is open.
  const change = useMemo(() => changeOf(block), [block]);
  const added = change?.files.reduce((sum, file) => sum + file.added, 0) ?? 0;
  const removed = change?.files.reduce((sum, file) => sum + file.removed, 0) ?? 0;
  const failed = block.status === "done" && block.exitCode !== null && block.exitCode !== 0;
  const openFile = useApp((state) => state.openFile);
  return (
    <div className="rounded-lg border border-border bg-raised">
      <div className="flex items-center gap-1">
        <div
          role="button"
          tabIndex={0}
          onClick={() => setOpen((value) => !value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              setOpen((value) => !value);
            }
          }}
          className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5 text-left hover:bg-hover"
          aria-expanded={open}
        >
          <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-faint transition-transform ${open ? "rotate-90" : ""}`} />
          <span className={`shrink-0 ${failed ? "text-danger" : block.status === "running" ? "text-accent" : "text-muted"}`}>
            {block.status === "running" ? <Spinner className="h-3.5 w-3.5" /> : failed ? <AlertCircle className="h-3.5 w-3.5" /> : <Icon className="h-3.5 w-3.5" />}
          </span>
          <span className="shrink-0 text-[13px] text-muted">{t(`tool.${meta.id}`)}</span>
          {meta.detail && (
            <button
              type="button"
              className="min-w-0 truncate font-mono text-[12px] text-faint hover:text-fg"
              title={t("block.openFile", { path: meta.detail })}
              onClick={(event) => {
                event.stopPropagation();
                const target = joinPath(meta.detail, project);
                void openFile(target);
              }}
            >
              {meta.detail}
            </button>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 pr-2 text-[11.5px] text-faint">
            {block.durationMs != null && block.durationMs >= 1000 && <span>{formatDuration(block.durationMs)}</span>}
            {(added > 0 || removed > 0) && (
              <span className="font-mono">
                {added > 0 && <span className="text-add-fg">+{added}</span>}
                {added > 0 && removed > 0 && " "}
                {removed > 0 && <span className="text-del-fg">−{removed}</span>}
              </span>
            )}
            {failed && <span className="rounded bg-danger-soft px-1.5 py-px font-mono text-danger">{t("block.exitCode", { code: block.exitCode ?? 0 })}</span>}
            {block.images.length > 0 && <span>{t("block.images", { count: block.images.length })}</span>}
          </span>
        </div>
      </div>
      <Collapse open={open}>
        <ToolDetails block={block} />
      </Collapse>
    </div>
  );
});

/** Consecutive tool calls, folded behind one summary once there are many. */
function ToolRun({ blocks, project }: { blocks: ToolBlock[]; project: string }) {
  const [folded, setFolded] = useState(blocks.length > 4);
  const running = blocks.filter((b) => b.status === "running").length;
  const failed = blocks.filter((b) => b.status === "done" && b.exitCode !== null && b.exitCode !== 0).length;
  if (blocks.length <= 4) {
    return (
      <div className="space-y-1">
        {blocks.map((block) => (
          <ToolRow key={block.id} block={block} project={project} />
        ))}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-raised">
      <button type="button" onClick={() => setFolded((value) => !value)} className="flex w-full items-center gap-2 px-2 py-1.5 text-left hover:bg-hover">
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-faint transition-transform ${folded ? "" : "rotate-90"}`} />
        {running > 0 ? <Spinner className="h-3.5 w-3.5" /> : <Wrench className={`h-3.5 w-3.5 ${failed ? "text-danger" : "text-muted"}`} />}
        <span className="text-[13px] text-muted">{folded ? t("block.showTools", { count: blocks.length }) : t("block.hideTools")}</span>
        <span className="ml-auto shrink-0 pr-2 text-[11.5px] text-faint">
          {failed > 0 && <span className="mr-2 text-danger">{failed} ✗</span>}
          {running > 0 && <span>{running} …</span>}
        </span>
      </button>
      <Collapse open={!folded}>
        <div className="space-y-1 px-1.5 pb-1.5">
          {blocks.map((block) => (
            <ToolRow key={block.id} block={block} project={project} />
          ))}
        </div>
      </Collapse>
    </div>
  );
}

const Notice = memo(function Notice({ block }: { block: NoticeBlock }) {
  const text =
    block.kind === "compacted"
      ? t("block.compacted", { before: block.tokensBefore?.toLocaleString() ?? "", after: block.tokensAfter?.toLocaleString() ?? "" })
      : block.kind === "interrupted"
        ? t("block.interrupted")
        : block.kind === "retry"
          ? t("block.retry")
          : block.text;
  return (
    <div className="flex items-center gap-2 py-0.5 text-[12.5px] text-faint">
      <Info className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 truncate">{text}</span>
    </div>
  );
});

const ErrorLine = memo(function ErrorLine({ block }: { block: ErrorBlock }) {
  const usageLimit = block.code === "llm.usage_limit_reached";
  return (
    <div className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-[13px] text-danger">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">
        <div className="font-medium">{usageLimit ? t("block.usageLimit", { when: block.resetsAt ? formatTime(block.resetsAt) : "" }) : t("block.error")}</div>
        {!usageLimit && (
          <div className="break-words opacity-90">
            {block.message} <span className="font-mono opacity-70">{block.code}</span>
          </div>
        )}
      </div>
    </div>
  );
});

/** The transcript of one session. */
export function Transcript({ session }: { session: SessionState }) {
  const parts = segments(session.blocks);
  const stick = useStickToBottom(session.blocks.length + (session.blocks.at(-1)?.type === "assistant" ? (session.blocks.at(-1) as AssistantBlock).text.length : 0));
  // Ctrl+End, from anywhere in the window.
  const jump = stick.jump;
  useEffect(() => {
    const onJump = () => jump();
    window.addEventListener(JUMP_TO_BOTTOM, onJump);
    return () => window.removeEventListener(JUMP_TO_BOTTOM, onJump);
  }, [jump]);
  return (
    <div className="relative min-h-0 flex-1">
      <div ref={stick.ref} onScroll={stick.onScroll} className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 px-5 pb-6 pt-4">
          {parts.length === 0 && <EmptyTranscript session={session} />}
          {parts.map((part, index) => {
            if (part.kind === "user") {
              return (
                <div key={part.block.id} className="block fade-up">
                  <UserMessage block={part.block} session={session} />
                </div>
              );
            }
            const groups: ReactNode[] = [];
            let tools: ToolBlock[] = [];
            const flushTools = () => {
              if (tools.length) {
                groups.push(<ToolRun key={tools[0]?.id} blocks={tools} project={session.project} />);
                tools = [];
              }
            };
            for (const block of part.blocks) {
              if (block.type === "tool") {
                tools.push(block);
                continue;
              }
              flushTools();
              groups.push(
                <div key={block.id} className="block">
                  {block.type === "assistant" && <AssistantMessage block={block} />}
                  {block.type === "reasoning" && <Reasoning block={block} />}
                  {block.type === "search" && <Search block={block} />}
                  {block.type === "notice" && <Notice block={block} />}
                  {block.type === "error" && <ErrorLine block={block} />}
                </div>,
              );
            }
            flushTools();
            return (
              <div key={`content-${index}`} className="flex flex-col gap-2.5">
                {groups}
                {session.retry && index === parts.length - 1 && (
                  <div className="flex items-center gap-2 text-[12.5px] text-faint">
                    <Spinner className="h-3 w-3" />
                    {session.retry.max
                      ? t("composer.retry", { attempt: session.retry.attempt, max: session.retry.max })
                      : t("composer.retryUnbounded", { attempt: session.retry.attempt })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {!stick.atBottom && (
        <button
          type="button"
          onClick={stick.jump}
          className="fade-up absolute bottom-3 left-1/2 flex h-8 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-border bg-raised text-muted shadow-panel hover:text-fg"
          aria-label={t("sc.bottom")}
        >
          <ArrowDown className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

function EmptyTranscript({ session }: { session: SessionState }) {
  const project = session.project.split(/[\\/]/).filter(Boolean).at(-1) ?? session.project;
  return (
    <div className="flex flex-col items-center gap-2 pt-[18vh] text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-accent-soft text-accent">
        <Check className="h-5 w-5" />
      </div>
      <div className="text-lg font-semibold">{t("home.greeting")}</div>
      <div className="text-[13px] text-muted">
        {t("home.hint")}
        {project && <span className="ml-1 font-mono text-faint">{project}</span>}
      </div>
    </div>
  );
}
