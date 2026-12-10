/**
 * Market research on the web (valuation roadmap phase 1).
 *
 * The model searches, reads the listings, and reports what it read: the
 * price exactly as the page showed it, the link, the seller and the date. It
 * does no arithmetic and gives no opinion. Code then keeps only what can be
 * traced:
 *
 * - a link that is not among the pages the search actually returned is
 *   dropped, so a made-up listing cannot get through;
 * - Facebook is dropped: its terms forbid automated collection, so those
 *   prices come from staff only;
 * - anything outside Namibia and South Africa, in another currency, or at an
 *   implausible price is dropped;
 * - a page the model calls "sold" is stored as an asking price, because a
 *   listing's word is not a transaction.
 *
 * Measured on 10 December 2026: an iPhone 13 Pro found three Namibian and
 * two South African listings in 29 seconds for about US$0.03; a 2015 Golf 7
 * found one Namibian and two South African listings for about US$0.05.
 */

import type { Rules } from '../playbook/index.ts';
import type { Budget } from '../ai/budget.ts';
import type { EstimateInput } from './prompt.ts';
import { TIER } from './standards.ts';
import type { NewEvidence } from './evidence.ts';
import { sameProduct, type ProductIdentity } from './identity.ts';

const ENDPOINT = 'https://api.openai.com/v1/responses';
const MIN_NAD = 50;
const MAX_NAD = 5_000_000;
/** A search that has not answered in this time will not; the owner is asked for the amount instead. */
const TIMEOUT_MS = 120_000;
/** About US$0.06 of searching at most, inside the US$0.05–0.12 a valuation Lukas approved. */
const MAX_SEARCHES = 6;

export const RESEARCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['listings', 'note'],
  properties: {
    listings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'price', 'currency', 'kind', 'url', 'seller', 'country', 'condition', 'listed_on', 'mileage_km', 'year'],
        properties: {
          title: { type: 'string', description: 'The item as the listing names it' },
          price: { type: 'number', description: 'The price exactly as shown on the page' },
          currency: { type: 'string', enum: ['NAD', 'ZAR', 'other'] },
          kind: { type: 'string', enum: ['asking', 'sold', 'new-retail'] },
          url: { type: 'string', description: 'The page the price is on' },
          seller: { type: 'string', description: 'The dealer, shop or website' },
          country: { type: 'string', enum: ['NA', 'ZA', 'other'] },
          condition: { type: 'string', description: 'As the listing states it, or "not stated"' },
          listed_on: { type: ['string', 'null'], description: 'The date shown on the listing (YYYY-MM-DD), or null' },
          mileage_km: { type: ['number', 'null'], description: 'Vehicles: the mileage the listing states, else null' },
          year: { type: ['number', 'null'], description: 'The model year the listing states, else null' },
        },
      },
    },
    note: { type: 'string' },
  },
} as const;

interface RawListing {
  title: string;
  price: number;
  currency: 'NAD' | 'ZAR' | 'other';
  kind: 'asking' | 'sold' | 'new-retail';
  url: string;
  seller: string;
  country: 'NA' | 'ZA' | 'other';
  condition: string;
  listed_on: string | null;
  mileage_km?: number | null;
  year?: number | null;
}

/** Who the search is for, so each has its own share of the day (standards.ts). */
export type ResearchPurpose = 'research' | 'research-public' | 'research-refresh';

export interface ResearchResult {
  evidence: NewEvidence[];
  /** Everything dropped, and why — kept for the log, so a bad search is visible. */
  rejected: { url: string; reason: string }[];
  searches: number;
}

export interface MarketResearcherOptions {
  model?: string;
  budget?: Budget | null;
  fetch?: typeof globalThis.fetch;
  onError?: (error: unknown) => void;
  now?: () => Date;
}

export class MarketResearcher {
  readonly #apiKey: string;
  readonly #rules: Rules;
  readonly #budget: Budget | null;
  readonly #fetch: typeof globalThis.fetch;
  readonly #onError: (error: unknown) => void;
  readonly #pinned: string | null;
  readonly #now: () => Date;

