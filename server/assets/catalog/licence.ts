// Licence classifier (docs/decisions/0052-asset-licences.md). Takes the
// licence words a pack or API gives and returns the class. Refusal wins:
// any NC, ND, SA, GPL or NoAI marker is X even next to "CC0", and anything
// it does not recognise is X too.
import type { CatalogKind, LicenceClass } from "./types.ts";

export interface Classified {
  class: LicenceClass;
  /** SPDX id or LicenseRef-* when known. */
  spdx: string;
  reason: string;
}

export interface ClassifyInput {
  /** Licence text, SPDX id, URL or name, as the source gives it. */
  licence: string | undefined;
  kind?: CatalogKind;
  /** The asset would be edited by a model (restyle); NoAI then refuses it. */
  modelEdit?: boolean;
  /** Class B needs a name to credit. */
  author?: string;
}

const norm = (s: string) => ` ${s.toLowerCase().replace(/[_]+/g, "-").replace(/\s+/g, " ")} `;

const REFUSE: [RegExp, string][] = [
  [/(all rights reserved|not (in the )?public domain|\bproprietary\b|not cc0|cc0 not\b)/, "rights reserved, not an open licence"],
  [/(by-?nc|noncommercial|non-commercial|non commercial|not for commercial|no commercial|personal use|editorial use|commercial use (is )?(prohibited|not allowed|not permitted)|\bnc\b)/, "non-commercial (NC) licence"],
  [/(by-?nd|noderivatives|no-derivatives|no derivatives|noderivs|no-?derivs?\b|no derivs|no derivative works?|derivative works (are )?not (allowed|permitted)|do not modify|\bnd\b)/, "no-derivatives (ND) licence"],
  [/(by-?sa|sharealike|share-alike|share alike|\bsa\b)/, "share-alike (SA) licence would bind the whole game"],
  [/(\bgpl|\blgpl|\bagpl|gnu general public)/, "GPL art would bind the whole game"],
  [/(\bnoai\b|no-ai|no ai training|not for ai)/, "NoAI asset"],
];

const PRIVATE: [RegExp, string][] = [
  [/(\bfab\b|fab standard|unreal marketplace|quixel)/, "LicenseRef-Fab-Standard"],
  [/mixamo/, "LicenseRef-Mixamo"],
  [/(user upload|uploaded by the user|licenseref-upload|licenseref-user-upload)/, "LicenseRef-User-Upload"],
  [/(\bpaid\b|purchased|royalty-free licence|royalty-free license|licenseref-paid)/, "LicenseRef-Paid"],
];

export function classifyLicence(i: ClassifyInput): Classified {
  const raw = (i.licence ?? "").trim();
  if (!raw) return { class: "X", spdx: "NOASSERTION", reason: "no licence given" };
  let t = norm(raw);
  for (const [re, why] of REFUSE) {
    if (re.test(t)) {
      if (why === "NoAI asset" && !i.modelEdit) continue;
      return { class: "X", spdx: "NOASSERTION", reason: why };
    }
  }
  // The CC-BY legal code itself mentions "the CC0 Public Domain Dedication"
  // in its footer: that is not a second licence.
  const BY = /(cc[- ]?by\b|creative commons attribution|licenses\/by\/|\battribution[- ][34]\.0)/;
  if (BY.test(t)) t = t.replace(/(cc0 public domain dedication|dedicated to the public domain|public domain dedication)/g, " ");
  // One text naming two licence families ("CC0 models, CC-BY textures") is
  // ambiguous per file: refuse it rather than drop a required credit.
  const families = [
    /(cc0|cc-0|publicdomain\/zero|public domain|creative commons zero)/.test(t) && "CC0",
    /(ofl|open font licen[cs]e)/.test(t) && "OFL",
    BY.test(t) && "CC-BY",
    PRIVATE.some(([re]) => re.test(t)) && "private",
  ].filter(Boolean);
  if (families.length > 1) return { class: "X", spdx: "NOASSERTION", reason: `mixed licences (${families.join(" and ")}) in one text: split the pack` };
  if (/(cc0|cc-0|publicdomain\/zero|public domain|creative commons zero)/.test(t)) return { class: "A", spdx: "CC0-1.0", reason: "CC0" };
  if (/(ofl|open font licen[cs]e)/.test(t)) {
    if (i.kind && i.kind !== "font") return { class: "X", spdx: "OFL-1.1", reason: "OFL is accepted for fonts only" };
    return { class: "A", spdx: "OFL-1.1", reason: "OFL font" };
  }
  const by = t.match(/(cc[- ]?by|creative commons attribution|licenses\/by\/|\battribution)[^0-9]{0,4}([34])\.0/);
  if (by || BY.test(t)) {
    const v = by?.[2];
    if (!v) return { class: "X", spdx: "NOASSERTION", reason: "CC-BY without a version (3.0 or 4.0 accepted)" };
    if (!i.author?.trim() || /^(unknown|n\/?a|none|anonymous)$/i.test(i.author.trim())) return { class: "X", spdx: `CC-BY-${v}.0`, reason: "CC-BY with no author to credit" };
    return { class: "B", spdx: `CC-BY-${v}.0`, reason: `CC-BY ${v}.0, credit required` };
  }
  for (const [re, spdx] of PRIVATE) if (re.test(t)) return { class: "C", spdx, reason: "private-only licence (no redistribution)" };
  return { class: "X", spdx: "NOASSERTION", reason: `unknown licence "${raw.slice(0, 60)}"` };
}

/** Credit line in the TASL form: title, author, source link, licence. */
export function creditLine(o: { title: string; author: string; url: string; spdx: string }): string {
  return `"${o.title}" by ${o.author}, ${o.url}, ${o.spdx}`;
}
