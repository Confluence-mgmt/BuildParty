/**
 * The one switch between the mock and the real party server: the server's
 * base URL (HTTP and Colyseus share it). Empty means same origin, which is
 * how the Docker image serves the client (T-17). For the mock:
 *   npm run mock, then VITE_PARTY_SERVER=<the URL it prints> npm run dev
 */
export function partyServerUrl(): string {
  const configured = (import.meta.env.VITE_PARTY_SERVER as string | undefined)?.trim();
  return (configured || window.location.origin).replace(/\/+$/, "");
}
