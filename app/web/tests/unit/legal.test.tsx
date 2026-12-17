// T-42: legal pages, licence page, footer, sign-up consent, cookie notice, game licences.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  COOKIE_NOTICE_KEY,
  CookieNotice,
  GameLicences,
  LegalDoc,
  LegalIndex,
  LicencesPage,
  SignupConsent,
  SiteFooter,
} from "../../legal/LegalPages";
import { LegalMarkdown } from "../../legal/LegalMarkdown";
import { LEGAL_PAGES } from "../../legal/pages";
import { AccountPage } from "../../party/src/components/AccountPage";
import type { AccountApi } from "../../party/src/net/account";
import licences from "virtual:bp-licenses";

function at(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/legal" element={<LegalIndex />} />
        <Route path="/legal/licenses" element={<LicencesPage />} />
        <Route path="/legal/:page" element={<LegalDoc />} />
      </Routes>
      <SiteFooter />
    </MemoryRouter>,
  );
}

describe("legal pages", () => {
  it("has the five pages the brief asks for, plus cookies", () => {
    expect(LEGAL_PAGES.map((p) => p.slug)).toEqual(["terms", "privacy", "content", "ai", "acceptable-use", "cookies"]);
  });

  it.each(LEGAL_PAGES.map((p) => [p.slug, p.title]))("/legal/%s renders %s with the draft banner", (slug, title) => {
    at(`/legal/${slug}`);
    expect(screen.getByRole("heading", { level: 1, name: title })).toBeInTheDocument();
    const banner = screen.getByRole("note", { name: "Draft" });
    expect(banner).toHaveTextContent("DRAFT, needs lawyer review");
    expect(banner).toHaveTextContent("Not legal advice");
    // The Markdown's own draft blockquote is not shown twice.
    expect(screen.getAllByText(/needs lawyer review/)).toHaveLength(1);
  });

  it("the Content Policy page is T-31's docs/policy/content.md", () => {
    at("/legal/content");
    expect(screen.getByText(/Sexual content involving minors/)).toBeInTheDocument();
  });

  it("the privacy page covers what we store, processors and no ad tracking", () => {
    at("/legal/privacy");
    for (const t of [/Passkeys/, /Chats/, /Game content/, /Screenshots/, /Logs/, /Anthropic/, /No ad tracking/]) expect(screen.getAllByText(t).length).toBeGreaterThan(0);
    expect(screen.getAllByRole("table").length).toBeGreaterThanOrEqual(2);
  });

  it("no page claims compliance with a law", () => {
    for (const p of LEGAL_PAGES) expect(p.text).not.toMatch(/\b(we|BuildParty) (are|is) (fully )?(GDPR|COPPA|CCPA|DSA)[- ]compliant|complies with (the )?(GDPR|COPPA|CCPA)/i);
  });

  it("an unknown page says so and links to the index", () => {
    at("/legal/nope");
    expect(screen.getByText(/No legal page called/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All legal pages" })).toHaveAttribute("href", "/legal");
  });

  it("the index lists every page and the licences", () => {
    at("/legal");
    const main = screen.getByRole("main");
    for (const p of LEGAL_PAGES) expect(within(main).getByRole("link", { name: p.title })).toHaveAttribute("href", `/legal/${p.slug}`);
    expect(within(main).getByRole("link", { name: "Third-party licences" })).toHaveAttribute("href", "/legal/licenses");
  });
});

describe("legal markdown", () => {
  it("links: /legal paths are app links, https opens a new tab, anything else stays text", () => {
    render(
      <MemoryRouter>
        <LegalMarkdown text={"See [Privacy](/legal/privacy), [site](https://example.com) and [bad](javascript:alert(1)) and [Company legal name]."} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/legal/privacy");
    const ext = screen.getByRole("link", { name: "site" });
    expect(ext).toHaveAttribute("href", "https://example.com");
    expect(ext).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByRole("link", { name: "bad" })).toBeNull();
    expect(screen.getByText(/\[bad\]\(javascript:alert\(1\)\)/)).toBeInTheDocument();
    expect(screen.getByText(/\[Company legal name\]/)).toBeInTheDocument();
  });

  it("never renders HTML from the text", () => {
    const { container } = render(
      <MemoryRouter>
        <LegalMarkdown text={"<img src=x onerror=alert(1)> **bold**"} />
      </MemoryRouter>,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("strong")).toHaveTextContent("bold");
  });

  it("tables, numbered lists and headings", () => {
    render(
      <MemoryRouter>
        <LegalMarkdown text={"## Two\n\n| A | B |\n|---|---|\n| `x` | y |\n\n1. one\n2. two\n   more"} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Two" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "A" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "x" })).toBeInTheDocument();
    expect(screen.getByRole("list").tagName).toBe("OL");
    expect(screen.getByText("two more")).toBeInTheDocument();
  });
});

describe("licence page", () => {
  it("is built from the real repo at build time (vendor, npm, tools, kits)", () => {
    expect(licences.vendor.some((v) => v.name === "summer")).toBe(true);
    expect(licences.npm.some((p) => p.name === "react")).toBe(true);
    expect(licences.tools.some((t) => t.name === "Godot Engine")).toBe(true);
    expect(licences.kits.length).toBeGreaterThanOrEqual(3);
  });

  it("shows every section and filters packages", async () => {
    at("/legal/licenses");
    expect(screen.getByRole("heading", { level: 1, name: "Third-party licences" })).toBeInTheDocument();
    await screen.findByRole("heading", { level: 2, name: "Borrowed code and art" });
    for (const h of ["Borrowed code and art", "Engines and tools", "Game kits", "Software packages"]) expect(screen.getByRole("heading", { level: 2, name: h })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Godot Engine" })).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Rojo" })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Find a package"), "react-dom");
    const table = screen.getByRole("table", { name: "Software packages" });
    expect(within(table).getAllByRole("row")).toHaveLength(2); // header + react-dom
    expect(within(table).getByText("react-dom")).toBeInTheDocument();
  });
});

describe("footer", () => {
  it("links every legal page and the licences", () => {
    at("/legal");
    const footer = screen.getByRole("contentinfo");
    for (const name of ["Terms", "Privacy", "Content Policy", "AI content", "Acceptable Use", "Cookies", "Licences"]) expect(within(footer).getByRole("link", { name })).toBeInTheDocument();
    expect(within(footer).getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/legal/terms");
    expect(within(footer).getByRole("link", { name: "Licences" })).toHaveAttribute("href", "/legal/licenses");
  });
});

describe("cookie notice", () => {
  beforeEach(() => localStorage.clear());

  it("says essential cookies only, no tracking, links the cookie page, and stays closed", async () => {
    const { unmount } = render(
      <MemoryRouter>
        <CookieNotice />
      </MemoryRouter>,
    );
    const notice = screen.getByRole("region", { name: "Cookies" });
    expect(notice).toHaveTextContent(/only essential cookies/i);
    expect(notice).toHaveTextContent(/no tracking/i);
    expect(within(notice).getByRole("link", { name: /cookie/i })).toHaveAttribute("href", "/legal/cookies");
    await userEvent.click(within(notice).getByRole("button", { name: "OK" }));
    expect(screen.queryByRole("region", { name: "Cookies" })).toBeNull();
    expect(localStorage.getItem(COOKIE_NOTICE_KEY)).toBe("1");
    unmount();
    render(
      <MemoryRouter>
        <CookieNotice />
      </MemoryRouter>,
    );
    expect(screen.queryByRole("region", { name: "Cookies" })).toBeNull();
  });

  it("never sets a cookie itself", async () => {
    render(
      <MemoryRouter>
        <CookieNotice />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(document.cookie).toBe("");
  });
});

describe("sign-up consent", () => {
  it("the line links the Terms and the Privacy Policy", () => {
    render(
      <MemoryRouter>
        <SignupConsent />
      </MemoryRouter>,
    );
    expect(screen.getByText(/By saving your stuff you agree to/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/legal/terms");
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/legal/privacy");
  });

  it("shows on the passkey sign-up form, not when signed in", async () => {
    localStorage.clear();
    const api = {
      me: vi.fn(async () => ({ account: null, providers: [{ id: "passkey", label: "Passkey" }] })),
      providerUrl: (id: string) => `/auth/oauth/${id}/start`,
    } as unknown as AccountApi;
    render(
      <MemoryRouter initialEntries={["/account"]}>
        <Routes>
          <Route path="/account" element={<AccountPage api={api} />} />
        </Routes>
      </MemoryRouter>,
    );
    const save = await screen.findByRole("button", { name: "Save my stuff" });
    const form = save.closest("form")!;
    expect(within(form).getByText(/By saving your stuff you agree to/)).toBeInTheDocument();
  });
});

describe("game page licences", () => {
  it("loads the recipe's asset manifest on open and groups licences", async () => {
    const load = vi.fn(async () => [
      { file: "assets/hero.png", license: "BuildParty placeholder: no third-party rights" },
      { file: "assets/coin.png", license: "BuildParty placeholder: no third-party rights" },
      { file: "assets/sky.png", license: "FLUX.1 [schnell] (Apache-2.0) on fal.ai" },
      { file: "assets/old.png" },
    ]);
    render(
      <MemoryRouter>
        <GameLicences load={load} />
      </MemoryRouter>,
    );
    expect(load).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Licences"));
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    const list = await screen.findByRole("list", { name: "Asset licences" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("BuildParty placeholder: no third-party rights (2 files)");
    expect(within(list).getByText(/Not recorded/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Third-party licences/ })).toHaveAttribute("href", "/legal/licenses");
  });

  it("says when a game has no generated assets, and when loading fails", async () => {
    const { unmount } = render(
      <MemoryRouter>
        <GameLicences load={async () => []} />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByText("Licences"));
    expect(await screen.findByText(/No generated assets/)).toBeInTheDocument();
    unmount();
    render(
      <MemoryRouter>
        <GameLicences load={async () => Promise.reject(new Error("nope"))} />
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByText("Licences"));
    expect(await screen.findByText(/Couldn't load/)).toBeInTheDocument();
  });
});
