import type { ReactNode } from "react";
import { Link } from "react-router";

/**
 * The Markdown the legal pages use: headings, paragraphs, "- " and "1. " lists
 * (with indented continuation lines), "> " quotes, tables, **bold**, `code`
 * and [links](...). Text only, never HTML. Links: /legal/... become app links,
 * https:// opens in a new tab, anything else (and "[placeholder]" without a
 * URL) stays as written.
 */
export function LegalMarkdown({ text }: { text: string }) {
  return <>{blocks(text)}</>;
}

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)|<(https:\/\/[^>\s]+)>/g;
  let last = 0;
  let i = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const k = `${key}-${i++}`;
    let node: ReactNode;
    if (m[1] !== undefined) node = <strong key={k}>{inline(m[1], k)}</strong>;
    else if (m[2] !== undefined) node = <code key={k}>{m[2]}</code>;
    else if (m[5] !== undefined) node = external(m[5], m[5], k);
    else {
      const [label, href] = [m[3]!, m[4]!];
      if (/^\/legal(\/[a-z-]*)?$/.test(href)) node = <Link key={k} to={href}>{label}</Link>;
      else if (/^https:\/\//.test(href)) node = external(href, label, k);
      else continue; // not a link we make: leave the text as written
    }
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(node);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const external = (href: string, label: string, key: string) => (
  <a key={key} href={href} target="_blank" rel="noopener noreferrer">
    {label}
  </a>
);

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());

function blocks(text: string): ReactNode[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: ReactNode[] = [];
  let i = 0;
  const key = () => `b${out.length}`;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      const level = h[1]!.length;
      const k = key();
      const body = inline(h[2]!, k);
      out.push(level === 1 ? <h1 key={k}>{body}</h1> : level === 2 ? <h2 key={k}>{body}</h2> : level === 3 ? <h3 key={k}>{body}</h3> : <h4 key={k}>{body}</h4>);
      i++;
      continue;
    }
    if (line.startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i]!.startsWith(">")) q.push(lines[i++]!.replace(/^>\s?/, ""));
      const k = key();
      out.push(
        <blockquote key={k}>
          <p>{inline(q.join(" "), k)}</p>
        </blockquote>,
      );
      continue;
    }
    if (line.trim().startsWith("|") && lines[i + 1]?.trim().match(/^\|?\s*:?-+/)) {
      const head = cells(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) rows.push(cells(lines[i++]!));
      const k = key();
      out.push(
        <div key={k} className="legal-table">
          <table>
            <thead>
              <tr>
                {head.map((c, j) => (
                  <th key={j} scope="col">
                    {inline(c, `${k}h${j}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {head.map((_, j) => (
                    <td key={j}>{inline(r[j] ?? "", `${k}r${ri}c${j}`)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    const li = /^(\s*)(-|\d+\.)\s+(.*)$/;
    const first = line.match(li);
    if (first) {
      const ordered = first[2] !== "-";
      const items: string[] = [];
      while (i < lines.length) {
        const m = lines[i]!.match(li);
        if (m && (m[2] !== "-") === ordered) items.push(m[3]!);
        else if (items.length && /^\s+\S/.test(lines[i]!)) items[items.length - 1] += ` ${lines[i]!.trim()}`;
        else break;
        i++;
      }
      const k = key();
      const kids = items.map((t, j) => <li key={j}>{inline(t, `${k}-${j}`)}</li>);
      out.push(ordered ? <ol key={k}>{kids}</ol> : <ul key={k}>{kids}</ul>);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^(#{1,4}\s|>|\s*(-|\d+\.)\s|\s*\|)/.test(lines[i]!)) para.push(lines[i++]!.trim());
    if (!para.length) para.push(lines[i++]!.trim());
    const k = key();
    out.push(<p key={k}>{inline(para.join(" "), k)}</p>);
  }
  return out;
}
