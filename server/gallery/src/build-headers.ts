/**
 * Headers for every user-made build (T-29, made the one helper by T-26d).
 *
 * Builds are written by users' agents, so they never run with the site's
 * origin. Every build response carries the iframe sandbox as a CSP (`sandbox
 * allow-scripts ...`, never allow-same-origin): the document gets an opaque
 * origin even when it is opened top-level, so its scripts cannot read the
 * app's localStorage (seat tokens) and the browser sends no SameSite cookie on
 * its requests. Its own fetches (.wasm, .pck, patches) are then cross-origin,
 * hence CORS (`*`, which never carries credentials) and CORP.
 *
 * Gallery games, a party's own /play builds (published or not) and the live
 * world's /party-worlds builds all use these.
 */
export const BUILD_CSP = "sandbox allow-scripts allow-pointer-lock allow-popups; frame-ancestors 'self'";

export const BUILD_HEADERS: Readonly<Record<string, string>> = {
  "content-security-policy": BUILD_CSP,
  "access-control-allow-origin": "*",
  "cross-origin-resource-policy": "cross-origin",
  "x-content-type-options": "nosniff",
};
