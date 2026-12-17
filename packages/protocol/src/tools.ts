// Reading tool calls for display: a one-line summary each, and the diff an
// edit makes.
//
// The edit dialects carry the whole change in their arguments — `apply_patch`
// is a V4A patch, `edit_file` names the exact strings it swaps — so both
// become diffs without asking the tools for one. Ported from SakanaCode's
// `cli/src/tui/edits.rs` (Apache-2.0, Sakana AI K.K.).
//
// Every function here is total: malformed arguments yield the generic card.
// A preview is a nicety, never a parse the transcript depends on.

import { structuredPatch } from "diff";

/** Unchanged lines shown on each side of an `edit_file` change. */
const EDIT_CONTEXT = 3;

/** V4A envelope markers that carry no diff content of their own. */
const ENVELOPE = new Set(["*** Begin Patch", "*** End Patch", "*** End of File"]);

export type ToolKind =
  | "shell"
  | "read"
  | "read_image"
  | "write"
  | "edit"
  | "patch"
  | "agent"
  | "search"
  | "continue"
  | "other";

export type ToolId =
  | "shell"
  | "read"
  | "read_image"
  | "read_skill"
  | "write"
  | "edit"
  | "patch"
  | "agent_spawn"
  | "agent_run"
  | "agent_wait"
  | "continue"
  | "other";

/** What a tool call is, for its row. */
export interface ToolMeta {
  kind: ToolKind;
  /** Which action it is, for a translated verb: `tool.<id>` in the UI's strings. */
  id: ToolId;
  /** The verb in English, without the object: "Ran command", "Read file". */
  verb: string;
  /** The object the verb acts on: a path, a command, an agent's name. */
  detail: string;
}

function parseArgs(args: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(args);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** Summarize a tool call from its name and raw arguments. */
export function describeTool(tool: string, args: string): ToolMeta {
  const a = parseArgs(args) ?? {};
  switch (tool) {
    case "bash":
    case "powershell":
    case "shell":
      return { kind: "shell", id: "shell", verb: "Ran command", detail: str(a.command) };
    case "read_file":
      return { kind: "read", id: "read", verb: "Read file", detail: str(a.path) };
    case "read_image":
      return { kind: "read_image", id: "read_image", verb: "Read image", detail: str(a.path) };
    case "read_skill":
      return { kind: "read", id: "read_skill", verb: "Read skill", detail: str(a.path) || str(a.name) || str(a.skill) };
    case "write_file":
      return { kind: "write", id: "write", verb: "Wrote file", detail: str(a.path) };
    case "edit_file":
      return { kind: "edit", id: "edit", verb: "Edited file", detail: str(a.file_path) };
    case "apply_patch":
      return { kind: "patch", id: "patch", verb: "Applied patch", detail: editPreview(tool, args)?.header ?? "" };
    case "spawn_sub_agent":
      return { kind: "agent", id: "agent_spawn", verb: "Started agent", detail: str(a.name) };
    case "run_sub_agent":
      return { kind: "agent", id: "agent_run", verb: "Ran agent", detail: str(a.name) };
    case "wait_sub_tasks":
      return { kind: "agent", id: "agent_wait", verb: "Waited for agents", detail: "" };
    case "continue":
      return { kind: "continue", id: "continue", verb: "Continued", detail: str(a.reason) };
    default:
      return { kind: "other", id: "other", verb: "Ran", detail: tool };
  }
}

/** One line of a diff. */
export interface DiffLine {
  type: "context" | "add" | "remove";
  text: string;
}

/** One file's change. */
export interface FileDiff {
  oldPath: string;
  newPath: string;
  /** The change in a word, for files a patch adds or deletes outright. */
  op: "modify" | "add" | "delete";
  hunks: { header: string; lines: DiffLine[] }[];
  added: number;
  removed: number;
}

/** A tool call's change, ready to render. */
export interface EditPreview {
  /** The path(s) the call touches. */
  header: string;
  files: FileDiff[];
}

/** The preview for an edit-dialect call; `null` for every other tool. */
export function editPreview(tool: string, args: string): EditPreview | null {
  switch (tool) {
    case "apply_patch": {
      const diff = applyPatch(args);
      return diff ? parseUnified(diff) : null;
    }
    case "edit_file": {
      const diff = editFile(args);
      return diff ? parseUnified(diff) : null;
    }
    default:
      return null;
  }
}

/** What a `write_file` call replaced, as the runtime read the file before the call ran. */
export interface WriteSnapshot {
  path: string;
  /** Whether there was a file to replace. */
  existed: boolean;
  /** Its text: absent for a new file, and for one too large to keep or not text. */
  content?: string;
}

/**
 * What a `write_file` call wrote: the change to the file it replaced when the
 * runtime caught what was there (`before`), else the whole text, as a file
 * added — which is also what a replayed transcript shows, having no snapshot.
 *
 * Nothing to show for a file that was there and whose text was not kept, or
 * that the call left as it was.
 */
export function writePreview(tool: string, args: string, before?: WriteSnapshot | null): EditPreview | null {
  if (tool !== "write_file") return null;
  const a = parseArgs(args);
  const path = a ? str(a.path) : "";
  const content = a ? str(a.content) : "";
  if (!path) return null;
  if (before?.existed) {
    return before.content == null ? null : rewritePreview(path, before.content, content);
  }
  return asAdded(path, content);
}

/** `write_file`'s whole content, as a file added. */
function asAdded(path: string, content: string): EditPreview {
  const lines = content.split("\n");
  // A trailing newline is not an extra empty line.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return {
    header: path,
    files: [
      {
        oldPath: "/dev/null",
        newPath: path,
        op: "add",
        hunks: [{ header: "@@ wrote @@\n", lines: lines.map((text) => ({ type: "add" as const, text })) }],
        added: lines.length,
        removed: 0,
      },
    ],
  };
}

