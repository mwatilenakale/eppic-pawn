/**
 * Market evidence: prices someone actually saw, with where and when
 * (valuation roadmap phase 1, approved by Lukas 10 December 2026).
 *
 * Until now the "estimates" in an approval message were the model's memory,
 * with a source label it wrote itself. Every row here is something that can
 * be checked: a listing with its link and date, a price staff saw, or what
 * the shop itself sold an item for. The model's unsupported opinion is never
 * stored here and never counts.
 *
 * Nothing in this module decides a loan. It chooses which prices go into the
 * playbook's formula, and says why each one was used or set aside.
 */

import { randomUUID } from 'node:crypto';
import type { Store } from '../store/index.ts';
import type { MarketEstimate } from '../valuation.ts';
import { formatAmount, round } from '../money.ts';
import { identify } from './identity.ts';
import {
  ASKING_TO_SOLD,
  EXPIRY_MULTIPLE,
  MAX_EVIDENCE_PER_FIGURE,
  OUTLIER_MADS,
  freshnessDays,
  regionalFactor,
} from './standards.ts';

export type EvidenceKind = 'asking' | 'new-retail' | 'our-sale' | 'owner-decision';
export type Country = 'NA' | 'ZA';

export interface NewEvidence {
  itemKey: string;
  categorySlug: string;
  /** The item as the listing or sale described it. */
  title: string;
  /** In N$ cents. A rand price is converted 1:1 (the peg) and `currency` keeps what was shown. */
  priceCents: number;
  currency: 'NAD' | 'ZAR';
  kind: EvidenceKind;
  country: Country;
  tier: 1 | 2 | 3;
  condition?: string;
  /** Who was selling: a dealer, a website, "Facebook Marketplace", "Eppic Pawn Shop". */
  sourceName: string;
  url?: string | null;
  /** The date the price was shown or the sale was made (YYYY-MM-DD). */
  seenOn: string;
  /** `ai-research`, `sale`, or the staff member's user id. */
  capturedBy: string;
  itemId?: string | null;
  note?: string;
  /** Cars: what the listing says, used to bring it back to average mileage. */
  mileageKm?: number | null;
  modelYear?: number | null;
}

export interface EvidenceRow {
  id: string;
  item_key: string;
  category_slug: string;
  title: string;
  price_cents: number;
  currency: string;
  kind: EvidenceKind;
  country: Country;
  tier: number;
  condition: string;
  source_name: string;
  url: string | null;
  seen_on: string;
  captured_at: string;
  captured_by: string;
  item_id: string | null;
  note: string;
  mileage_km: number | null;
  model_year: number | null;
}

/** A row, its value for the formula, and whether it was used. */
export interface WeighedEvidence {
  row: EvidenceRow;
  /** N$ cents after the asking-to-sold and regional factors. */
  valueCents: number;
  /** Why it was not used; empty when it was. */
  setAside: string;
}

/**
 * The product a description names (identity.ts): one key per product, so
 * research done for one customer serves the next. Condition is not part of
 * it — that is an adjustment, calculated in condition.ts.
 */
export function itemKey(categorySlug: string, description: string): string {
  return identify(categorySlug, description).key;
}

export class Evidence {
  readonly #store: Store;
  readonly #now: () => Date;

  constructor(store: Store, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#now = now;
  }

