// A change to files, as the edit tools describe it: one block per file, its
// lines colored by what happened to them.

import { useState } from "react";
import { ChevronRight, FileDiff, FilePlus, FileMinus } from "lucide-react";
import type { FileDiff as FileChange } from "@sakana-gui/protocol";

import { Collapse } from "../ui";

/** A real `@@ -a,b +c,d @@` header, with where each side starts. */
const HUNK_RANGE = /@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** A file's lines, each gutter showing the line's number on both sides. */
function Lines({ file }: { file: FileChange }) {
  // The widest number on each side, so the two columns stay put.
  let widest = 1;
  for (const hunk of file.hunks) {
    const range = HUNK_RANGE.exec(hunk.header);
    if (!range) continue;
    widest = Math.max(
      widest,
      Number(range[1]) + hunk.lines.filter((line) => line.type !== "add").length,
      Number(range[2]) + hunk.lines.filter((line) => line.type !== "remove").length,
    );
  }
  // Every hunk of a synthesized header (`@@ @@`) or a real one: they do not mix.
  const numbered = HUNK_RANGE.test(file.hunks[0]?.header ?? "");
  const columns = { gridTemplateColumns: numbered ? `repeat(2, ${String(widest).length}ch)` : "1.2em" };
  return (
    <div className="diff">
      {file.hunks.map((hunk, hunkIndex) => {
        // A real header says where each side starts; without one, the gutter
        // shows only the sign.
        const range = HUNK_RANGE.exec(hunk.header);
        let oldLine = range ? Number(range[1]) - 1 : 0;
        let newLine = range ? Number(range[2]) - 1 : 0;
        return (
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
                  <span className="diff-gutter" style={columns}>
                    {numbered ? (
                      <>
                        <span>{oldNo}</span>
                        <span>{newNo}</span>
                      </>
                    ) : (
                      <span>{line.type === "add" ? "+" : line.type === "remove" ? "−" : ""}</span>
                    )}
                  </span>
                  <span className="diff-text">{line.text || " "}</span>
                </div>
              );
            })}
          </div>
        );
      })}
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
