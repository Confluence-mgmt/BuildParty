// Prometheus text exposition (format 0.0.4) with no dependency (T-39):
// counters, gauges and histograms with labels, plus collectors that fill
// gauges at scrape time (parties, players, game servers, tasks, spend).
import { redactString } from "./redact.ts";

export type Labels = Record<string, string | number>;
type Kind = "counter" | "gauge" | "histogram";

const NAME = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/;
const LABEL = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
/** Series per metric before new label sets fold into `other` (a guard against unbounded labels). */
export const MAX_SERIES = 500;

function escapeLabel(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/"/g, '\\"');
}

function fmt(n: number): string {
  if (Number.isNaN(n)) return "NaN";
  if (n === Infinity) return "+Inf";
  if (n === -Infinity) return "-Inf";
  return String(n);
}

function labelText(names: readonly string[], values: string[], extra?: [string, string]): string {
  const pairs = names.map((n, i) => `${n}="${escapeLabel(values[i])}"`);
  if (extra) pairs.push(`${extra[0]}="${escapeLabel(extra[1])}"`);
  return pairs.length ? `{${pairs.join(",")}}` : "";
}

abstract class Metric {
  abstract readonly kind: Kind;
  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly string[] = [],
  ) {
    if (!NAME.test(name)) throw new Error(`bad metric name ${name}`);
    for (const l of labelNames) if (!LABEL.test(l) || l === "le") throw new Error(`bad label ${l} on ${name}`);
  }
  /** Label values, redacted, with unknown names refused. */
  protected values(labels: Labels = {}): string[] {
    for (const k of Object.keys(labels)) if (!this.labelNames.includes(k)) throw new Error(`${this.name} has no label ${k}`);
    return this.labelNames.map((n) => redactString(String(labels[n] ?? "")).slice(0, 120));
  }
  abstract render(): string[];
  abstract reset(): void;
}

export class Counter extends Metric {
  readonly kind = "counter";
  private series = new Map<string, { values: string[]; v: number }>();
  inc(labels?: Labels, by = 1): void {
    if (!(by >= 0)) throw new Error(`${this.name}: a counter only goes up`);
    let values = this.values(labels);
    let k = values.join("\u0000");
    if (!this.series.has(k) && this.series.size >= MAX_SERIES) {
      values = values.map(() => "other");
      k = values.join("\u0000");
    }
    const s = this.series.get(k) ?? { values, v: 0 };
    s.v += by;
    this.series.set(k, s);
  }
  get(labels?: Labels): number {
    return this.series.get(this.values(labels).join("\u0000"))?.v ?? 0;
  }
  entries(): { labels: Record<string, string>; value: number }[] {
    return [...this.series.values()].map((s) => ({ labels: Object.fromEntries(this.labelNames.map((n, i) => [n, s.values[i]])), value: s.v }));
  }
  total(): number {
    let t = 0;
    for (const s of this.series.values()) t += s.v;
    return t;
  }
  render(): string[] {
    return [...this.series.values()].map((s) => `${this.name}${labelText(this.labelNames, s.values)} ${fmt(s.v)}`);
  }
  reset(): void {
    this.series.clear();
  }
}

export class Gauge extends Metric {
  readonly kind = "gauge";
  private series = new Map<string, { values: string[]; v: number }>();
  set(labels: Labels | undefined, v: number): void {
    const values = this.values(labels);
    const k = values.join("\u0000");
    if (!this.series.has(k) && this.series.size >= MAX_SERIES) return;
    this.series.set(k, { values, v });
  }
  get(labels?: Labels): number | undefined {
    return this.series.get(this.values(labels).join("\u0000"))?.v;
  }
  entries(): { labels: Record<string, string>; value: number }[] {
    return [...this.series.values()].map((s) => ({ labels: Object.fromEntries(this.labelNames.map((n, i) => [n, s.values[i]])), value: s.v }));
  }
  render(): string[] {
    return [...this.series.values()].map((s) => `${this.name}${labelText(this.labelNames, s.values)} ${fmt(s.v)}`);
  }
  reset(): void {
    this.series.clear();
  }
}

