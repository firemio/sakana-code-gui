// Assistant text: GitHub-flavored markdown with syntax-highlighted code.
//
// Code is highlighted by shiki in both themes at once (each token carries a
// light and a dark color; the stylesheet picks one). Relative links to files
// open in the workspace viewer instead of navigating away.

import { memo, useEffect, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { createHighlighter, type Highlighter } from "shiki";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

import { openExternal } from "../platform";
import { useApp } from "../store";
import { t } from "../i18n";

/** Languages ready at start; any other is loaded from its own chunk on first use. */
const LANGS = [
  "typescript",
  "tsx",
  "javascript",
  "jsx",
  "json",
  "jsonc",
  "python",
  "rust",
  "go",
  "bash",
  "powershell",
  "css",
  "html",
  "yaml",
  "toml",
  "markdown",
  "diff",
  "sql",
];

let highlighterPromise: Promise<Highlighter> | null = null;

function highlighter(): Promise<Highlighter> {
  // The JavaScript regex engine: no WebAssembly, so highlighting needs no
  // relaxation of the app's Content Security Policy.
  highlighterPromise ??= createHighlighter({
    themes: ["github-light", "github-dark"],
    langs: LANGS,
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  return highlighterPromise;
}

const aliases: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  zsh: "bash",
  shell: "bash",
  ps1: "powershell",
  yml: "yaml",
  md: "markdown",
  "c++": "cpp",
  "c#": "csharp",
  cs: "csharp",
  gyp: "python",
  "objective-c": "objc",
  plaintext: "",
  text: "",
  txt: "",
};

/** The shiki id for a fence's language tag, or `""` for none. */
function languageOf(tag: string): string {
  const lower = tag.trim().toLowerCase().split(/[\s:]/)[0] ?? "";
  if (!lower) return "";
  return aliases[lower] ?? lower;
}

/** Whether `lang` is loaded, loading it on first sight. */
async function ensureLanguage(instance: Highlighter, lang: string): Promise<string | null> {
  if (!lang) return "";
  const loaded = instance.getLoadedLanguages();
  if (loaded.includes(lang)) return lang;
  try {
    // Unknown to the bundle too: shown plain rather than guessed.
    await instance.loadLanguage(lang as never);
    return lang;
  } catch {
    return null;
  }
}

function CopyButton({ text, className = "" }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      className={`inline-flex h-6 w-6 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-fg ${className}`}
      title={t("block.copy")}
      aria-label={t("block.copy")}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

export { CopyButton };

/** A fenced block, highlighted once the grammar is ready.
 *
 * While a reply is being written the block grows with every frame, so a
 * long one is highlighted only once it stops growing. */
const CodeBlock = memo(function CodeBlock({ code, tag }: { code: string; tag: string }) {
  const language = languageOf(tag);
  // Kept with the text it was made from: an older highlight never shows
  // under newer text.
  const [made, setMade] = useState<{ code: string; html: string | null } | null>(null);

  useEffect(() => {
    if (!language) return;
    let cancelled = false;
    const render = async () => {
      const instance = await highlighter();
      const loaded = await ensureLanguage(instance, language);
      if (cancelled) return;
      let html: string | null = null;
      if (loaded !== null) {
        try {
          html = instance.codeToHtml(code, {
            lang: loaded,
            themes: { light: "github-light", dark: "github-dark" },
            defaultColor: false,
          });
        } catch {
          // Shown plain.
        }
      }
      if (!cancelled) setMade({ code, html });
    };
    const timer = setTimeout(() => void render(), code.length > 1500 ? 200 : 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [code, language]);

  const html = made?.code === code ? made.html : null;
  return (
    <div className="codeblock">
      <div className="codeblock-header">
        <span>{tag.trim() || "text"}</span>
        <CopyButton text={code} />
      </div>
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre>
          <code>{code}</code>
        </pre>
      )}
    </div>
  );
});

const flatten = (node: ReactNode): string =>
  typeof node === "string" || typeof node === "number"
    ? String(node)
    : Array.isArray(node)
      ? node.map(flatten).join("")
      : node && typeof node === "object" && "props" in node
        ? flatten((node as { props: { children?: ReactNode } }).props.children)
        : "";

/** Whether a link target names a workspace file rather than a page. */
function fileTarget(href: string | undefined): string | null {
  if (!href || href.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(href)) return null;
  // `src/main.rs:12` and `src/main.rs#L12` both point at the file.
  return href.replace(/#L\d+$/, "").replace(/:\d+(?::\d+)?$/, "");
}

const components: Components = {
  pre({ children }) {
    const child = Array.isArray(children) ? children[0] : children;
    const props = child && typeof child === "object" && "props" in child ? (child as { props: { className?: string; children?: ReactNode } }).props : {};
    const tag = /language-([\w+#.-]+)/.exec(props.className ?? "")?.[1] ?? "";
    return <CodeBlock code={flatten(children).replace(/\n$/, "")} tag={tag} />;
  },
  code({ className, children, ...props }) {
    // A fenced block is rendered by `pre`; this is inline code.
    if (className?.includes("language-")) return <code className={className} {...props}>{children}</code>;
    return <code {...props}>{children}</code>;
  },
  a({ href, children }) {
    const project = useProject();
    const file = fileTarget(href);
    if (file) {
      return (
        <FileLink path={file} project={project}>
          {children}
        </FileLink>
      );
    }
    return (
      <a
        href={href}
        onClick={(event) => {
          if (href?.startsWith("http")) {
            event.preventDefault();
            void openExternal(href);
          }
        }}
      >
        {children}
      </a>
    );
  },
};

function useProject(): string {
  return useApp((state) => (state.active?.kind === "session" ? (state.sessions[state.active.id]?.project ?? "") : state.active?.kind === "draft" ? state.active.project : ""));
}

/** A path as written in a reply, against `project` when it is relative. */
export function joinPath(path: string, project: string): string {
  if (path.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(path) || !project) return path;
  // Joined the way the project spells its own separators.
  return `${project}${project.includes("\\") ? "\\" : "/"}${path}`;
}

/** A relative path in a reply: opens the file beside the chat. */
function FileLink({ path, project, children }: { path: string; project: string; children: ReactNode }) {
  const open = useApp((state) => state.openFile);
  const absolute = joinPath(path, project);
  return (
    <a
      href={absolute}
      title={t("block.openFile", { path })}
      onClick={(event) => {
        event.preventDefault();
        void open(absolute);
      }}
    >
      {children}
    </a>
  );
}

/** Render assistant markdown. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});

/** Highlight whole-file text for the viewer, with line numbers left to the stylesheet (`.lined`). */
export async function highlightCode(code: string, tag: string): Promise<string | null> {
  const language = languageOf(tag);
  if (!language) return null;
  const instance = await highlighter();
  const loaded = await ensureLanguage(instance, language);
  if (loaded === null) return null;
  try {
    return instance.codeToHtml(code, {
      lang: loaded,
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
    });
  } catch {
    return null;
  }
}

/** Text with no grammar to highlight by: one `line` span per line, as shiki emits. */
function plainHtml(code: string): string {
  const escape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<pre class="shiki"><code>${code.split("\n").map((line) => `<span class="line">${escape(line)}</span>`).join("\n")}</code></pre>`;
}

/** A whole file for the viewer: highlighted where a grammar is known, plain lines otherwise. */
export async function highlightText(code: string, path: string): Promise<string> {
  const language = languageForFile(path);
  return (language ? await highlightCode(code, language) : null) ?? plainHtml(code);
}

/** The shiki id a file name's extension suggests. */
export function languageForFile(path: string): string {
  const extension = path.split(".").at(-1)?.toLowerCase() ?? "";
  const byExtension: Record<string, string> = {
    ts: "typescript", tsx: "tsx", mts: "typescript", cts: "typescript", js: "javascript", jsx: "jsx", mjs: "javascript", cjs: "javascript",
    json: "json", jsonc: "jsonc", py: "python", rs: "rust", go: "go", java: "java", kt: "kotlin", swift: "swift", c: "c", h: "c",
    cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", cs: "csharp", css: "css", scss: "scss", less: "less", html: "html",
    htm: "html", xml: "xml", vue: "vue", svelte: "svelte", yml: "yaml", yaml: "yaml", toml: "toml", ini: "ini", cfg: "ini",
    md: "markdown", markdown: "markdown", sh: "bash", bash: "bash", zsh: "bash", ps1: "powershell", sql: "sql", rb: "ruby",
    php: "php", lua: "lua", dart: "dart", diff: "diff", patch: "diff", makefile: "make", mk: "make", cmakelists: "cmake",
    r: "r", hs: "haskell", ex: "elixir", exs: "elixir", zig: "zig", nix: "nix", dockerfile: "dockerfile", txt: "", text: "",
  };
  const name = path.split(/[\\/]/).at(-1)?.toLowerCase() ?? "";
  if (name === "dockerfile") return "dockerfile";
  if (name === "makefile") return "make";
  if (name === "cmakelists.txt") return "cmake";
  return byExtension[extension] ?? "";
}