  /**
   * Stores new evidence. The same listing seen twice — same link and price,
   * or same seller, price and item within a fortnight — is stored once.
   * Returns how many rows were new.
   */
  add(rows: NewEvidence[]): number {
    let added = 0;
    for (const row of rows) {
      if (!Number.isSafeInteger(row.priceCents) || row.priceCents <= 0) continue;
      if (this.#isDuplicate(row)) continue;
      this.#store.db.prepare(
        `INSERT INTO market_evidence (id, item_key, category_slug, title, price_cents, currency, kind, country, tier,
           condition, source_name, url, seen_on, captured_at, captured_by, item_id, note, mileage_km, model_year)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        randomUUID(), row.itemKey, row.categorySlug, row.title.slice(0, 300), row.priceCents, row.currency, row.kind,
        row.country, row.tier, (row.condition ?? '').slice(0, 120), row.sourceName.slice(0, 120), row.url ?? null,
        row.seenOn, this.#now().toISOString(), row.capturedBy, row.itemId ?? null, (row.note ?? '').slice(0, 300),
        row.mileageKm ?? null, row.modelYear ?? null,
      );
      added += 1;
    }
    return added;
  }

  #isDuplicate(row: NewEvidence): boolean {
    if (row.url) {
      const same = this.#store.db.prepare('SELECT 1 FROM market_evidence WHERE url = ? AND price_cents = ?').get(row.url, row.priceCents);
      if (same) return true;
    }
    const fortnight = new Date(Date.parse(row.seenOn) - 14 * 86_400_000).toISOString().slice(0, 10);
    return Boolean(this.#store.db.prepare(
      `SELECT 1 FROM market_evidence WHERE item_key = ? AND source_name = ? AND price_cents = ? AND seen_on >= ?`,
    ).get(row.itemKey, row.sourceName, row.priceCents, fortnight));
  }

  /** Evidence for this item still inside its freshness window, newest first. */
  fresh(key: string, categorySlug: string): EvidenceRow[] {
    const earliest = new Date(this.#now().getTime() - freshnessDays(categorySlug) * 86_400_000).toISOString().slice(0, 10);
    return this.#store.db.prepare(
      'SELECT * FROM market_evidence WHERE item_key = ? AND seen_on >= ? ORDER BY seen_on DESC, captured_at DESC',
    ).all(key, earliest) as unknown as EvidenceRow[];
  }

  /**
   * Everything still usable for this product: fresh prices, and stale ones up
   * to twice the window (which count at half weight). Older rows are kept as
   * history and never used.
   */
  usable(key: string, categorySlug: string): EvidenceRow[] {
    const days = freshnessDays(categorySlug) * EXPIRY_MULTIPLE;
    const earliest = new Date(this.#now().getTime() - days * 86_400_000).toISOString().slice(0, 10);
    return this.#store.db.prepare(
      'SELECT * FROM market_evidence WHERE item_key = ? AND seen_on >= ? ORDER BY seen_on DESC, captured_at DESC',
    ).all(key, earliest) as unknown as EvidenceRow[];
  }

  /** The latest rows of every kind, for the staff page. */
  latest(limit = 40): EvidenceRow[] {
    return this.#store.db.prepare('SELECT * FROM market_evidence ORDER BY captured_at DESC, rowid DESC LIMIT ?')
      .all(limit) as unknown as EvidenceRow[];
  }

  /** When this item was last searched for, if ever. */
  lastResearched(key: string): Date | null {
    const row = this.#store.db.prepare(
      "SELECT at FROM audit_log WHERE action = 'evidence.researched' AND entity = 'item_key' AND entity_id = ? ORDER BY rowid DESC LIMIT 1",
    ).get(key) as { at: string } | undefined;
    return row ? new Date(row.at) : null;
  }

  noteResearched(key: string, found: number, kept: number): void {
    this.#store.audit({ actor: 'agent', action: 'evidence.researched', entity: 'item_key', entityId: key, details: { found, kept } });
  }
}

/**
 * Which prices go into the formula, and the value each contributes.
 *
 * A new-retail price is not a second-hand price; it is kept for the phase 2
 * depreciation curve and shown, never used. Outliers are measured against the
 * median absolute deviation and set aside with the reason, not deleted.
 */
export function weigh(rows: EvidenceRow[]): WeighedEvidence[] {
  const weighed = rows.map((row): WeighedEvidence => {
    const factor = (row.kind === 'asking' ? ASKING_TO_SOLD : 1) * regionalFactor(row.country, row.category_slug);
    return {
      row,
      valueCents: round(row.price_cents * factor),
      setAside: row.kind === 'new-retail' ? 'new retail price, not a second-hand one' : '',
    };
  });

  const used = weighed.filter((entry) => !entry.setAside);
  if (used.length >= 4) {
    const median = medianOf(used.map((entry) => entry.valueCents));
    const mad = medianOf(used.map((entry) => Math.abs(entry.valueCents - median)));
    if (mad > 0) {
      for (const entry of used) {
        if (Math.abs(entry.valueCents - median) > OUTLIER_MADS * mad) {
          entry.setAside = `far from the other prices (median ${formatAmount(median)})`;
        }
      }
    }
  }
  return weighed;
}

/** The used evidence as estimates for the playbook formula, each labelled so it can be checked. */
export function toEstimates(weighed: WeighedEvidence[]): MarketEstimate[] {
  return weighed
    .filter((entry) => !entry.setAside)
    .sort((a, b) => a.row.tier - b.row.tier || b.row.seen_on.localeCompare(a.row.seen_on))
    .slice(0, MAX_EVIDENCE_PER_FIGURE)
    .map((entry) => ({ source: describeEvidence(entry), amountCents: entry.valueCents }));
}

export function describeEvidence({ row, valueCents }: WeighedEvidence): string {
  const shown = `${row.currency === 'ZAR' ? 'R' : 'N$'}${(row.price_cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  const what = row.kind === 'our-sale' ? 'we sold for' : row.kind === 'owner-decision' ? 'you valued at' : row.kind === 'new-retail' ? 'new' : 'asking';
  const where = `${row.source_name}${row.country === 'ZA' ? ' (SA)' : ''}`;
  const adjusted = valueCents !== row.price_cents ? ` → ${formatAmount(valueCents)}` : '';
  return `${what} ${shown} at ${where}, ${row.seen_on}${adjusted}${row.url ? ` ${row.url}` : ''}`;
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : round((sorted[middle - 1]! + sorted[middle]!) / 2);
}
