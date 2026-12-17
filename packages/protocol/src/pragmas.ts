// What the assistant writes, minus what was never meant for the reader.

/**
 * The `<!--pragma[…]-->` comments a middleware module asks the model to
 * append (`@std/session-title`): directives for the host, not output for the
 * reader. Any other HTML comment is the model's own text and passes through.
 * An unclosed pragma stays literal.
 */
export function stripPragmas(text: string): string {
  let out = "";
  let rest = text;
  while (true) {
    const at = rest.indexOf("<!--");
    if (at < 0) break;
    const close = rest.indexOf("-->", at + 4);
    if (close < 0) break;
    const body = rest.slice(at + 4, close);
    if (body.replace(/^\s+/, "").startsWith("pragma[")) {
      // The whitespace that set the pragma apart goes with it.
      out += rest.slice(0, at).replace(/\s+$/, "");
    } else {
      out += rest.slice(0, close + 3);
    }
    rest = rest.slice(close + 3);
  }
  return out + rest;
}

/** `true` once `text` can only be the start of a pragma comment. */
function couldBePragmaPrefix(text: string): boolean {
  const body = text.replace(/^<!--/, "");
  return "pragma[".startsWith(body) || (body.startsWith("pragma[") && !body.includes("-->"));
}

/**
 * Text for display while it streams: [`stripPragmas`], plus a pragma comment
 * still being written (or the `<!--` that might become one) is held back so
 * it never flashes on screen.
 */
export function displayText(text: string): string {
  const stripped = stripPragmas(text);
  const at = stripped.lastIndexOf("<!--");
  if (at >= 0 && couldBePragmaPrefix(stripped.slice(at))) {
    return stripped.slice(0, at).replace(/\s+$/, "");
  }
  return stripped;
}
