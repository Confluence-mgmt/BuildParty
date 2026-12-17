/** Meta tags for a shared game link (T-29): title, description, cover, so Discord and others unfurl it. */
export interface PageMeta {
  title: string;
  description: string;
  image?: string;
  url?: string;
  noindex?: boolean;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Replaces the page's <title> and adds Open Graph and Twitter card tags before </head>. */
export function injectMeta(html: string, m: PageMeta): string {
  const e = escapeHtml;
  const tags = [
    `<meta name="description" content="${e(m.description)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="BuildParty">`,
    `<meta property="og:title" content="${e(m.title)}">`,
    `<meta property="og:description" content="${e(m.description)}">`,
    m.url ? `<meta property="og:url" content="${e(m.url)}">` : "",
    m.image ? `<meta property="og:image" content="${e(m.image)}">` : "",
    `<meta name="twitter:card" content="${m.image ? "summary_large_image" : "summary"}">`,
    `<meta name="twitter:title" content="${e(m.title)}">`,
    `<meta name="twitter:description" content="${e(m.description)}">`,
    m.image ? `<meta name="twitter:image" content="${e(m.image)}">` : "",
    m.noindex ? `<meta name="robots" content="noindex">` : "",
  ].filter(Boolean);
  // Function replacers: "$&", "$'" and "$`" in a title or pitch stay literal text.
  const title = `<title>${e(m.title)}</title>`;
  let out = html.replace(/<title>[\s\S]*?<\/title>/i, () => title);
  if (!/<title>/i.test(out)) tags.unshift(title);
  const head = `${tags.join("\n    ")}\n  </head>`;
  out = out.replace(/<\/head>/i, () => head);
  return out;
}
