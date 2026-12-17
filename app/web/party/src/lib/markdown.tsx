import type { ReactNode } from "react";

/** **bold** and `code` inside a line, as React nodes (never HTML). */
function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] !== undefined ? <strong key={`${key}-${i++}`}>{m[1]}</strong> : <code key={`${key}-${i++}`}>{m[2]}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * The small Markdown the recipe files use (GameSoul.md, style-bible.md):
 * headings, "- " lists, paragraphs, **bold**, `code`. Text only: anything
 * else shows as written, so a recipe can never inject markup.
 */
export function Markdown({ text, headingOffset = 1 }: { text: string; headingOffset?: number }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push(<p key={`p${blocks.length}`}>{inline(para.join(" "), `p${blocks.length}`)}</p>);
    if (list.length)
      blocks.push(
        <ul key={`u${blocks.length}`} className="md-list">
          {list.map((l, i) => (
            <li key={i}>{inline(l, `l${blocks.length}-${i}`)}</li>
          ))}
        </ul>,
      );
    para = [];
    list = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = Math.min(6, h[1]!.length + headingOffset);
      const Tag = `h${level}` as "h2";
      blocks.push(<Tag key={`h${blocks.length}`} className="md-h">{inline(h[2]!, `h${blocks.length}`)}</Tag>);
    } else if (li) {
      if (para.length) flush();
      list.push(li[1]!);
    } else if (!line.trim()) flush();
    else {
      if (list.length) flush();
      para.push(line.trim());
    }
  }
  flush();
  return <div className="md">{blocks}</div>;
}