export const HTTP_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export class Histogram extends Metric {
  readonly kind = "histogram";
  private series = new Map<string, { values: string[]; counts: number[]; sum: number; count: number }>();
  readonly buckets: number[];
  constructor(name: string, help: string, labelNames: readonly string[] = [], buckets: number[] = HTTP_BUCKETS) {
    super(name, help, labelNames);
    this.buckets = [...buckets].sort((a, b) => a - b);
  }
  observe(labels: Labels | undefined, v: number): void {
    if (!Number.isFinite(v)) return;
    let values = this.values(labels);
    let k = values.join("\u0000");
    if (!this.series.has(k) && this.series.size >= MAX_SERIES) {
      values = values.map(() => "other");
      k = values.join("\u0000");
    }
    let s = this.series.get(k);
    if (!s) {
      s = { values, counts: this.buckets.map(() => 0), sum: 0, count: 0 };
      this.series.set(k, s);
    }
    for (let i = 0; i < this.buckets.length; i++) if (v <= this.buckets[i]) s.counts[i]++;
    s.sum += v;
    s.count++;
  }
  /** Count and sum over every series (the health page). */
  summary(): { count: number; sum: number } {
    let count = 0;
    let sum = 0;
    for (const s of this.series.values()) {
      count += s.count;
      sum += s.sum;
    }
    return { count, sum };
  }
  /** An estimate of the q quantile over every series, from the buckets (upper bound). */
  quantile(q: number): number | undefined {
    const { count } = this.summary();
    if (!count) return undefined;
    const counts = this.buckets.map((_, i) => [...this.series.values()].reduce((t, s) => t + s.counts[i], 0));
    const want = q * count;
    for (let i = 0; i < this.buckets.length; i++) if (counts[i] >= want) return this.buckets[i];
    return Infinity;
  }
  render(): string[] {
    const out: string[] = [];
    for (const s of this.series.values()) {
      this.buckets.forEach((b, i) => out.push(`${this.name}_bucket${labelText(this.labelNames, s.values, ["le", fmt(b)])} ${s.counts[i]}`));
      out.push(`${this.name}_bucket${labelText(this.labelNames, s.values, ["le", "+Inf"])} ${s.count}`);
      out.push(`${this.name}_sum${labelText(this.labelNames, s.values)} ${fmt(s.sum)}`);
      out.push(`${this.name}_count${labelText(this.labelNames, s.values)} ${s.count}`);
    }
    return out;
  }
  reset(): void {
    this.series.clear();
  }
}

/** Fills gauges just before a scrape (or the health page). May be async. */
export type Collector = () => void | Promise<void>;

export class Registry {
  private metrics = new Map<string, Metric>();
  private collectors: Collector[] = [];

  private add<M extends Metric>(m: M): M {
    const old = this.metrics.get(m.name);
    if (old) {
      if (old.kind !== m.kind || old.labelNames.join() !== m.labelNames.join()) throw new Error(`metric ${m.name} registered twice with different shapes`);
      return old as M;
    }
    this.metrics.set(m.name, m);
    return m;
  }
  counter(name: string, help: string, labelNames: readonly string[] = []): Counter {
    return this.add(new Counter(name, help, labelNames));
  }
  gauge(name: string, help: string, labelNames: readonly string[] = []): Gauge {
    return this.add(new Gauge(name, help, labelNames));
  }
  histogram(name: string, help: string, labelNames: readonly string[] = [], buckets?: number[]): Histogram {
    return this.add(new Histogram(name, help, labelNames, buckets));
  }
  get(name: string): Metric | undefined {
    return this.metrics.get(name);
  }
  /** Adds a collector; returns a function that removes it. */
  collect(c: Collector): () => void {
    this.collectors.push(c);
    return () => {
      this.collectors = this.collectors.filter((x) => x !== c);
    };
  }
  /** Runs every collector; one that throws leaves its gauges as they were and counts in bp_collector_errors_total. */
  async refresh(): Promise<void> {
    for (const c of this.collectors) {
      try {
        await c();
      } catch {
        this.counter("bp_collector_errors_total", "Collectors that failed during a scrape").inc();
      }
    }
  }
  /** The text format, after running the collectors. */
  async metricsText(): Promise<string> {
    await this.refresh();
    return this.render();
  }
  render(): string {
    const lines: string[] = [];
    for (const m of [...this.metrics.values()].sort((a, b) => a.name.localeCompare(b.name))) {
      lines.push(`# HELP ${m.name} ${m.help.replace(/\\/g, "\\\\").replace(/\n/g, "\\n")}`);
      lines.push(`# TYPE ${m.name} ${m.kind}`);
      lines.push(...m.render());
    }
    return lines.join("\n") + "\n";
  }
}

export const CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8";
