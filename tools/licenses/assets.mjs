// T-42: asset licences of one game from its .buildparty/assets.json. No Node
// imports: the web app's game page uses this too (app/web/legal/LegalPages.tsx).

/** Asset licences of one game, grouped: [{ license, files[] }], biggest group first. */
export function assetLicences(assets) {
  const groups = new Map();
  for (const a of assets ?? []) {
    const lic = String(a?.license ?? "").trim() || "Not recorded";
    const g = groups.get(lic) ?? [];
    g.push(String(a?.file ?? "?"));
    groups.set(lic, g);
  }
  return [...groups.entries()]
    .map(([license, files]) => ({ license, files: files.sort() }))
    .sort((a, b) => b.files.length - a.files.length || a.license.localeCompare(b.license));
}
