import { describe, expect, it } from "vitest";

import { displayText, stripPragmas } from "./pragmas";
import { applyPatch, describeTool, editFile, editPreview, parseUnified, shownPath, writePreview } from "./tools";

const args = (value: unknown) => JSON.stringify(value);

describe("tool summaries", () => {
  it("names the verb and its object", () => {
    expect(describeTool("bash", args({ command: "ls -la" }))).toEqual({ kind: "shell", id: "shell", verb: "Ran command", detail: "ls -la" });
    expect(describeTool("powershell", args({ command: "dir" }))).toMatchObject({ kind: "shell", detail: "dir" });
    expect(describeTool("read_file", args({ path: "src/main.rs", limit: 10 }))).toEqual({ kind: "read", id: "read", verb: "Read file", detail: "src/main.rs" });
    expect(describeTool("edit_file", args({ file_path: "a.txt", old_string: "a", new_string: "b" }))).toEqual({
      kind: "edit",
      id: "edit",
      verb: "Edited file",
      detail: "a.txt",
    });
    expect(describeTool("spawn_sub_agent", args({ name: "scout" }))).toEqual({ kind: "agent", id: "agent_spawn", verb: "Started agent", detail: "scout" });
  });

  it("falls back to the tool's name for unknown tools and malformed arguments", () => {
    expect(describeTool("mcp__thing", "{not json")).toEqual({ kind: "other", id: "other", verb: "Ran", detail: "mcp__thing" });
    expect(describeTool("bash", "[]")).toMatchObject({ detail: "" });
  });
});

describe("edit previews", () => {
  it("rewrites a patch's update as a unified diff", () => {
    const patch = "*** Begin Patch\n*** Update File: src/main.py\n@@ def greet():\n-print(\"Hi\")\n+print(\"Hello\")\n*** End Patch";
    const preview = editPreview("apply_patch", args({ input: patch }));
    expect(preview?.header).toBe("src/main.py");
    expect(preview?.files).toHaveLength(1);
    expect(preview?.files[0]).toMatchObject({ oldPath: "src/main.py", newPath: "src/main.py", op: "modify", added: 1, removed: 1 });
    expect(preview?.files[0]?.hunks[0]?.header).toBe("@@ def greet(): @@\n");
    expect(preview?.files[0]?.hunks[0]?.lines).toEqual([
      { type: "remove", text: 'print("Hi")' },
      { type: "add", text: 'print("Hello")' },
    ]);
    expect(applyPatch(args({ input: patch }))).toBe("--- src/main.py\n+++ src/main.py\n@@ def greet(): @@\n-print(\"Hi\")\n+print(\"Hello\")\n");
  });

  it("synthesizes headers for files a patch adds, deletes, and moves", () => {
    const patch = [
      "*** Begin Patch",
      "*** Add File: new.txt",
      "+hello",
      "*** Delete File: old.txt",
      "*** Update File: a.rs",
      "*** Move to: b.rs",
      "@@ fn main() {",
      "-x()",
      "+y()",
      "*** End Patch",
    ].join("\n");
    const text = applyPatch(args({ input: patch }));
    expect(text).toBe(
      [
        "--- /dev/null",
        "+++ new.txt",
        "@@ added @@",
        "+hello",
        "--- old.txt",
        "+++ /dev/null",
        "@@ deleted @@",
        "--- a.rs",
        "+++ b.rs",
        "@@ fn main() { @@",
        "-x()",
        "+y()",
        "",
      ].join("\n"),
    );
    const preview = editPreview("apply_patch", args({ input: patch }));
    expect(preview?.files.map((f) => [f.op, f.added, f.removed])).toEqual([
      ["add", 1, 0],
      ["delete", 0, 0],
      ["modify", 1, 1],
    ]);
    expect(preview?.header).toBe("new.txt +2 more");
  });

  it("is null for a patch without a file operation, and for other tools", () => {
    expect(editPreview("apply_patch", args({ input: "*** Begin Patch\n@@ x\n+a\n*** End Patch" }))).toBeNull();
    expect(editPreview("apply_patch", "nope")).toBeNull();
    expect(editPreview("bash", args({ command: "ls" }))).toBeNull();
  });

  it("turns an edit_file's strings into a diff with context", () => {
    const preview = editPreview(
      "edit_file",
      args({ file_path: "lib.rs", old_string: "fn a() {}\nfn b() {}\nfn c() {}\nfn d() {}", new_string: "fn a() {}\nfn B() {}\nfn c() {}\nfn d() {}" }),
    );
    expect(preview?.header).toBe("lib.rs");
    expect(preview?.files[0]).toMatchObject({ added: 1, removed: 1 });
    expect(preview?.files[0]?.hunks[0]?.lines).toEqual([
      { type: "context", text: "fn a() {}" },
      { type: "remove", text: "fn b() {}" },
      { type: "add", text: "fn B() {}" },
      { type: "context", text: "fn c() {}" },
      { type: "context", text: "fn d() {}" },
    ]);
    expect(editFile(args({ file_path: "x", old_string: "a", new_string: "b", replace_all: true }))).toContain("@@ every occurrence @@");
  });

  it("shows a written file as added", () => {
    const preview = writePreview("write_file", args({ path: "out.txt", content: "one\ntwo\n" }));
    expect(preview?.files[0]).toMatchObject({ op: "add", added: 2 });
    expect(preview?.files[0]?.hunks[0]?.lines).toEqual([
      { type: "add", text: "one" },
      { type: "add", text: "two" },
    ]);
    // A file the runtime saw being created, too.
    expect(writePreview("write_file", args({ path: "out.txt", content: "one\n" }), { path: "out.txt", existed: false })?.files[0]).toMatchObject({
      op: "add",
    });
  });

  it("shows a rewritten file by what changed in it", () => {
    const before = { path: "src/greet.ts", existed: true, content: "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn\no\np\n" };
    const content = "a\nb\nc\nD\ne\nf\ng\nh\ni\nj\nk\nl\nM\nn\no\nP\nQ\n";
    const preview = writePreview("write_file", args({ path: "src/greet.ts", content }), before);
    expect(preview?.files[0]).toMatchObject({ op: "modify", oldPath: "src/greet.ts", newPath: "src/greet.ts", added: 4, removed: 3 });
    // Two hunks, three lines of context each, placed where the file has them.
    expect(preview?.files[0]?.hunks.map((hunk) => hunk.header)).toEqual(["@@ -1,7 +1,7 @@\n", "@@ -10,7 +10,8 @@\n"]);
    expect(preview?.files[0]?.hunks[0]?.lines).toEqual([
      { type: "context", text: "a" },
      { type: "context", text: "b" },
      { type: "context", text: "c" },
      { type: "remove", text: "d" },
      { type: "add", text: "D" },
      { type: "context", text: "e" },
      { type: "context", text: "f" },
      { type: "context", text: "g" },
    ]);
    expect(preview?.files[0]?.hunks[1]?.lines.slice(-3)).toEqual([
      { type: "remove", text: "p" },
      { type: "add", text: "P" },
      { type: "add", text: "Q" },
    ]);
  });

  it("shows nothing for a write that changes nothing, and little else besides", () => {
    const content = args({ path: "a.txt", content: "same\n" });
    expect(writePreview("write_file", content, { path: "a.txt", existed: true, content: "same\n" })).toBeNull();
    // Line endings alone are not a change.
    expect(writePreview("write_file", content, { path: "a.txt", existed: true, content: "same\r\n" })).toBeNull();
    // A file too large, or not text: the tool's own output says what happened.
    expect(writePreview("write_file", content, { path: "a.txt", existed: true })).toBeNull();
  });

  it("counts what a diff adds and removes", () => {
    const parsed = parseUnified("--- a\n+++ b\n@@ @@\n keep\n-old\n+new\n+more\n");
    expect(parsed.files[0]).toMatchObject({ oldPath: "a", newPath: "b", added: 2, removed: 1 });
  });
});