/** The lines that differ between a file's old text and its new. */
function rewritePreview(path: string, before: string, content: string): EditPreview | null {
  // Line endings are not a change.
  const old = before.replace(/\r\n/g, "\n");
  const next = content.replace(/\r\n/g, "\n");
  const { hunks } = structuredPatch(path, path, old, next, "", "", { context: 3 });
  if (hunks.length === 0) return null;
  const text = hunks.map((hunk) => `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@\n${hunk.lines.join("\n")}\n`);
  return parseUnified(`--- ${path}\n+++ ${path}\n${text.join("")}`);
}

/**
 * Rewrite a V4A patch as unified-diff text. The hunk bodies pass through
 * untouched — V4A already prefixes its lines with ` `, `-` and `+`; only the
 * file operations need translating.
 */
export function applyPatch(args: string): string | null {
  const a = parseArgs(args);
  const input = a ? str(a.input) : "";
  if (!input) return null;

  const files: string[] = [];
  let diff = "";
  // The file header waits until a body line needs it, so a `*** Move to:`
  // arriving after the op can still redirect the `+++` side.
  let pending: [string, string] | null = null;
  let synthetic: string | null = null;
  const flushHeader = () => {
    if (pending) {
      diff += `--- ${pending[0]}\n+++ ${pending[1]}\n`;
      pending = null;
    }
    if (synthetic) {
      diff += `${synthetic}\n`;
      synthetic = null;
    }
  };
  const opPath = (line: string, prefix: string): string | null => {
    if (!line.startsWith(prefix)) return null;
    const path = line.slice(prefix.length).trim();
    return path ? path : null;
  };

  for (const line of input.split("\n")) {
    const marker = line.replace(/\s+$/, "");
    if (ENVELOPE.has(marker)) continue;
    let path = opPath(marker, "*** Add File: ");
    if (path !== null) {
      flushHeader();
      files.push(path);
      pending = ["/dev/null", path];
      synthetic = "@@ added @@";
      continue;
    }
    path = opPath(marker, "*** Delete File: ");
    if (path !== null) {
      flushHeader();
      files.push(path);
      pending = [path, "/dev/null"];
      synthetic = "@@ deleted @@";
      continue;
    }
    path = opPath(marker, "*** Update File: ");
    if (path !== null) {
      flushHeader();
      files.push(path);
      pending = [path, path];
      synthetic = null;
      continue;
    }
    path = opPath(marker, "*** Move to: ");
    if (path !== null) {
      if (pending) pending[1] = path;
      continue;
    }
    if (marker.startsWith("@@")) {
      const rest = marker.slice(2).trim();
      // A real hunk header follows, so the synthesized one is dropped.
      synthetic = null;
      flushHeader();
      diff += rest ? `@@ ${rest} @@\n` : "@@ @@\n";
      continue;
    }
    flushHeader();
    diff += `${line}\n`;
  }
  // A file operation with no body of its own still names both sides.
  flushHeader();
  return files.length ? diff : null;
}

