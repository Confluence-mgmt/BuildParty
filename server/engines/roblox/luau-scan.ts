// T-37: a small Luau lexer shared by the non-visual reviewer's remote scan
// (server/gates/src/nonvisual.ts) and the in-place spec bundle
// (opencloud/bundle.ts). It blanks comments and string contents so keyword
// scans see only code, and counts block keywords. Luau specifics handled:
// long strings and comments ([==[ ]==]), escapes including \z (skips the
// whitespace and newlines after it) and a backslash before a newline, and
// backtick strings whose {...} parts are code again (nested strings and
// braces included). It is a scanner, not a parser: callers treat anything
// it cannot read as unreadable.

export interface Blanked {
  /** The source with comment text and string contents replaced by spaces (same length, newlines kept). */
  code: string;
  /** Strings or comments that never closed (the source does not lex). */
  unterminated: boolean;
}

const space = (s: string) => s.replace(/[^\n]/g, " ");

/** Blanks comments and string contents; keeps quote characters and the code inside backtick {...} parts. */
export function lexLuau(src: string, o: { keepStrings?: boolean } = {}): Blanked {
  const out: string[] = [];
  let unterminated = false;
  let i = 0;
  // Each entry is an open backtick string's brace depth when its {...} part began.
  const interp: number[] = [];
  let braces = 0;

  /** Reads a quoted string body from j (just after the quote) to its closing quote; returns the index after it. */
  const quoted = (q: string, j: number): number => {
    while (j < src.length) {
      const c = src[j];
      if (c === q) return j + 1;
      if (c === "\n") {
        unterminated = true;
        return j;
      }
      if (c === "\\") {
        if (src[j + 1] === "z") {
          j += 2;
          while (j < src.length && /\s/.test(src[j])) j++;
          continue;
        }
        if (src[j + 1] === "\r" && src[j + 2] === "\n") j += 3;
        else j += 2;
        continue;
      }
      j++;
    }
    unterminated = true;
    return j;
  };

  /** Reads backtick text from j to the closing backtick or a `{`; returns [index after, ended at "{"]. */
  const backtickText = (j: number): [number, boolean] => {
    while (j < src.length) {
      const c = src[j];
      if (c === "`") return [j + 1, false];
      if (c === "{") return [j + 1, true];
      if (c === "\n") {
        unterminated = true;
        return [j, false];
      }
      if (c === "\\") {
        if (src[j + 1] === "z") {
          j += 2;
          while (j < src.length && /\s/.test(src[j])) j++;
          continue;
        }
        j += 2;
        continue;
      }
      j++;
    }
    unterminated = true;
    return [j, false];
  };

  const emitText = (from: number, to: number, keepFirst: boolean, keepLast: boolean) => {
    // keep the delimiter characters, blank what is between them
    const s = src.slice(from, to);
    if (s.length === 0) return;
    if (o.keepStrings) {
      out.push(s);
      return;
    }
    const a = keepFirst ? 1 : 0;
    const b = keepLast ? 1 : 0;
    out.push(s.slice(0, a) + space(s.slice(a, s.length - b)) + s.slice(s.length - b));
  };

  while (i < src.length) {
    const c = src[i];
    const rest = src.startsWith("[", i) || src.startsWith("--[", i) ? src.slice(i, i + 200) : "";
    const long = rest.match(/^--\[(=*)\[/) ?? rest.match(/^\[(=*)\[/);
    if (long) {
      const close = `]${long[1]}]`;
      const end = src.indexOf(close, i + long[0].length);
      if (end < 0) unterminated = true;
      const stop = end < 0 ? src.length : end + close.length;
      out.push(space(src.slice(i, stop)));
      i = stop;
      continue;
    }
    if (src.startsWith("--", i)) {
      const end = src.indexOf("\n", i);
      const stop = end < 0 ? src.length : end;
      out.push(space(src.slice(i, stop)));
      i = stop;
      continue;
    }
    if (c === '"' || c === "'") {
      const stop = quoted(c, i + 1);
      emitText(i, stop, true, src[stop - 1] === c && stop - 1 > i);
      i = stop;
      continue;
    }
    if (c === "`") {
      const [stop, brace] = backtickText(i + 1);
      emitText(i, stop, true, stop - 1 > i && (src[stop - 1] === "`" || brace));
      if (brace) {
        interp.push(braces);
        braces++;
      }
      i = stop;
      continue;
    }
    if (c === "{") braces++;
    if (c === "}") {
      braces--;
      if (interp.length && braces === interp.at(-1)) {
        // the end of a {...} part: back into the backtick string's text
        interp.pop();
        const [stop, brace] = backtickText(i + 1);
        emitText(i, stop, true, stop - 1 > i && (src[stop - 1] === "`" || brace));
        if (brace) {
          interp.push(braces);
          braces++;
        }
        i = stop;
        continue;
      }
    }
    out.push(c);
    i++;
  }
  if (interp.length) unterminated = true;
  return { code: out.join(""), unterminated };
}

/** Luau source with comments and string contents blanked (same length, same lines), for keyword scanning. */
export function blankStringsAndComments(src: string): string {
  return lexLuau(src).code;
}

/** Luau source with only comments blanked (strings kept), same length. */
export function blankComments(src: string): string {
  return lexLuau(src, { keepStrings: true }).code;
}

/** Tokens after which `if` starts an expression (`local b = if x then 1 else 2`), which has no `end`. */
const EXPR_BEFORE = /(?:[=(,{[+\-*/%^<>~.#]|\b(?:return|and|or|not|in|until|while|elseif|if))\s*$/;
/** An if-expression earlier on the same line: an `if` right after its `then`/`else` is an expression too. */
const EXPR_IF_ON_LINE = /(?:[=(,{[+\-*/%^<>~.#]|\b(?:return|and|or|not|in|until|while|elseif|if))\s*if\b[^\n]*\b(?:then|else)\s*$/;

/** Is the `if` at index i of blanked code an if-expression (no `end`)? A heuristic over the text before it. */
export function exprIf(code: string, i: number): boolean {
  const before = code.slice(code.lastIndexOf("\n", i - 1) + 1, i);
  return EXPR_BEFORE.test(code.slice(Math.max(0, i - 40), i)) || EXPR_IF_ON_LINE.test(before);
}

const BLOCK = /\b(function|if|do|repeat|end|until)\b/g;

/** Index just after the `end` that closes the block opened by the `function` at `start` (in blanked code); code.length if none. */
export function blockEnd(code: string, start: number): number {
  const re = new RegExp(BLOCK.source, "g");
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    const w = m[1];
    if (w === "if" && exprIf(code, m.index)) continue;
    if (w === "function" || w === "if" || w === "do" || w === "repeat") depth++;
    else depth--;
    if (depth === 0) return m.index + w.length;
  }
  return code.length;
}

/**
 * Whether a whole chunk's blocks balance: every `end`/`until` closes something
 * opened inside the chunk, nothing stays open, and every string and comment
 * closes. Wrapping a balanced chunk in `function() ... end` cannot end the
 * wrapper early. A miscounted if-expression makes this fail, never pass.
 */
export function blocksBalance(src: string): { ok: true } | { ok: false; reason: string } {
  const { code, unterminated } = lexLuau(src);
  if (unterminated) return { ok: false, reason: "a string or comment never closes" };
  const re = new RegExp(BLOCK.source, "g");
  let depth = 0;
  for (let m = re.exec(code); m; m = re.exec(code)) {
    const w = m[1];
    if (w === "if" && exprIf(code, m.index)) continue;
    if (w === "function" || w === "if" || w === "do" || w === "repeat") depth++;
    else depth--;
    if (depth < 0) return { ok: false, reason: `\`${w}\` on line ${code.slice(0, m.index).split("\n").length} closes a block the file never opened` };
  }
  if (depth !== 0) return { ok: false, reason: `${depth} block(s) never close` };
  return { ok: true };
}
