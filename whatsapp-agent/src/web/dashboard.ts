/**
 * The dashboard, rendered.
 *
 * Lukas asked for three things by name: how many deals are outstanding for the
 * day, what documents are still missing, and who has been through the
 * pre-screen with everything uploaded and is now only expected to walk in.
 * Those are the first three lists on the page, in that order.
 *
 * Every figure on it comes from `DashboardQuery`, which only reads. This file
 * does no arithmetic beyond formatting — a page that computes a total is a
 * second source of truth waiting to disagree with the ledger.
 */

import { escapeHtml } from '../html.ts';
import { formatAmount } from '../money.ts';
import { BUSINESS } from '../contract/document.ts';
import { referenceFor } from '../reference.ts';
import { DASHBOARD_CSS, THEME } from './theme.ts';
import type { CategoryQuestion, Dashboard, DealLine, ExpectedVisit, WaitingOnAPerson } from '../dashboard/index.ts';
import type { LoanLine } from '../book/index.ts';

export function dashboardPage(dashboard: Dashboard, staffName: string, canSeeTotals: boolean, inspectionsUrl?: string): string {
  const needsLukas =
    dashboard.awaitingDecision.length +
    dashboard.awaitingValueCheck.length +
    dashboard.awaitingCategoryAnswer.length +
    dashboard.waitingOnAPerson.length;

  return shell(
    'Today — Eppic Pawn Shop',
    `
${unhandledInbound(dashboard)}

<div class="dash-head">
  <h1>Today</h1>
  <span class="muted">${escapeHtml(dashboard.today.date)} · ${escapeHtml(staffName.split(' ')[0] ?? staffName)}</span>
</div>

<div class="tiles">
  ${tile(needsLukas, 'waiting on Lukas', needsLukas > 0)}
  ${tile(dashboard.readyForTheOffice.length, 'ready to come in', false)}
  ${tile(dashboard.missingDocuments.length, 'missing documents', false)}
  ${tile(dashboard.today.started, 'started today', false)}
</div>

${section(
  'Waiting on Lukas',
  dashboard.awaitingDecision.length,
  dashboard.awaitingDecision.map((deal) => dealRow(deal, 'row-urgent')),
  'Nothing is waiting on a decision.',
  dashboard.awaitingDecision.length > 0,
)}

${section(
  'Website value checks',
  dashboard.awaitingValueCheck.length,
  dashboard.awaitingValueCheck.map((check) => `<div class="row row-urgent">
    <div class="row-top"><span class="row-who">${escapeHtml(check.description)}</span><span class="row-when">${escapeHtml(waited(check.waitingHours))}</span></div>
    <div class="row-meta">Lukas replies <span class="ref">APPROVE ${escapeHtml(check.reference)}</span> on WhatsApp, with an amount to change the pawn loan</div>
  </div>`),
  'No website figures are waiting to be verified.',
  dashboard.awaitingValueCheck.length > 0,
)}

${section(
  'Can we take this?',
  dashboard.awaitingCategoryAnswer.length,
  dashboard.awaitingCategoryAnswer.map(categoryRow),
  'No out-of-category items are waiting on an answer.',
  dashboard.awaitingCategoryAnswer.length > 0,
)}

${section(
  'Waiting on a person',
  dashboard.waitingOnAPerson.length,
  dashboard.waitingOnAPerson.map(personRow),
  'The agent is handling every conversation.',
  dashboard.waitingOnAPerson.length > 0,
)}

${section(
  'Expected today',
  dashboard.expectedToday.filter((visit) => visit.status !== 'arrived').length,
  dashboard.expectedToday.map(visitRow),
  'No visits or collections are booked for today.',
  false,
)}

${section(
  'Ready for the office',
  dashboard.readyForTheOffice.length,
  dashboard.readyForTheOffice.map((deal) => dealRow(deal, 'row-good')),
  'Nobody is approved and waiting to come in.',
  false,
)}

${section(
  'Still missing documents',
  dashboard.missingDocuments.length,
  dashboard.missingDocuments.map((deal) => dealRow(deal, '')),
  'Every open application has everything it needs.',
  false,
)}

<div class="section">
  <h2>In the shop</h2>
  ${inspectionsUrl ? `<p><a class="queue-link" href="${escapeHtml(inspectionsUrl)}">Open inspection queue</a></p>` : ''}
  <div class="rows">
    <div class="row">
      <div class="row-top"><span class="row-who">Inspections to do</span><span class="row-when">${dashboard.inspections.waiting}</span></div>
      <div class="row-what">Being worked on now: ${dashboard.inspections.inHand}</div>
    </div>
  </div>
</div>

${canSeeTotals ? book(dashboard) : ''}

<div class="section collection-notices"><h2>Collection messages</h2>
<p>${dashboard.collectionNotices.reminders} reminders waiting to go · ${dashboard.collectionNotices.final} final notices waiting to go today</p>
<p>${dashboard.collectionNotices.missedFinal} final-notice dates missed; manual review only, no late messages.</p>
<p>${dashboard.collectionNotices.needsReview} sends need review (failed or delivery unknown).</p>
<p class="muted">Sent automatically on schedule. Refreshing this page sends nothing.</p></div>
`,
  );
}