  constructor(apiKey: string, rules: Rules, options: MarketResearcherOptions = {}) {
    this.#apiKey = apiKey;
    this.#rules = rules;
    this.#budget = options.budget ?? null;
    this.#fetch = options.fetch ?? globalThis.fetch;
    this.#onError = options.onError ?? ((error) => console.error('[research]', error));
    this.#pinned = options.model ?? process.env['OPENAI_RESEARCH_MODEL'] ?? null;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * The routine model, for every category. Searching and copying prices is
   * not where a careful model earns its cost: on the same 2015 Golf
   * (10 December 2026) gpt-5 made 13 searches, cost US$0.21, took 60 seconds
   * and found no Namibian listing; gpt-5-mini made 4, cost US$0.05, took 25
   * seconds and found three. The arithmetic is done in code either way.
   */
  modelFor(_categorySlug: string): string {
    return this.#pinned ?? this.#budget?.modelFor('routine') ?? 'gpt-5-mini';
  }

  async research(input: EstimateInput, product: ProductIdentity | string, purpose: ResearchPurpose = 'research'): Promise<ResearchResult | null> {
    const model = this.modelFor(input.categorySlug);
    const identity = typeof product === 'string' ? null : product;
    const key = typeof product === 'string' ? product : product.key;
    if (this.#budget) {
      const verdict = this.#budget.check(purpose);
      if (!verdict.allowed) {
        this.#budget.recordRefusal(purpose, model, verdict.reason);
        return null;
      }
    }

    try {
      const response = await this.#fetch(ENDPOINT, {
        method: 'POST',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${this.#apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model,
          tools: [{ type: 'web_search', user_location: { type: 'approximate', country: 'NA', city: 'Windhoek' } }],
          include: ['web_search_call.action.sources'],
          // Each search is billed; this bounds one valuation's cost.
          max_tool_calls: MAX_SEARCHES,
          reasoning: { effort: 'low' },
          input: [
            { role: 'system', content: researchInstructions() },
            { role: 'user', content: researchRequest(this.#rules, input, identity) },
          ],
          text: { format: { type: 'json_schema', name: 'market_listings', strict: true, schema: RESEARCH_SCHEMA } },
        }),
      });
      if (!response.ok) throw new Error(`OpenAI returned ${response.status}: ${(await response.text()).slice(0, 400)}`);

      const payload = await response.json() as ResponsesPayload;
      const searches = (payload.output ?? []).filter((entry) => entry.type === 'web_search_call');
      this.#budget?.record(purpose, {
        model,
        promptTokens: payload.usage?.input_tokens ?? 0,
        completionTokens: payload.usage?.output_tokens ?? 0,
        webSearches: searches.length,
      });

      const seen = new Set<string>();
      for (const call of searches) for (const source of call.action?.sources ?? []) if (source.url) seen.add(pageOf(source.url));
      const message = (payload.output ?? []).find((entry) => entry.type === 'message');
      for (const part of message?.content ?? []) for (const note of part.annotations ?? []) if (note.url) seen.add(pageOf(note.url));
      const text = message?.content?.find((part) => part.type === 'output_text')?.text;
      if (!text) return { evidence: [], rejected: [], searches: searches.length };

      const listings = (JSON.parse(text) as { listings: RawListing[] }).listings ?? [];
      return { ...this.#check(listings, seen, input, key, identity), searches: searches.length };
    } catch (error) {
      this.#onError(error);
      return null;
    }
  }

  #check(listings: RawListing[], seen: Set<string>, input: EstimateInput, key: string, identity: ProductIdentity | null): Omit<ResearchResult, 'searches'> {
    const evidence: NewEvidence[] = [];
    const rejected: { url: string; reason: string }[] = [];
    const today = this.#now().toISOString().slice(0, 10);

    for (const listing of listings) {
      const reason = whyNot(listing, seen) || (identity && !sameProduct(identity, `${listing.title} ${listing.year ?? ''}`) ? 'a different model, storage, engine or year' : '');
      if (reason) {
        rejected.push({ url: String(listing.url ?? ''), reason });
        continue;
      }
      const shownOn = dateOf(listing.listed_on, today);
      const country = listing.country as 'NA' | 'ZA';
      const newRetail = listing.kind === 'new-retail';
      evidence.push({
        itemKey: key,
        categorySlug: input.categorySlug,
        title: listing.title,
        priceCents: Math.round(listing.price * 100),
        currency: listing.currency as 'NAD' | 'ZAR',
        kind: newRetail ? 'new-retail' : 'asking',
        country,
        tier: newRetail ? TIER.newRetail : country === 'NA' ? TIER.namibia : TIER.southAfrica,
        condition: listing.condition,
        sourceName: listing.seller.trim() || new URL(listing.url).hostname,
        url: listing.url,
        seenOn: shownOn ?? today,
        capturedBy: 'ai-research',
        mileageKm: typeof listing.mileage_km === 'number' && listing.mileage_km > 0 && listing.mileage_km < 2_000_000 ? Math.round(listing.mileage_km) : null,
        modelYear: typeof listing.year === 'number' && listing.year > 1980 && listing.year < 2100 ? Math.round(listing.year) : null,
        note: [
          listing.kind === 'sold' ? 'the page says sold; stored as an asking price' : '',
          shownOn ? '' : 'listing date not shown; date is when it was found',
          listing.currency === 'ZAR' ? 'rand, converted 1:1 at the peg' : '',
        ].filter(Boolean).join('; '),
      });
    }
    return { evidence, rejected };
  }
}

