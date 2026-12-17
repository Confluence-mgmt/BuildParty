/** T-43: first-run flags, per browser. Storage can be off (private mode): then nothing is remembered. */
const TOUR_KEY = "buildparty.tourDone";
const NAME_KEY = "buildparty.lastName";

function store(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export function tourDone(): boolean {
  return store()?.getItem(TOUR_KEY) === "1";
}
export function markTourDone(): void {
  try {
    store()?.setItem(TOUR_KEY, "1");
  } catch {
    /* storage full or off */
  }
}

/** The last name this browser used, so starting a party needs no typing the second time. */
export function lastName(): string | undefined {
  return store()?.getItem(NAME_KEY)?.trim() || undefined;
}
export function rememberName(name: string): void {
  try {
    store()?.setItem(NAME_KEY, name.trim().slice(0, 40));
  } catch {
    /* storage full or off */
  }
}

const ADJ = ["Pixel", "Turbo", "Cosmic", "Sneaky", "Lucky", "Bouncy", "Mega", "Glitchy"];
const NOUN = ["Fox", "Llama", "Comet", "Goblin", "Panda", "Rocket", "Wizard", "Otter"];
/** A friendly name to start with; the host can change it before the lobby opens. */
export function suggestName(rand: () => number = Math.random): string {
  const pick = (a: string[]) => a[Math.floor(rand() * a.length) % a.length]!;
  return `${pick(ADJ)} ${pick(NOUN)}`;
}
