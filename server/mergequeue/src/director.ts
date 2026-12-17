/**
 * The Director's side of a merge conflict (T-23): two lanes edited the same
 * file. First it tries to merge them (separate line ranges merge cleanly).
 * When they really clash, it asks both lane owners through their buddies
 * which version wins:
 *   - both pick the same version: that one;
 *   - one owner doesn't mind (or can't be asked): the other owner's pick;
 *   - nobody minds, they disagree, or nobody answers in time: the live
 *     version stays (players already have it and it passed the gates).
 */
import { merge3 } from "./merge3.ts";
import type { ConflictCase, ConflictResolver, Resolution } from "./types.ts";

export type OwnerAnswer = "mine" | "theirs" | "either";

export interface OwnerQuestion {
  /** One plain sentence the buddy can relay as is. */
  text: string;
  /** The asked owner's own task, and the other one. */
  mine: { taskId: string; title: string };
  theirs: { taskId: string; title: string };
  files: string[];
}

export interface DirectorResolverOptions {
  /** Ask a lane owner (through their buddy). Owners "director" or unknown are not asked. */
  ask: (ownerId: string, q: OwnerQuestion) => Promise<OwnerAnswer>;
  /** A Board notice for each decision. */
  notice?: (text: string) => void;
  /** How long to wait for an owner. Default 10 min; no answer counts as "either". */
  answerTimeoutMs?: number;
}

export class DirectorResolver implements ConflictResolver {
  readonly decisions: { change: string; live: string; resolution: Resolution; answers: Record<string, OwnerAnswer> }[] = [];

  constructor(private readonly o: DirectorResolverOptions) {}

  async resolve(c: ConflictCase): Promise<Resolution> {
    const files = c.files.map((f) => f.path);
    const shown = files.join(", ");
    const merged = new Map<string, Buffer | null>();
    for (const f of c.files) {
      const text = (b: Buffer | null) => (b === null ? null : b.toString("utf8"));
      const m = isText(f.base) && isText(f.live) && isText(f.change) ? merge3(text(f.base), text(f.live), text(f.change)) : { ok: false as const };
      if (!m.ok) break;
      merged.set(f.path, Buffer.from(m.text, "utf8"));
    }
    if (merged.size === c.files.length) {
      return this.done(c, { merged, reason: `"${c.change.title}" and "${c.live.title}" both edit ${shown} in different places: the Director merged them` }, {});
    }

    const answers: Record<string, OwnerAnswer> = {};
    const ask = async (owner: string | undefined, mine: { id: string; title: string }, theirs: { id: string; title: string }) => {
      if (!owner || owner === "director") return "either" as const;
      const q: OwnerQuestion = {
        text: `"${mine.title}" and "${theirs.title}" both change ${shown}. Which version should the game keep: yours, theirs, or either?`,
        mine: { taskId: mine.id, title: mine.title },
        theirs: { taskId: theirs.id, title: theirs.title },
        files,
      };
      const a = await withTimeout(this.o.ask(owner, q).catch(() => "either" as const), this.o.answerTimeoutMs ?? 600_000, "either" as const);
      answers[owner] = a;
      return a;
    };
    const sameOwner = c.change.ownerId && c.change.ownerId === c.live.ownerId;
    const [fromChange, fromLive] = await Promise.all([
      ask(c.change.ownerId, c.change, c.live),
      sameOwner ? Promise.resolve("either" as const) : ask(c.live.ownerId, c.live, c.change),
    ]);
    // Each answer as the version it picks.
    const pick = (a: OwnerAnswer, own: "change" | "live") => (a === "either" ? undefined : a === "mine" ? own : own === "change" ? "live" : "change");
    const a = pick(fromChange, "change");
    const b = pick(fromLive, "live");
    let winner: "change" | "live";
    let why: string;
    if (a && b && a === b) {
      winner = a;
      why = "both owners picked it";
    } else if (a && !b) {
      winner = a;
      why = "its owner picked it and the other didn't mind";
    } else if (b && !a) {
      winner = b;
      why = "its owner picked it and the other didn't mind";
    } else {
      winner = "live";
      why = a && b ? "the owners disagreed, so the version players already have stays" : "nobody minded, so the version players already have stays";
    }
    const kept = winner === "live" ? c.live.title : c.change.title;
    return this.done(c, { winner, reason: `"${c.change.title}" and "${c.live.title}" both change ${shown}: the Director kept "${kept}" (${why})` }, answers);
  }

  private done(c: ConflictCase, r: Resolution, answers: Record<string, OwnerAnswer>): Resolution {
    this.decisions.push({ change: c.change.id, live: c.live.id, resolution: r, answers });
    this.o.notice?.(r.reason + ".");
    return r;
  }
}

function isText(b: Buffer | null): boolean {
  return b === null || !b.subarray(0, 8000).includes(0);
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms);
    t.unref?.();
    p.then((v) => {
      clearTimeout(t);
      resolve(v);
    });
  });
}