function whyNot(listing: RawListing, seen: Set<string>): string {
  let url: URL;
  try { url = new URL(listing.url); } catch { return 'no valid link'; }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'no valid link';
  if (/(^|\.)facebook\.com$|(^|\.)fb\.com$/.test(url.hostname)) return 'Facebook — staff enter these by hand';
  if (!seen.has(pageOf(listing.url))) return 'link not among the pages the search returned';
  if (listing.country !== 'NA' && listing.country !== 'ZA') return 'outside Namibia and South Africa';
  if (listing.currency !== 'NAD' && listing.currency !== 'ZAR') return 'not priced in N$ or rand';
  if (!Number.isFinite(listing.price) || listing.price < MIN_NAD || listing.price > MAX_NAD) return 'implausible price';
  return '';
}

/** A page, however its link was written: host and path, without tracking, fragment or trailing slash. */
export function pageOf(link: string): string {
  try {
    const url = new URL(link);
    return `${url.hostname.replace(/^www\./, '')}${decodeURIComponent(url.pathname).replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return link.trim().toLowerCase();
  }
}

/** The listing's own date, when it gives one in a form that can be read; never a date in the future. */
function dateOf(shown: string | null, today: string): string | null {
  if (!shown) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(shown);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(shown.trim());
  const date = iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : dmy ? `${dmy[3]}-${dmy[2]!.padStart(2, '0')}-${dmy[1]!.padStart(2, '0')}` : null;
  if (!date || Number.isNaN(Date.parse(date)) || date > today) return null;
  return date;
}

function researchInstructions(): string {
  return [
    'You find second-hand prices for a pawn shop in Windhoek, Namibia.',
    'Search for current listings of the item described: Namibian sellers first (dealers, classifieds, online shops),',
    'then South African ones. Prefer listings that match the exact model, variant, storage or engine, year and condition.',
    '',
    'Report only listings you actually opened in the search results. For each, copy the price exactly as the page',
    'shows it, the currency, the page link, the seller, the condition as stated and the listing date if shown.',
    'A new-in-box retail price is kind "new-retail". Do not report Facebook listings.',
    '',
    'Never estimate, average, convert or adjust a price. Never invent a listing or a link. If you find nothing',
    'reliable, return an empty list and say why in the note. An empty list is a correct answer.',
  ].join('\n');
}

function researchRequest(rules: Rules, input: EstimateInput, identity: ProductIdentity | null): string {
  const category = rules.categories.find((entry) => entry.slug === input.categorySlug);
  return [
    `Category: ${category?.label ?? input.categorySlug}${input.variant ? ` (${input.variant})` : ''}`,
    // The product, not the customer's item: its condition is adjusted for in
    // code, so listings in any condition are useful as long as they say which.
    `Item: ${identity && identity.match !== 'loose' ? identity.label : input.description}`,
    'Listings in any condition are useful — state the condition each one gives. For vehicles, give mileage and year.',
    '',
    'Find up to 8 current second-hand listings of this item with their prices.',
  ].join('\n');
}

interface ResponsesPayload {
  output?: {
    type: string;
    action?: { sources?: { url?: string }[] };
    content?: { type: string; text?: string; annotations?: { url?: string }[] }[];
  }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}