// --- the pieces ------------------------------------------------------------

/**
 * Messages that came in and were not handled.
 *
 * Shown only when there are any, because the normal state is none and a
 * permanent zero is a line people stop reading. Nothing retries these: the
 * dispatch is at-most-once on purpose, since replaying a message could repeat
 * a money command. So this is the only place it surfaces, and the reason it
 * is near the top of the page rather than at the bottom is the case that
 * matters — Lukas types *APPROVE*, it fails, and without this he has no way
 * to know the customer was never approved.
 */
function unhandledInbound(dashboard: Dashboard): string {
  const { failed, unfinished } = dashboard.inboundNeedingReview;
  if (failed + unfinished === 0) return '';

  const parts = [
    failed > 0 ? `${failed} failed` : '',
    unfinished > 0 ? `${unfinished} interrupted, outcome unknown` : '',
  ].filter(Boolean);

  return `<div class="section">
  <h2>Messages that did not go through<span class="count count-urgent">${failed + unfinished}</span></h2>
  <div class="rows"><div class="row row-bad">
    <div class="row-top"><span class="row-who">${escapeHtml(parts.join(' · '))}</span></div>
    <div class="row-what">Somebody messaged the shop and the agent did not finish with it.
      If one of these was your own <span class="ref">APPROVE</span>, <span class="ref">DECLINE</span>
      or <span class="ref">PAID</span>, it did not take effect.</div>
    <div class="row-meta">Nothing is retried automatically — repeating a message could repeat a payment
      or an approval. Check against the Twilio log and the audit trail, then send the command again if it never landed.</div>
  </div></div>
</div>`;
}

function tile(value: number, label: string, urgent: boolean): string {
  return `<div class="tile">
    <div class="tile-value"${urgent ? ' style="color: var(--accent-gold)"' : ''}>${value}</div>
    <div class="tile-label">${escapeHtml(label)}</div>
  </div>`;
}

function section(heading: string, count: number, rows: string[], empty: string, urgent: boolean): string {
  const badge = count > 0 ? `<span class="count${urgent ? ' count-urgent' : ''}">${count}</span>` : '';
  return `<div class="section">
  <h2>${escapeHtml(heading)}${badge}</h2>
  ${rows.length > 0 ? `<div class="rows">${rows.join('')}</div>` : `<div class="empty">${escapeHtml(empty)}</div>`}
</div>`;
}

/**
 * One booked visit. The customer just walks in and gives their name or
 * reference — they never text to say they have arrived (Lukas, 11 December
 * 2026). Check-in is the owner's or staff's *RECEIVED <ref>* on WhatsApp,
 * which also stops the reminders; this page only shows it.
 */
