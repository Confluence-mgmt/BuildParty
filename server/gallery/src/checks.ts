/**
 * The publish checks seam (T-29 calls it, T-31's server/safety implements it).
 * Until T-31 is wired in, `stubPublishChecks` passes everything and says so.
 */
import type { ContentLevel } from "./store.ts";

export interface PublishCheckInput {
  gameId: string;
  version: string;
  title: string;
  pitch: string;
  tags: string[];
  contentLevel: ContentLevel;
  /** The account publishing (T-31: accounts banned from publishing fail). */
  publisherId?: string;
  cover?: Buffer;
  /** Every committed file at that version. */
  files: string[];
  /** A file's bytes at that version, undefined when it does not exist. */
  read(path: string): Buffer | undefined;
}

export interface PublishIssue {
  /** title, pitch, cover, recipe, a file path, or "account". */
  field: string;
  /** What to change, in plain words. */
  message: string;
  category?: string;
  fix?: string;
}

export interface PublishCheckResult {
  pass: boolean;
  issues: PublishIssue[];
  /** The lowest content level the game fits, when the checks know it. */
  level?: ContentLevel;
}

export interface PublishChecks {
  run(input: PublishCheckInput): Promise<PublishCheckResult>;
}

/** Passes everything (T-31's checks replace it). */
export const stubPublishChecks: PublishChecks & { stub: true } = {
  stub: true,
  async run() {
    return { pass: true, issues: [] };
  },
};
