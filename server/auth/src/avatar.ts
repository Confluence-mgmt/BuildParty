/**
 * Generated default avatars (T-27): a 5x5 mirrored pattern in one hue,
 * derived from a seed, rendered as SVG. Stored on the account as `gen:<seed>`;
 * a provider avatar (Discord) is stored as its https URL instead.
 */
import { createHash, randomBytes } from "node:crypto";

export function newAvatarSeed(): string {
  return `gen:${randomBytes(6).toString("hex")}`;
}

export function avatarSvg(seed: string): string {
  const h = createHash("sha256").update(seed).digest();
  const hue = Math.round((h[0]! / 255) * 360);
  const fg = `hsl(${hue} 70% 55%)`;
  const bg = `hsl(${(hue + 180) % 360} 35% 18%)`;
  const cells: string[] = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 3; x++) {
      const on = (h[1 + y * 3 + x]! & 1) === 1;
      if (!on) continue;
      for (const cx of x === 2 ? [2] : [x, 4 - x]) cells.push(`<rect x="${10 + cx * 16}" y="${10 + y * 16}" width="16" height="16"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><rect width="100" height="100" rx="20" fill="${bg}"/><g fill="${fg}">${cells.join("")}</g></svg>`;
}

/** Public URL of an account's avatar. */
export function avatarUrl(accountId: string, avatar: string): string {
  return avatar.startsWith("https://") ? avatar : `/auth/avatar/${encodeURIComponent(accountId)}.svg`;
}