function visitRow(visit: ExpectedVisit): string {
  const status =
    visit.status === 'arrived' ? 'arrived' : visit.status === 'missed' ? 'missed — follow-up sent' : 'expected';
  const where =
    visit.place === 'collection'
      ? `Collection at ${visit.address ?? '(no address)'}${visit.feeCents !== null ? ` · fee ${formatAmount(visit.feeCents)}, agreed` : ''}`
      : 'At the office';
  const modifier = visit.status === 'arrived' ? 'row-good' : visit.status === 'missed' ? 'row-urgent' : '';

  return `<div class="row ${modifier}">
    <div class="row-top">
      <span class="row-who">${escapeHtml(visit.customerName)}</span>
      <span class="row-when">${escapeHtml(visit.time)} · ${escapeHtml(status)}</span>
    </div>
    <div class="row-what">${escapeHtml(visit.description)} — to ${escapeHtml(visit.choice)}</div>
    <div class="row-meta"><span class="ref">${escapeHtml(visit.reference)}</span> · ${escapeHtml(where)} · ${escapeHtml(visit.customerPhone)}</div>
    ${visit.status === 'arrived' ? '' : `<div class="chips"><span class="chip">Staff check-in: RECEIVED ${escapeHtml(visit.reference)}</span></div>`}
  </div>`;
}

function dealRow(deal: DealLine, modifier: string): string {
  const reference = deal.reference ? `<span class="ref">${escapeHtml(deal.reference)}</span> · ` : '';
  const have = deal.photos.map((kind) => `<span class="chip chip-have">${escapeHtml(kind)}</span>`).join('');
  const missing = deal.missingDocuments
    .map((what: string) => `<span class="chip chip-missing">${escapeHtml(what)}</span>`)
    .join('');
  // Counted, not listed: thirteen screening questions as chips made the row
  // longer than the screen and buried the documents, which are the part
  // somebody actually has to chase.
  const questions =
    deal.unansweredQuestions > 0
      ? `<span class="chip chip-missing">${deal.unansweredQuestions} question${deal.unansweredQuestions === 1 ? '' : 's'} unanswered</span>`
      : '';

  // What Lukas approved around (playbook section 5). Shown, not chased: the
  // point of the record is that the gap is visible and has his name on it.
  const waived = deal.waived
    .map((what: string) => `<span class="chip" title="waived by Lukas">waived: ${escapeHtml(what)}</span>`)
    .join('');

  return `<div class="row ${modifier}">
    <div class="row-top">
      <span class="row-who">${escapeHtml(deal.customerName)}</span>
      <span class="row-when">${escapeHtml(waited(deal.waitingHours))}</span>
    </div>
    <div class="row-what">${escapeHtml(deal.description)}</div>
    <div class="row-meta">${reference}${escapeHtml(deal.category)} · ${escapeHtml(deal.customerPhone)}</div>
    ${have || missing || questions || waived ? `<div class="chips">${missing}${questions}${waived}${have}</div>` : ''}
  </div>`;
}

function categoryRow(question: CategoryQuestion): string {
  return `<div class="row row-urgent">
    <div class="row-top">
      <span class="row-who">${escapeHtml(question.customerName)}</span>
      <span class="row-when">${escapeHtml(waited(question.waitingHours))}</span>
    </div>
    <div class="row-what">${escapeHtml(question.description)}</div>
    <div class="row-meta">Reply <span class="ref">ACCEPT ${escapeHtml(question.reference)}</span>
      or <span class="ref">REFUSE ${escapeHtml(question.reference)}</span> on WhatsApp</div>
  </div>`;
}

function personRow(waiting: WaitingOnAPerson): string {
  return `<div class="row row-urgent">
    <div class="row-top">
      <span class="row-who">${escapeHtml(waiting.customerName)}</span>
      <span class="row-when">${escapeHtml(waited(waiting.waitingHours))}</span>
    </div>
    <div class="row-what">${escapeHtml(waiting.reason)}</div>
    <div class="row-meta">${waiting.heldByName ? `With ${escapeHtml(waiting.heldByName)}` : 'Nobody has picked this up yet'}
      · ${escapeHtml(waiting.customerPhone)}</div>
  </div>`;
}

/**
 * The book. Shown because staff hold `book.totals` as of 21 October 2026; the
 * flag is still threaded through so putting the restriction back is a change
 * in one place rather than a hunt through the templates.
 */