/**
 * Rewrite an `edit_file` call as unified-diff text. The exact replacement is
 * known from the arguments alone: the strings' common leading and trailing
 * lines become context, and what remains is the change.
 */
export function editFile(args: string): string | null {
  const a = parseArgs(args);
  if (!a) return null;
  const path = str(a.file_path);
  const old = a.old_string;
  const next = a.new_string;
  if (!path || typeof old !== "string" || typeof next !== "string") return null;
  const every = a.replace_all === true;

  const oldLines = old.split("\n");
  const newLines = next.split("\n");
  const [pre, suf] = commonEdges(oldLines, newLines);

  let diff = `--- ${path}\n+++ ${path}\n`;
  diff += every ? "@@ every occurrence @@\n" : "@@ @@\n";
  for (const line of oldLines.slice(Math.max(0, pre - EDIT_CONTEXT), pre)) diff += ` ${line}\n`;
  for (const line of oldLines.slice(pre, oldLines.length - suf)) diff += `-${line}\n`;
  for (const line of newLines.slice(pre, newLines.length - suf)) diff += `+${line}\n`;
  const after = oldLines.length - suf;
  for (const line of oldLines.slice(after, Math.min(oldLines.length, after + EDIT_CONTEXT))) diff += ` ${line}\n`;
  return diff;
}

/** How many leading and trailing lines the two sides share. */
function commonEdges(old: string[], next: string[]): [number, number] {
  const max = Math.min(old.length, next.length);
  let pre = 0;
  while (pre < max && old[pre] === next[pre]) pre += 1;
  let suf = 0;
  while (suf < max - pre && old[old.length - 1 - suf] === next[next.length - 1 - suf]) suf += 1;
  return [pre, suf];
}

/** Split unified-diff text into files and hunks, with counts. */
export function parseUnified(diff: string): EditPreview {
  const files: FileDiff[] = [];
  let file: FileDiff | null = null;
  let hunk: FileDiff["hunks"][number] | null = null;
  const paths: string[] = [];
  for (const line of diff.split("\n")) {
    if (!line) continue;
    if (line.startsWith("--- ")) {
      const oldPath = line.slice(4);
      file = { oldPath, newPath: oldPath, op: "modify", hunks: [], added: 0, removed: 0 };
      continue;
    }
    if (line.startsWith("+++ ")) {
      const newPath = line.slice(4);
      if (file) {
        file.newPath = newPath;
        file.op = file.oldPath === "/dev/null" ? "add" : newPath === "/dev/null" ? "delete" : "modify";
        files.push(file);
        paths.push(file.op === "add" ? newPath : file.oldPath);
      }
      hunk = null;
      continue;
    }
    if (!file) continue;
    if (line.startsWith("@@")) {
      hunk = { header: `${line}\n`, lines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    // `\ No newline at end of file`: said by the marks either side of it.
    if (line.startsWith("\\")) continue;
    const [mark, ...rest] = line;
    const text = rest.join("");
    if (mark === "+") {
      hunk.lines.push({ type: "add", text });
      file.added += 1;
    } else if (mark === "-") {
      hunk.lines.push({ type: "remove", text });
      file.removed += 1;
    } else if (mark === " ") {
      hunk.lines.push({ type: "context", text });
    } else {
      hunk.lines.push({ type: "context", text: line });
    }
  }
  return {
    header: paths.length <= 1 ? (paths[0] ?? "") : `${paths[0]} +${paths.length - 1} more`,
    files,
  };
}

/** `path` relative to the workspace `cwd` when it lies under it, else as sent. */
export function shownPath(path: string, cwd: string | null | undefined): string {
  if (!cwd) return path;
  const norm = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "");
  const base = norm(cwd);
  const target = norm(path);
  if (target === base) return ".";
  if (target.startsWith(`${base}/`)) return target.slice(base.length + 1);
  return path;
}
