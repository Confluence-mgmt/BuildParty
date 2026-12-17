import qrcode from "qrcode-generator";

/**
 * T-43: a QR code for the invite link, as one SVG path (dark modules) on a
 * light square with a 4-module quiet zone, so a phone camera reads it on the
 * dark theme too. Error correction M survives a cracked screen.
 */
export function qrPath(text: string): { size: number; d: string } {
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const quiet = 4;
  let d = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!qr.isDark(r, c)) continue;
      // Join a run of dark modules on this row into one rectangle.
      let run = 1;
      while (c + run < n && qr.isDark(r, c + run)) run++;
      d += `M${c + quiet} ${r + quiet}h${run}v1h-${run}z`;
      c += run - 1;
    }
  }
  return { size: n + quiet * 2, d };
}
