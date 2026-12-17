// The safety service (T-31) on the party server: publish checks, content
// levels, reports with an auto-hide threshold, the admin queue and its audit
// log. Routes (mounted at /safety):
//
// - GET  /safety/policy                       the rules shown at publish time, levels, report reasons
// - GET  /safety/me/level                     the viewer's gallery level (everyone when signed out)
// - PUT  /safety/me/level        {level}      signed in + CSRF
// - GET  /safety/levels/party/:partyId        the party's level
// - PUT  /safety/levels/party/:partyId {level} host token (Authorization: Bearer)
// - POST /safety/reports         {gameId, reason, text}  signed in + CSRF, rate limited per account
// - GET  /safety/admin/queue                  admins only
// - GET  /safety/admin/audit                  admins only
// - GET  /safety/admin/bans                   admins only
// - POST /safety/admin/games/:gameId/(hide|restore|unpublish) {note?}   admins only + CSRF
// - POST /safety/admin/accounts/:accountId/(ban|unban)        {note?}   admins only + CSRF
//
// T-29's gallery calls `checks.run()` before publishing and hands its report
// route to `report()`; this module calls back through `GalleryControl` to hide
// or unpublish. Games are keyed by the gallery's id (its slug).
import express, { type Request, type Response, type Router } from "express";
import type Database from "better-sqlite3";
import { z } from "zod";
import type { SafetyClassifier } from "./classifier.ts";
import { createPublishChecks, type PublishChecks } from "./checks.ts";
import { LEVEL_LABEL, LEVEL_SUMMARY, LEVELS, type ContentLevel } from "./levels.ts";
import { CATEGORIES, CATEGORY_LABEL, policyText } from "./policy.ts";
import { REPORT_REASON_LABEL, REPORT_REASONS, SafetyStore, type AdminAction, type ReportReason } from "./store.ts";

/** The account fields safety needs (T-27's Account fits). */
export interface SafetyAccount {
  id: string;
  isAdmin: boolean;
}

/** What safety needs from T-27 auth. */
export interface SafetyAuth {
  /** Signed-in account for reads (no CSRF needed), or undefined. */
  accountFor(req: Request): SafetyAccount | undefined;
  /** Signed-in account for a mutating request, with the same origin and CSRF checks as /auth; answers 401/403/415 itself. */
  requireAccount(req: Request, res: Response): SafetyAccount | undefined;
}

/** What safety calls on the gallery (T-29). */
export interface GalleryControl {
  setHidden(gameId: string, hidden: boolean): void | Promise<void>;
  unpublish(gameId: string): void | Promise<void>;
}

export interface GameInfo {
  title: string;
  /** Accounts that published or host the game (the admin can ban them from the queue). */
  ownerAccountIds: string[];
}

export interface SafetyOptions {
  sqlite: Database.Database;
  auth: SafetyAuth;
  /** The model check; a factory gives each publish its own spend cap. */
  classifier: SafetyClassifier | (() => SafetyClassifier);
  gallery?: GalleryControl;
  /** The game's title and owners for the admin queue; undefined = unknown game (reports get 404). */
  describe?: (gameId: string) => GameInfo | undefined;
  /** Party host check for setting a party's level. */
  isPartyHost?: (partyId: string, hostToken: string) => boolean;
  /** Distinct reporters that hide a game pending review. Default 3 (SAFETY_REPORT_THRESHOLD). */
  reportThreshold?: number;
  /** Reports one account may file per hour and per day. */
  reportsPerHour?: number;
  reportsPerDay?: number;
  now?: () => number;
  log?: (line: string) => void;
}

export interface Safety {
  store: SafetyStore;
  checks: PublishChecks;
  router: Router;
  /** T-29's report route: body {reason, text}; writes the response itself. */
  report(req: Request, res: Response, gameId: string): Promise<void>;
  /** Run an admin action (routes use it; exported for tests and tools). */
  moderate(actorId: string, action: AdminAction, targetId: string, note?: string): Promise<void>;
  /** False when moderation took the game out of the gallery. */
  isListed(gameId: string): boolean;
  /** For buddies and asset generation (T-12, T-25). */
  partyLevel(partyId: string): ContentLevel;
}

const Level = z.enum(LEVELS);
const LevelBody = z.object({ level: Level }).strict();
const ReportBody = z.object({ reason: z.enum(REPORT_REASONS), text: z.string().trim().max(500).default("") }).strict();
const ReportRouteBody = ReportBody.extend({ gameId: z.string().min(1).max(120) }).strict();
const NoteBody = z.object({ note: z.string().trim().max(500).optional() }).strict();
const Id = /^[A-Za-z0-9_.:-]{1,120}$/;

