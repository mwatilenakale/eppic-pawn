/**
 * The shop's permanent business knowledge.
 *
 * This is the part of the system meant to outlast everything else in it: the
 * AI provider, the model, the chat interface, even this code. A valuation
 * engine is replaceable. Six years of "this is how you tell a swollen battery
 * from a tight case, and here is what it means for the offer" is not.
 *
 * Three rules shape the whole module:
 *
 * 1. **Everything arrives as a proposal.** A customer's market observation, a
 *    member of staff's suggestion, a model's inference and the owner's own
 *    ruling all enter the same way, as `proposed`. The only thing that
 *    separates them is `source`, and the only thing that confers authority is
 *    the owner approving the row.
 *
 * 2. **Only approved knowledge is ever read back.** `recall()` filters on
 *    status and cannot be asked not to. There is no flag, no admin mode and
 *    no second function that reads proposals as though they were policy.
 *
 * 3. **Approval is the owner's, enforced three deep.** The capability check
 *    here, a foreign key and CHECK constraint in the schema, and a trigger
 *    that aborts any insert or update setting `approved` without an owner
 *    behind it. A prompt cannot talk its way past a SQLite trigger, which is
 *    the point — the directive asks for authority enforced in the backend
 *    rather than in instructions to a model, and this is what that means.
 *
 * The playbook stays the source of truth for *policy* — rates, terms,
 * thresholds. This table holds expertise, which is a different thing: it
 * explains and informs judgement rather than setting the arithmetic. Nothing
 * here can change what the shop lends; only `docs/playbook.md` does that.
 */

import { randomUUID } from 'node:crypto';
import type { Store, User } from '../store/index.ts';
import { can } from '../staff/access.ts';

export type KnowledgeSource = 'owner' | 'staff' | 'customer' | 'research' | 'ai' | 'outcome';
export type KnowledgeStatus = 'proposed' | 'approved' | 'rejected' | 'superseded' | 'archived';
export type Confidence = 'unverified' | 'observed' | 'corroborated' | 'established';

export interface KnowledgeRecord {
  id: string;
  kind: string;
  claim: string;
  detail: string;
  category_slug: string | null;
  variant: string | null;
  applies_to: string;
  region: string;
  source: KnowledgeSource;
  author: string | null;
  evidence: string;
  confidence: Confidence;
  status: KnowledgeStatus;
  approved_by: string | null;
  approved_at: string | null;
  decision_note: string;
  review_after: string | null;
  supersedes: string | null;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface Proposal {
  kind: string;
  claim: string;
  detail?: string;
  categorySlug?: string | null;
  variant?: string | null;
  appliesTo?: string;
  region?: string;
  source: KnowledgeSource;
  /** The person behind it, where there is one. */
  author?: User | null;
  evidence?: unknown[];
  confidence?: Confidence;
  /** Set only for knowledge that genuinely should be revisited. */
  reviewAfter?: string | null;
  /** The approved record this replaces, if any. */
  supersedes?: string | null;
}

export class KnowledgeError extends Error {}

export class Knowledge {
  readonly #store: Store;

  constructor(store: Store) {
    this.#store = store;
  }

