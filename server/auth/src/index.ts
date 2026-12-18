/** @buildparty/auth (T-27): accounts with passkeys, guest claim, sign-in adapters. */
export { createAuth, DEVICE_COOKIE, deviceLabel, Seat, SESSION_COOKIE, type Auth, type AuthOptions, type GameSummary, type PartyDirectory } from "./router.ts";
export { AuthStore, AUTH_DDL } from "./store.ts";
export { DiscordProvider, providersFromEnv, type AuthProvider, type ProviderProfile } from "./providers.ts";
export { avatarSvg, avatarUrl } from "./avatar.ts";
export { clientAddress, deployOriginFromEnv, parsePublicUrl, parseTrustedProxy, requestOrigin, type DeployOrigin, type TrustedProxy } from "./origin.ts";
export { isTicket, newWorldSigningKey, ticketKey, Tickets, TICKET_PREFIX, TICKET_TTL_SECONDS, WORLD_TICKET_SKEW_SECONDS, WORLD_TICKET_TTL_SECONDS, worldSigningKey, type Ticket, type TicketCheck, type TicketUse } from "./ticket.ts";
