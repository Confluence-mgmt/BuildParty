/**
 * Sign-in adapters besides passkeys (T-27, decision 0027). Each provider is
 * active only when its credentials exist; without them it is simply absent
 * from `/auth/providers` and its routes answer 404.
 *
 * Discord: OAuth 2 authorization code flow, scope `identify` only (we read the
 * user id, display name and avatar; no email, no guilds).
 */
export interface ProviderProfile {
  providerUserId: string;
  displayName: string;
  /** https URL, or undefined for a generated avatar. */
  avatarUrl?: string;
}

export interface AuthProvider {
  /** Route segment and stored provider name, e.g. "discord". */
  readonly id: string;
  /** Button label. */
  readonly label: string;
  /** Where to send the browser. `redirectUri` is our callback URL. */
  authorizeUrl(state: string, redirectUri: string): string;
  /** Trades the callback's code for the person's profile. Throws on any failure. */
  exchange(code: string, redirectUri: string): Promise<ProviderProfile>;
}

export interface DiscordOptions {
  clientId: string;
  clientSecret: string;
  /** API base; tests point it at a mock OAuth server. */
  apiBase?: string;
  /** Authorize page base; tests point it at the mock too. */
  authorizeBase?: string;
  fetch?: typeof fetch;
}

export class DiscordProvider implements AuthProvider {
  readonly id = "discord";
  readonly label = "Discord";
  private apiBase: string;
  private authorizeBase: string;
  private fetch: typeof fetch;

  constructor(private o: DiscordOptions) {
    this.apiBase = (o.apiBase ?? "https://discord.com/api/v10").replace(/\/+$/, "");
    this.authorizeBase = o.authorizeBase ?? "https://discord.com/oauth2/authorize";
    this.fetch = o.fetch ?? fetch;
  }

  authorizeUrl(state: string, redirectUri: string): string {
    const q = new URLSearchParams({ response_type: "code", client_id: this.o.clientId, scope: "identify", state, redirect_uri: redirectUri, prompt: "none" });
    return `${this.authorizeBase}?${q}`;
  }

  async exchange(code: string, redirectUri: string): Promise<ProviderProfile> {
    const basic = Buffer.from(`${this.o.clientId}:${this.o.clientSecret}`).toString("base64");
    const tokenRes = await this.fetch(`${this.apiBase}/oauth2/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri }),
    });
    if (!tokenRes.ok) throw new Error(`discord token exchange failed: ${tokenRes.status}`);
    const tok = (await tokenRes.json()) as { access_token?: unknown; token_type?: unknown };
    if (typeof tok.access_token !== "string") throw new Error("discord token response had no access_token");
    const meRes = await this.fetch(`${this.apiBase}/users/@me`, { headers: { authorization: `Bearer ${tok.access_token}` } });
    if (!meRes.ok) throw new Error(`discord profile failed: ${meRes.status}`);
    const me = (await meRes.json()) as { id?: unknown; username?: unknown; global_name?: unknown; avatar?: unknown };
    if (typeof me.id !== "string" || !/^\d{1,30}$/.test(me.id)) throw new Error("discord profile had no id");
    const name = typeof me.global_name === "string" && me.global_name ? me.global_name : typeof me.username === "string" ? me.username : "Discord friend";
    const avatarUrl =
      typeof me.avatar === "string" && /^[a-z0-9_]{1,64}$/i.test(me.avatar) ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.png` : undefined;
    return { providerUserId: me.id, displayName: name.slice(0, 40), avatarUrl };
  }
}

/** The providers whose credentials exist in the environment. */
export function providersFromEnv(env: NodeJS.ProcessEnv = process.env): AuthProvider[] {
  const list: AuthProvider[] = [];
  if (env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET) {
    list.push(
      new DiscordProvider({
        clientId: env.DISCORD_CLIENT_ID,
        clientSecret: env.DISCORD_CLIENT_SECRET,
        apiBase: env.DISCORD_API_BASE || undefined,
        authorizeBase: env.DISCORD_AUTHORIZE_URL || undefined,
      }),
    );
  }
  return list;
}
