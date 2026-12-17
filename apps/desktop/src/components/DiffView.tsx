// A change to files, as the edit tools describe it: one block per file, its
// lines colored by what happened to them.

import { useState } from "react";
import { ChevronRight, FileDiff, FilePlus, FileMinus } from "lucide-react";
import type { FileDiff as FileChange } from "@sakana-gui/protocol";

import { Collapse } from "../ui";

/** A file's lines with a running line number for each side. */
function Lines({ file }: { file: FileChange }) {
  let oldLine = 0;
  let newLine = 0;
  // A real `@@ -a,b +c,d @@` header says where each side starts; a synthesized
  // one (`@@ @@`) does not, and the gutter stays blank.
  const first = file.hunks[0]?.header ?? "";
  const range = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(first);
  if (range) {
    oldLine = Number(range[1]) - 1;
    newLine = Number(range[2]) - 1;
  }
  const numbered = range !== null;
  return (
    <div className="diff">
      {file.hunks.map((hunk, hunkIndex) => (
        <div key={hunkIndex}>
          {hunkIndex > 0 && (
            <div className="diff-line hunk">
              <span className="diff-gutter">…</span>
              <span className="diff-text">{hunk.header.trim()}</span>
            </div>
          )}
          {hunk.lines.map((line, lineIndex) => {
            const oldNo = line.type === "add" ? "" : String(++oldLine);
            const newNo = line.type === "remove" ? "" : String(++newLine);
            return (
              <div key={lineIndex} className={`diff-line ${line.type}`}>
                <span className="diff-gutter">{numbered ? `${oldNo} ${newNo}`.trim() : line.type === "add" ? "+" : line.type === "remove" ? "−" : ""}</span>
                <span className="diff-text">{line.text || " "}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** One file's header and change, folded until opened. */
export function DiffView({ files, defaultOpen = true }: { files: FileChange[]; defaultOpen?: boolean }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      {files.map((file, index) => (
        <FileSection key={`${file.oldPath}-${index}`} file={file} defaultOpen={defaultOpen && files.length === 1} />
      ))}
    </div>
  );
}

function FileSection({ file, defaultOpen }: { file: FileChange; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const Icon = file.op === "add" ? FilePlus : file.op === "delete" ? FileMinus : FileDiff;
  const name = file.op === "delete" ? file.oldPath : file.newPath;
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12.5px] hover:bg-hover"
      >
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-faint transition-transform ${open ? "rotate-90" : ""}`} />
        <Icon className="h-3.5 w-3.5 shrink-0 text-muted" />
        <span className="min-w-0 flex-1 truncate font-mono">
          {file.op === "modify" && file.oldPath !== file.newPath ? (
            <>
              {file.oldPath} <span className="text-faint">→</span> {file.newPath}
            </>
          ) : (
            name
          )}
        </span>
        <span className="shrink-0 font-mono text-[11.5px]">
          {file.added > 0 && <span className="text-add-fg">+{file.added}</span>}
          {file.added > 0 && file.removed > 0 && " "}
          {file.removed > 0 && <span className="text-del-fg">−{file.removed}</span>}
        </span>
      </button>
      <Collapse open={open}>
        <Lines file={file} />
      </Collapse>
    </div>
  );
}