export function createSafety(o: SafetyOptions): Safety {
  const now = o.now ?? (() => Date.now());
  const store = new SafetyStore(o.sqlite, now);
  const log = o.log ?? ((l: string) => process.stderr.write(`[safety] ${l}\n`));
  const threshold = Math.max(1, o.reportThreshold ?? (Number(process.env.SAFETY_REPORT_THRESHOLD) || 3));
  const perHour = o.reportsPerHour ?? 5;
  const perDay = o.reportsPerDay ?? 20;
  const checks = createPublishChecks({ classifier: o.classifier, isBanned: (id) => store.isBanned(id) });

  const moderate = async (actorId: string, action: AdminAction, targetId: string, note = ""): Promise<void> => {
    switch (action) {
      case "hide":
        await o.gallery?.setHidden(targetId, true);
        store.setGameState(targetId, "hidden");
        store.resolveReports(targetId, "hidden");
        break;
      case "restore":
        await o.gallery?.setHidden(targetId, false);
        store.setGameState(targetId, "visible");
        store.resolveReports(targetId, "restored");
        break;
      case "unpublish":
        await o.gallery?.unpublish(targetId);
        store.setGameState(targetId, "unpublished");
        store.resolveReports(targetId, "unpublished");
        break;
      case "ban":
        store.ban(targetId, note, actorId);
        break;
      case "unban":
        store.unban(targetId);
        break;
    }
    store.audit({ actor: actorId, action, targetKind: action === "ban" || action === "unban" ? "account" : "game", targetId, note });
    log(`${actorId} ${action} ${targetId}`);
  };

  /** Files a report; auto-hides at the threshold. */
  const fileReport = async (res: Response, reporterId: string, gameId: string, reason: ReportReason, text: string) => {
    // Without the gallery's game list nothing is reportable (no made-up ids filling the queue).
    if (!o.describe) return void res.status(503).json({ error: "reports open when the gallery is on" });
    if (!Id.test(gameId) || !o.describe(gameId)) return void res.status(404).json({ error: "no such game" });
    const t = now();
    if (store.reportsSince(reporterId, t - 3600_000) >= perHour || store.reportsSince(reporterId, t - 86_400_000) >= perDay) {
      return void res.status(429).json({ error: "You've sent a lot of reports. Try again later." });
    }
    const r = store.addReport(gameId, reporterId, reason, text);
    if (r === "added" && store.gameState(gameId).state === "visible") {
      const n = store.autoHideReporters(gameId);
      // The conditional update picks one winner when reports arrive together.
      if (n >= threshold && store.hideIfVisible(gameId, true)) {
        try {
          await o.gallery?.setHidden(gameId, true);
        } catch (e) {
          store.setGameState(gameId, "visible");
          throw e;
        }
        store.audit({ actor: "system", action: "auto-hide", targetKind: "game", targetId: gameId, note: `${n} people reported it` });
        log(`auto-hid ${gameId} after ${n} reports`);
      }
    }
    res.status(r === "added" ? 201 : 200).json({ ok: true, already: r === "already", hidden: store.gameState(gameId).state !== "visible" });
  };

  const report = async (req: Request, res: Response, gameId: string): Promise<void> => {
    const a = o.auth.requireAccount(req, res);
    if (!a) return;
    const b = ReportBody.safeParse(req.body ?? {});
    if (!b.success) return void res.status(400).json({ error: "pick a reason (text up to 500 characters)" });
    await fileReport(res, a.id, gameId, b.data.reason, b.data.text);
  };

  /** Admins only: 401 signed out, 403 for everyone else. */
  const admin = (req: Request, res: Response): SafetyAccount | undefined => {
    const a = req.method === "GET" ? o.auth.accountFor(req) : o.auth.requireAccount(req, res);
    if (res.headersSent) return undefined;
    if (!a) return void res.status(401).json({ error: "sign in first" });
    if (!a.isAdmin) return void res.status(403).json({ error: "admins only" });
    return a;
  };

  const router = express.Router();
  router.use(express.json({ limit: "16kb" }));

  router.get("/policy", (_req, res) => {
    res.json({
      markdown: policyText(),
      categories: CATEGORIES.map((id) => ({ id, label: CATEGORY_LABEL[id] })),
      levels: LEVELS.map((id) => ({ id, label: LEVEL_LABEL[id], summary: LEVEL_SUMMARY[id] })),
      reasons: REPORT_REASONS.map((id) => ({ id, label: REPORT_REASON_LABEL[id] })),
    });
  });

  router.get("/me/level", (req, res) => void res.json({ level: store.viewerLevel(o.auth.accountFor(req)?.id) }));
  router.put("/me/level", (req, res) => {
    const a = o.auth.requireAccount(req, res);
    if (!a) return;
    const b = LevelBody.safeParse(req.body ?? {});
    if (!b.success) return void res.status(400).json({ error: "level is everyone, teen or mature" });
    store.setLevel("viewer", a.id, b.data.level);
    res.json({ level: b.data.level });
  });

  router.get("/levels/party/:partyId", (req, res) => void res.json({ level: store.partyLevel(String(req.params.partyId)) }));
  router.put("/levels/party/:partyId", (req, res) => {
    const partyId = String(req.params.partyId);
    const h = req.get("authorization") ?? "";
    const token = h.startsWith("Bearer ") ? h.slice(7).trim() : "";
    if (!token || !o.isPartyHost?.(partyId, token)) return void res.status(403).json({ error: "host token required" });
    const b = LevelBody.safeParse(req.body ?? {});
    if (!b.success) return void res.status(400).json({ error: "level is everyone, teen or mature" });
    store.setLevel("party", partyId, b.data.level);
    res.json({ level: b.data.level });
  });

  router.post("/reports", async (req, res) => {
    const a = o.auth.requireAccount(req, res);
    if (!a) return;
    const b = ReportRouteBody.safeParse(req.body ?? {});
    if (!b.success) return void res.status(400).json({ error: "pick a reason (text up to 500 characters)" });
    await fileReport(res, a.id, b.data.gameId, b.data.reason, b.data.text);
  });

  router.get("/admin/queue", (req, res) => {
    if (!admin(req, res)) return;
    const games = store.queueGameIds().map((gameId) => {
      const open = store.reports(gameId, "open");
      const reasons: Record<string, number> = {};
      for (const r of open) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
      const info = o.describe?.(gameId);
      const st = store.gameState(gameId);
      return {
        gameId,
        title: info?.title ?? gameId,
        ownerAccountIds: info?.ownerAccountIds ?? [],
        ownersBanned: (info?.ownerAccountIds ?? []).filter((id) => store.isBanned(id)),
        state: st.state,
        autoHidden: st.auto,
        reporters: new Set(open.map((r) => r.reporterId)).size,
        reasons,
        reports: open.slice(0, 10).map((r) => ({ reason: r.reason, text: r.text, at: r.createdAt })),
      };
    });
    res.json({ threshold, games });
  });

  router.get("/admin/audit", (req, res) => {
    if (!admin(req, res)) return;
    res.json({ entries: store.auditLog(200), intact: store.verifyAudit() });
  });

  router.get("/admin/bans", (req, res) => {
    if (!admin(req, res)) return;
    res.json({ bans: store.bans() });
  });

  router.post("/admin/games/:gameId/:action", async (req, res) => {
    const a = admin(req, res);
    if (!a) return;
    const action = String(req.params.action);
    const gameId = String(req.params.gameId);
    if (action !== "hide" && action !== "restore" && action !== "unpublish") return void res.status(404).json({ error: "unknown action" });
    if (!Id.test(gameId)) return void res.status(400).json({ error: "bad game id" });
    const b = NoteBody.safeParse(req.body ?? {});
    if (!b.success) return void res.status(400).json({ error: "note up to 500 characters" });
    await moderate(a.id, action, gameId, b.data.note);
    res.json({ ok: true, state: store.gameState(gameId).state });
  });

  router.post("/admin/accounts/:accountId/:action", async (req, res) => {
    const a = admin(req, res);
    if (!a) return;
    const action = String(req.params.action);
    const accountId = String(req.params.accountId);
    if (action !== "ban" && action !== "unban") return void res.status(404).json({ error: "unknown action" });
    if (!Id.test(accountId)) return void res.status(400).json({ error: "bad account id" });
    if (accountId === a.id && action === "ban") return void res.status(400).json({ error: "you can't ban yourself" });
    const b = NoteBody.safeParse(req.body ?? {});
    if (!b.success) return void res.status(400).json({ error: "note up to 500 characters" });
    await moderate(a.id, action, accountId, b.data.note);
    res.json({ ok: true, banned: store.isBanned(accountId) });
  });

  return {
    store,
    checks,
    router,
    report,
    moderate,
    isListed: (gameId) => store.gameState(gameId).state === "visible",
    partyLevel: (partyId) => store.partyLevel(partyId),
  };
}