  /**
   * Files a proposal. Deliberately open to every source — the safety is in
   * what approval requires, not in who may suggest something. A customer who
   * says "those go for N$4,000 at the market" has told the shop something
   * worth keeping; it just is not policy until the owner says so.
   */
  propose(proposal: Proposal): KnowledgeRecord {
    const claim = proposal.claim.trim();
    if (!claim) throw new KnowledgeError('A knowledge record needs a claim.');
    if (!proposal.kind.trim()) throw new KnowledgeError('A knowledge record needs a kind.');

    // A proposal citing a record that is not approved would let a chain of
    // unapproved rows look like a lineage of accepted policy.
    if (proposal.supersedes) {
      const previous = this.get(proposal.supersedes);
      if (!previous) throw new KnowledgeError('The record it supersedes does not exist.');
      if (previous.status !== 'approved') {
        throw new KnowledgeError('Only approved knowledge can be superseded.');
      }
    }

    const now = this.#now();
    const record: KnowledgeRecord = {
      id: randomUUID(),
      kind: proposal.kind.trim(),
      claim,
      detail: (proposal.detail ?? '').trim(),
      category_slug: proposal.categorySlug ?? null,
      variant: proposal.variant ?? null,
      applies_to: (proposal.appliesTo ?? '').trim(),
      region: (proposal.region ?? '').trim(),
      source: proposal.source,
      author: proposal.author?.id ?? null,
      evidence: JSON.stringify(proposal.evidence ?? []),
      confidence: proposal.confidence ?? 'unverified',
      status: 'proposed',
      approved_by: null,
      approved_at: null,
      decision_note: '',
      review_after: proposal.reviewAfter ?? null,
      supersedes: proposal.supersedes ?? null,
      version: proposal.supersedes ? (this.get(proposal.supersedes)!.version + 1) : 1,
      created_at: now,
      updated_at: now,
    };

    this.#store.db
      .prepare(
        `INSERT INTO knowledge (id, kind, claim, detail, category_slug, variant, applies_to, region,
           source, author, evidence, confidence, status, approved_by, approved_at, decision_note,
           review_after, supersedes, version, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .run(
        record.id, record.kind, record.claim, record.detail, record.category_slug, record.variant,
        record.applies_to, record.region, record.source, record.author, record.evidence,
        record.confidence, record.status, record.approved_by, record.approved_at,
        record.decision_note, record.review_after, record.supersedes, record.version,
        record.created_at, record.updated_at,
      );

    this.#store.audit({
      actor: proposal.author?.id ?? proposal.source,
      action: 'knowledge.proposed',
      entity: 'knowledge',
      entityId: record.id,
      details: { kind: record.kind, source: record.source, claim: record.claim },
    });

    return record;
  }

  /**
   * The owner says yes. The only route by which anything becomes business
   * knowledge.
   *
   * Superseding is done here rather than at proposal time, so that a proposal
   * which is never approved leaves the existing knowledge standing.
   */
  approve(id: string, owner: User, note = ''): KnowledgeRecord {
    this.#requireOwner(owner, 'approve business knowledge');

    const record = this.get(id);
    if (!record) throw new KnowledgeError('No such knowledge record.');
    if (record.status === 'approved') return record;
    if (record.status !== 'proposed') {
      throw new KnowledgeError(`A ${record.status} record cannot be approved. Propose it again.`);
    }

    const now = this.#now();
    this.#store.transaction(() => {
      this.#store.db
        .prepare(
          `UPDATE knowledge SET status = 'approved', approved_by = ?, approved_at = ?,
             decision_note = ?, updated_at = ? WHERE id = ?`,
        )
        .run(owner.id, now, note.trim(), now, id);

      if (record.supersedes) {
        this.#store.db
          .prepare(
            `UPDATE knowledge SET status = 'superseded', updated_at = ?,
               decision_note = ? WHERE id = ? AND status = 'approved'`,
          )
          .run(now, `Replaced by ${id}`, record.supersedes);
      }

      this.#store.audit({
        actor: owner.id,
        action: 'knowledge.approved',
        entity: 'knowledge',
        entityId: id,
        details: { claim: record.claim, supersedes: record.supersedes, note: note.trim() },
      });
    });

    return this.get(id)!;
  }

  /** The owner says no. Kept, so the same thing is not re-proposed forever. */
  reject(id: string, owner: User, note = ''): KnowledgeRecord {
    this.#requireOwner(owner, 'reject business knowledge');
    return this.#decide(id, 'rejected', owner, note, ['proposed']);
  }

  /**
   * Withdraw approved knowledge from use without calling it wrong — the shop
   * stopped taking that category, the practice changed, the model is gone
   * from the market.
   */
  archive(id: string, owner: User, note = ''): KnowledgeRecord {
    this.#requireOwner(owner, 'archive business knowledge');
    return this.#decide(id, 'archived', owner, note, ['approved', 'proposed']);
  }

  /**
   * Approved knowledge relevant to an item, most recently approved first.
   *
   * There is no variant of this that returns proposals. Everything the engine
   * is told, in any conversation, with any provider, comes through here, so
   * this is the single place where "what does the shop know" is decided and
   * it filters on status unconditionally.
   *
   * `review_after` in the past does not hide a record — it is surfaced as
   * `stale`, because quietly dropping knowledge the owner approved would be
   * worse than showing it with a date on it. Acceptance test 10 is about
   * telling current evidence from old, not about hiding the old.
   */
  recall(query: {
    categorySlug?: string | null;
    kind?: string;
    /** Free text; matched against the claim, detail and scope. */
    text?: string;
    limit?: number;
    now?: Date;
  } = {}): (KnowledgeRecord & { stale: boolean })[] {
    const limit = Math.min(Math.max(query.limit ?? 20, 1), 100);
    const now = (query.now ?? new Date()).toISOString();

    const where = ["k.status = 'approved'"];
    const values: unknown[] = [];

    // A record with no category is shop-wide and always in scope.
    if (query.categorySlug) {
      where.push('(k.category_slug IS NULL OR k.category_slug = ?)');
      values.push(query.categorySlug);
    }
    if (query.kind) {
      where.push('k.kind = ?');
      values.push(query.kind);
    }

    let sql: string;
    if (query.text && query.text.trim()) {
      // Through FTS, ranked. The match string is built from the words rather
      // than passed through, so a customer's description containing FTS
      // operators cannot turn into a different query.
      const terms = query.text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((word) => word.length > 2)
        .slice(0, 12);
      if (terms.length === 0) return this.recall({ ...query, text: undefined });

      sql = `SELECT k.* FROM knowledge_fts f JOIN knowledge k ON k.rowid = f.rowid
             WHERE ${where.join(' AND ')} AND knowledge_fts MATCH ?
             ORDER BY f.rank, k.approved_at DESC LIMIT ?`;
      values.push(terms.map((word) => `"${word}"`).join(' OR '), limit);
    } else {
      sql = `SELECT k.* FROM knowledge k WHERE ${where.join(' AND ')}
             ORDER BY k.approved_at DESC LIMIT ?`;
      values.push(limit);
    }

    const rows = this.#store.db.prepare(sql).all(...(values as never[])) as unknown as KnowledgeRecord[];
    return rows.map((row) => ({ ...row, stale: !!row.review_after && row.review_after < now }));
  }

  /** The approval queue — what is waiting for the owner, oldest first. */
  pending(limit = 50): KnowledgeRecord[] {
    return this.#store.db
      .prepare("SELECT * FROM knowledge WHERE status = 'proposed' ORDER BY created_at LIMIT ?")
      .all(Math.min(Math.max(limit, 1), 200)) as unknown as KnowledgeRecord[];
  }

  get(id: string): KnowledgeRecord | null {
    return (this.#store.db.prepare('SELECT * FROM knowledge WHERE id = ?').get(id) as KnowledgeRecord | undefined) ?? null;
  }

  /** The version chain behind a record, oldest first. */
  history(id: string): KnowledgeRecord[] {
    const chain: KnowledgeRecord[] = [];
    let current = this.get(id);
    const seen = new Set<string>();
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      chain.unshift(current);
      current = current.supersedes ? this.get(current.supersedes) : null;
    }
    return chain;
  }

  #decide(
    id: string,
    status: KnowledgeStatus,
    owner: User,
    note: string,
    from: KnowledgeStatus[],
  ): KnowledgeRecord {
    const record = this.get(id);
    if (!record) throw new KnowledgeError('No such knowledge record.');
    if (!from.includes(record.status)) {
      throw new KnowledgeError(`A ${record.status} record cannot be ${status}.`);
    }

    const now = this.#now();
    this.#store.db
      .prepare('UPDATE knowledge SET status = ?, decision_note = ?, updated_at = ? WHERE id = ?')
      .run(status, note.trim(), now, id);
    this.#store.audit({
      actor: owner.id,
      action: `knowledge.${status}`,
      entity: 'knowledge',
      entityId: id,
      details: { claim: record.claim, note: note.trim() },
    });
    return this.get(id)!;
  }

  /**
   * The first of the three gates. `approvals.decide` is the capability the
   * shop already uses for "may move money", and teaching the system what the
   * business believes is the same kind of authority.
   */
  #requireOwner(user: User, what: string): void {
    // The id check is not belt-and-braces. An object that merely *claims*
    // `role: 'owner'` passes `can()`, and without this it would reach the
    // UPDATE and fail there on a null binding — a refusal, but an accidental
    // one that read as a database error rather than a permission decision.
    // Anything presenting itself as a user without being one is refused here,
    // by name.
    if (!user?.id || typeof user.id !== 'string' || !can(user, 'approvals.decide')) {
      throw new KnowledgeError(`Only the owner may ${what}.`);
    }
  }

  #now(): string {
    return new Date().toISOString();
  }
}