describe("paths", () => {
  it("shows workspace paths relative to the workspace", () => {
    expect(shownPath("C:\\work\\app\\src\\main.rs", "C:\\work\\app")).toBe("src/main.rs");
    expect(shownPath("/work/app", "/work/app")).toBe(".");
    expect(shownPath("/elsewhere/x", "/work/app")).toBe("/elsewhere/x");
    expect(shownPath("/work/app/x", null)).toBe("/work/app/x");
  });
});

describe("pragmas", () => {
  const pragma = '<!--pragma[@std/session-title] {"title":"Rust errors"}-->';
  it("leave the text output", () => {
    expect(stripPragmas(`Done.\n\n${pragma}`)).toBe("Done.");
    expect(stripPragmas(`a ${pragma} b`)).toBe("a b");
    expect(stripPragmas(pragma)).toBe("");
    expect(stripPragmas("<!-- pragma[@std/session-title]\n{\"title\":\"Rust\"} -->")).toBe("");
  });

  it("keep the model's own comments, and an unclosed pragma", () => {
    const html = "<!-- header -->\n<p>hi</p>";
    expect(stripPragmas(html)).toBe(html);
    expect(stripPragmas("x <!--pragma[y] {")).toBe("x <!--pragma[y] {");
  });

  it("hold back a pragma still being written", () => {
    expect(displayText("Done. <!--pragma")).toBe("Done.");
    expect(displayText("Done. <!--pragma[@std/session-title] {\"title\"")).toBe("Done.");
    expect(displayText("Done. <!-- a comment")).toBe("Done. <!-- a comment");
    expect(displayText(`Done.\n\n${pragma}`)).toBe("Done.");
  });
});
