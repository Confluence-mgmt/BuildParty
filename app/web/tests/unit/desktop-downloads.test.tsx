import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DesktopDownloads } from "../../party/src/components/DesktopDownloads";
import type { DesktopLink } from "../../party/src/net/gallery";

const links: DesktopLink[] = [
  { platform: "windows", label: "Windows", url: "/games/g/desktop/windows?version=bp-v2", unsigned: false },
  { platform: "linux", label: "Linux", url: "/games/g/desktop/linux?version=bp-v2", unsigned: false },
  { platform: "macos", label: "macOS (unsigned)", url: "/games/g/desktop/macos?version=bp-v2", unsigned: true, note: "Not signed or notarized by Apple." },
];

describe("Desktop download (T-45)", () => {
  it("shows Windows, Linux and macOS marked unsigned", () => {
    render(<DesktopDownloads links={links} />);
    expect(screen.getByRole("group", { name: "Desktop download" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Windows" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Linux" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "macOS (unsigned)" }).getAttribute("title")).toMatch(/notarized/);
    expect(screen.getByText(/not signed by Apple/)).toBeTruthy();
  });

  it("asks the server to get ready, shows Building while it works, then downloads", async () => {
    const answers = [202, 202, 200];
    const fetcher = vi.fn(async () => new Response("{}", { status: answers.shift() ?? 200 }));
    const go = vi.fn();
    render(<DesktopDownloads links={links} fetcher={fetcher} go={go} pollMs={1} />);
    await userEvent.click(screen.getByRole("button", { name: "Linux" }));
    await waitFor(() => expect(go).toHaveBeenCalledWith("/games/g/desktop/linux?version=bp-v2"));
    expect(fetcher).toHaveBeenCalledWith("/games/g/desktop/linux?version=bp-v2&prepare=1");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("button", { name: "Linux" })).toBeTruthy();
  });

  it("says so when the build failed", async () => {
    const go = vi.fn();
    render(<DesktopDownloads links={links} fetcher={async () => new Response("{}", { status: 409 })} go={go} pollMs={1} />);
    await userEvent.click(screen.getByRole("button", { name: "Windows" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/did not work/));
    expect(go).not.toHaveBeenCalled();
  });

  it("shows nothing without links", () => {
    const { container } = render(<DesktopDownloads links={[]} />);
    expect(container.textContent).toBe("");
  });
});