function book(dashboard: Dashboard): string {
  const lines = (loans: LoanLine[], modifier: string) =>
    loans
      .map(
        (line) => `<div class="row ${modifier}">
      <div class="row-top">
        <span class="row-who">${escapeHtml(line.customer?.name ?? 'Unknown')}</span>
        <span class="row-when amount">${escapeHtml(formatAmount(line.owedCents))}</span>
      </div>
      <div class="row-meta"><span class="ref">${escapeHtml(referenceFor(line.loan.id))}</span>
        · due <span class="date">${escapeHtml(line.loan.due_date)}</span>${
        line.daysPastGrace > 0 ? ` · ${line.daysPastGrace} days past grace` : ''
      }</div>
    </div>`,
      )
      .join('');

  return `<div class="section">
  <h2>The book</h2>
  <div class="tiles">
    <div class="tile"><div class="tile-value" style="font-size: 20px">${escapeHtml(formatAmount(dashboard.book.outOnLoanCents))}</div><div class="tile-label">out on loan</div></div>
    <div class="tile"><div class="tile-value">${dashboard.book.activeLoans}</div><div class="tile-label">active loans</div></div>
    <div class="tile"><div class="tile-value">${dashboard.dueThisWeek.length}</div><div class="tile-label">due this week</div></div>
    <div class="tile"><div class="tile-value"${dashboard.pastGrace.length > 0 ? ' style="color: var(--danger)"' : ''}>${dashboard.pastGrace.length}</div><div class="tile-label">past grace</div></div>
  </div>
  <p class="muted">Interest collected this month ${escapeHtml(formatAmount(dashboard.book.interestThisMonthCents))}
    · all time ${escapeHtml(formatAmount(dashboard.book.interestAllTimeCents))}</p>
</div>

${section('Past grace', dashboard.pastGrace.length, [lines(dashboard.pastGrace, 'row-bad')].filter(Boolean), 'Nobody is past grace.', dashboard.pastGrace.length > 0)}
${dashboard.pastGrace.length > 0 ? `<p class="muted">Sending one to market is Lukas's call — *SELL &lt;ref&gt;* on WhatsApp, after the section 8 margin check.</p>` : ''}
${section('In grace', dashboard.inGrace.length, [lines(dashboard.inGrace, '')].filter(Boolean), 'Nobody is in grace.', false)}
${section('Due this week', dashboard.dueThisWeek.length, [lines(dashboard.dueThisWeek, '')].filter(Boolean), 'Nothing falls due this week.', false)}`;
}

/** "3h" / "2 days" — a wait is easier to judge than a timestamp. */
function waited(hours: number): string {
  if (hours < 1) return 'just now';
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day' : `${days} days`;
}

/**
 * Phone comfort for the staff pages, kept here rather than in theme.ts so
 * this page's CSS cannot drift the public site. Nothing wider than the
 * screen: long names, references, phone numbers and amounts wrap in place
 * instead of pushing the page sideways. Tap targets that are links get a
 * 44px hit area; the small muted meta text was 12px, the printed minimum
 * here is 13px and amounts and dates stay tabular so they line up.
 */
const STAFF_PHONE_CSS = `
html, body { overflow-x: clip; max-width: 100%; }
.row { min-width: 0; }
.row-top, .row-who, .row-what, .row-meta { min-width: 0; overflow-wrap: anywhere; }
.ref, .row-meta { overflow-wrap: anywhere; }
.row-meta { font-size: 13px; }
.row-when { font-size: 13px; flex-shrink: 0; }
.row-when.amount { font-size: 15px; font-weight: 700; color: var(--text-primary); font-variant-numeric: tabular-nums; }
.date { font-variant-numeric: tabular-nums; white-space: nowrap; }
.tile-value { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.chip-missing { color: var(--danger); font-weight: 600; }
.chip-have { color: var(--success); font-weight: 600; }
a.queue-link { display: inline-flex; align-items: center; min-height: 44px; padding: 6px 2px; }
.collection-notices p { margin-top: var(--space-2); }
@media (max-width: 420px) {
  .container { padding: var(--space-3); }
  .row { padding: var(--space-3); }
  .tile { padding: var(--space-3); }
}
`;

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="robots" content="noindex, nofollow">
<meta name="color-scheme" content="dark">
<style>${THEME}${DASHBOARD_CSS}${STAFF_PHONE_CSS}</style>
</head>
<body><div class="container">
${body}
<footer>${escapeHtml(BUSINESS.tradingAs)} · staff only<br>
Approvals and prices are Lukas's, and are made over WhatsApp.</footer>
</div></body>
</html>`;
}

