import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AdminPage, ContentLevelPicker, PolicyNotice, ReportButton } from "../../party/src/components/Safety";
import { HttpError, type PartyLevelApi, type Policy, type QueueGame, type SafetyApi } from "../../party/src/net/safety";

const policy: Policy = {
  markdown: "# What can go in a published game",
  categories: [
    { id: "hate", label: "hate" },
    { id: "ip", label: "someone else's game or brand" },
  ],
  levels: [
    { id: "everyone", label: "Everyone", summary: "Cartoon action." },
    { id: "teen", label: "Teen", summary: "A little blood." },
    { id: "mature", label: "Mature", summary: "Gore." },
  ],
  reasons: [
    { id: "hate", label: "Hate" },
    { id: "copyright", label: "Copies someone else's game or brand" },
  ],
};

const slime: QueueGame = {
  gameId: "slime-race",
  title: "Slime Race",
  ownerAccountIds: ["a_owner"],
  ownersBanned: [],
  state: "hidden",
  autoHidden: true,
  reporters: 3,
  reasons: { hate: 2, other: 1 },
  reports: [{ reason: "hate", text: "slur on the win screen", at: 1 }],
};

function api(over: Partial<SafetyApi> = {}): SafetyApi {
  return {
    policy: vi.fn(async () => policy),
    report: vi.fn(async () => ({ hidden: false, already: false })),
    viewerLevel: vi.fn(async () => "everyone" as const),
    setViewerLevel: vi.fn(async (l) => l),
    queue: vi.fn(async () => ({ threshold: 3, games: [slime] })),
    audit: vi.fn(async () => ({ entries: [{ seq: 1, at: 1, actor: "system", action: "auto-hide", targetKind: "game" as const, targetId: "slime-race", note: "3 people reported it" }], intact: true })),
    act: vi.fn(async () => {}),
    ban: vi.fn(async () => {}),
    ...over,
  };
}

describe("admin page", () => {
  it("lists reported games with their reasons and runs hide, restore, unpublish and ban", async () => {
    const a = api();
    render(<AdminPage api={a} />);
    const row = await screen.findByRole("listitem", { name: "Slime Race" });
    expect(within(row).getByText("hidden by reports")).toBeInTheDocument();
    expect(within(row).getByText("3 reporters")).toBeInTheDocument();
    // UI-6: the first case is open on the right, with one action row.
    const card = screen.getByRole("region", { name: "Case: Slime Race" });
    expect(within(card).getByText(/3 reporters · hate ×2, other ×1/)).toBeInTheDocument();
    expect(within(card).getByText(/slur on the win screen/)).toBeInTheDocument();
    expect(screen.getAllByRole("group", { name: "Actions" })).toHaveLength(1);
    expect(within(card).queryByRole("button", { name: "Hide" })).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Restore" }));
    expect(a.act).toHaveBeenCalledWith("slime-race", "restore");
    await userEvent.click(within(card).getByRole("button", { name: "Unpublish" }));
    expect(a.act).toHaveBeenCalledWith("slime-race", "unpublish");
    await userEvent.click(within(card).getByRole("button", { name: "Ban a_owner from publishing" }));
    expect(a.ban).toHaveBeenCalledWith("a_owner", "from the queue: Slime Race");
    expect(screen.getByRole("region", { name: "Audit log" })).toHaveTextContent("system · auto-hide game slime-race · 3 people reported it");
  });

  it("UI-6: picking a game in the queue opens its case", async () => {
    const kart: QueueGame = { ...slime, gameId: "kart", title: "Copy Kart", state: "visible", autoHidden: false, reporters: 1, reasons: { copyright: 1 }, reports: [] };
    const a = api({ queue: vi.fn(async () => ({ threshold: 3, games: [slime, kart] })) });
    render(<AdminPage api={a} />);
    const row = await screen.findByRole("listitem", { name: "Copy Kart" });
    await userEvent.click(within(row).getByRole("button"));
    const card = screen.getByRole("region", { name: "Case: Copy Kart" });
    await userEvent.click(within(card).getByRole("button", { name: "Hide" }));
    expect(a.act).toHaveBeenCalledWith("kart", "hide");
    expect(screen.queryByRole("region", { name: "Case: Slime Race" })).toBeNull();
  });

  it("tells a non-admin (403) and a signed-out person (401) what is going on", async () => {
    render(<AdminPage api={api({ queue: vi.fn(async () => Promise.reject(new HttpError(403, "admins only"))) })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("This page is for admins only.");
  });

  it("says when the audit chain is broken", async () => {
    render(<AdminPage api={api({ audit: vi.fn(async () => ({ entries: [], intact: false })) })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/chain is broken/);
  });

  it("signed out", async () => {
    render(<AdminPage api={api({ queue: vi.fn(async () => Promise.reject(new HttpError(401, "sign in first"))) })} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in with an admin account");
  });
});

describe("report button", () => {
  it("opens a reason form, needs a reason, and sends reason and text", async () => {
    const a = api();
    render(<ReportButton api={a} gameId="slime-race" />);
    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    const send = await screen.findByRole("button", { name: "Send report" });
    expect(send).toBeDisabled();
    await userEvent.click(await screen.findByRole("radio", { name: "Hate" }));
    await userEvent.type(screen.getByLabelText("Tell us more (optional)"), "slur on the win screen");
    await userEvent.click(send);
    expect(a.report).toHaveBeenCalledWith("slime-race", "hate", "slur on the win screen");
    expect(await screen.findByRole("status")).toHaveTextContent("Thanks. An admin will look at it.");
  });

  it("asks a signed-out person to sign in", async () => {
    render(<ReportButton api={api({ report: vi.fn(async () => Promise.reject(new HttpError(401, "sign in first"))) })} gameId="g" />);
    await userEvent.click(screen.getByRole("button", { name: "Report" }));
    await userEvent.click(await screen.findByRole("radio", { name: "Hate" }));
    await userEvent.click(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Sign in to report a game.");
  });
});

describe("policy and content level", () => {
  it("shows the never-allowed list and the levels at publish time", async () => {
    render(<PolicyNotice api={api()} />);
    const box = await screen.findByRole("region", { name: "Publishing rules" });
    expect(box).toHaveTextContent("someone else's game or brand");
    expect(box).toHaveTextContent("Teen: A little blood.");
  });

  it("the host's picker reads and sets the party level", async () => {
    const lv: PartyLevelApi = { get: vi.fn(async () => "everyone" as const), set: vi.fn(async (l) => l) };
    render(<ContentLevelPicker api={lv} />);
    const select = await screen.findByLabelText("Content level");
    await waitFor(() => expect(select).not.toBeDisabled());
    await userEvent.selectOptions(select, "teen");
    expect(lv.set).toHaveBeenCalledWith("teen");
    await waitFor(() => expect(select).toHaveValue("teen"));
  });
});

describe("content level picker without a safety server", () => {
  it("hides itself instead of showing an error", async () => {
    const lv: PartyLevelApi = { get: vi.fn(async () => Promise.reject(new HttpError(404, "Not Found"))), set: vi.fn() };
    const { container } = render(<ContentLevelPicker api={lv} />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
