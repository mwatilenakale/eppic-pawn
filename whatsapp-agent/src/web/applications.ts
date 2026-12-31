/** Website intake is unverified evidence, never an approval or a customer lookup.
 * A browser credential grants access to exactly one application. Phone/email
 * are contact fields only. Documents reuse encrypted MediaStore storage.
 */
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { sameOrigin } from './origin.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store } from '../store/index.ts';
import { getRules, type Rules } from '../playbook/index.ts';
import { buildQuestionPlan, CHARGER, liveQuestions } from '../intake/questions.ts';
import { proofOfPurchaseFor } from '../requirements.ts';
import { evidenceFormat } from '../whatsapp/media.ts';
import { can } from '../staff/access.ts';
import { escapeHtml as esc } from '../html.ts';
import { page } from './pages.ts';
import { formatAmount } from '../money.ts';
import type { VerificationMailer } from './email.ts';
import { describeAttributes, type ItemAttributes } from '../valuator/condition.ts';
import { noindexHeaders } from './search-engines.ts';

/** Marks the value check's own answers among a precheck's (web/value-checker.ts writes them). */
export const VALUE_CHECK_ANSWERS = 'value-check';

interface Application {
  id: string; precheck_id: string; session_hash: string; expires_at: number;
  name: string; phone: string; email: string; option: 'pawn' | 'sell';
  amount_cents: number; answers: string; visit: 'shop' | 'home'; status: 'draft' | 'submitted';
  collection_address: string | null; collection_fee_cents: number | null;
  email_verified_at: string | null;
  review_stage: 'pending' | 'reviewing' | 'visit-requested';
}
interface Upload { id: string; kind: string; media_path: string; mime_type: string; bytes: number; sha256: string; created_at: string; discarded_at: string | null }
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const websiteNonce = () => randomBytes(32).toString('hex');
const cookieName = (id: string) => `__Host-eppic-${id}`;
/** Security burst limits, unrelated to any lending or valuation calculation. */
function reserveEmail(store: Store, recipient: string): boolean {
  const hash=digest(recipient.trim().toLowerCase()), since=Date.now()-3600000;
  const counts=store.db.prepare('SELECT COUNT(*) total,COALESCE(SUM(recipient_hash=?),0) recipient FROM web_email_attempts WHERE at>?').get(hash,since) as {total:number;recipient:number};
  if(counts.total>=100 || counts.recipient>=5) return false;
  store.db.prepare('INSERT INTO web_email_attempts(id,at,recipient_hash) VALUES(?,?,?)').run(randomUUID(),Date.now(),hash);
  return true;
}
export function websiteCookie(name: string, value: string): string {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=604800`;
}
function cookie(req: IncomingMessage, name: string): string {
  return (req.headers.cookie ?? '').split(';').map(s => s.trim()).find(s => s.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
}
export function validWebsiteCsrf(req: IncomingMessage, submitted: string, credential?: string, name = '__Host-eppic-intake'): boolean {
  const expected = credential ? digest(`csrf:${credential}`) : cookie(req, name);
  return /^[a-f0-9]{64}$/.test(expected) && /^[a-f0-9]{64}$/.test(submitted) &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(submitted));
}
export async function beginWebsiteApplication(store: Store, response: ServerResponse, input: {
  precheckId: string; option: 'pawn' | 'sell'; amountCents: number; name: string; phone: string; email: string;
}, publicBaseUrl: string, mailer?: VerificationMailer): Promise<void> {
  if (!mailer) { customerMessage(response,503,getRules(),"We can't email you yet",'<p>Our email is not working right now. Your estimate is still on the page before this one. Please try again later, or message us on WhatsApp.</p>'); return; }
  const recent = store.db.prepare('SELECT 1 FROM web_applications WHERE lower(email)=lower(?) AND created_at>? LIMIT 1').get(input.email,new Date(Date.now()-60000).toISOString());
  if (recent) {customerMessage(response,429,getRules(),'We just sent you an email',"<p>Please open it to carry on. If you can't see it, look in your spam folder. Still nothing? Wait a minute and try again.</p>");return;}
  if (!reserveEmail(store,input.email)) {customerMessage(response,429,getRules(),'Please wait a little','<p>We have had too many email requests. Look in your inbox and spam folder first. Then try again a little later. Your estimate is still on the page before this one.</p>');return;}
  const id = randomUUID(), secret = websiteNonce(), now = new Date().toISOString();
  const verification = websiteNonce();
  store.db.prepare(`INSERT INTO web_applications
    (id,precheck_id,session_hash,expires_at,name,phone,email,option,amount_cents,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, input.precheckId, digest(secret), Date.now() + 7 * 86400000,
      input.name, input.phone, input.email, input.option, input.amountCents, now, now);
  store.db.prepare('UPDATE web_applications SET verification_hash=?,verification_expires_at=? WHERE id=?').run(digest(verification),Date.now()+30*60000,id);
  store.db.prepare('UPDATE web_applications SET verification_requested_at=? WHERE id=?').run(Date.now(),id);
  try { await mailer({to:input.email,url:`${new URL(publicBaseUrl).origin}/application/access/${verification}`,requestId:`application-${id}`}); }
  catch { store.audit({actor:'website',action:'web.application.email.failed',entity:'web_application',entityId:id,details:{}});customerMessage(response,503,getRules(),'We could not send your email','<p>Please go back and try again in a little while. We have not taken any documents from you.</p>');return; }
  store.audit({actor: 'website', action: 'web.application.created', entity: 'web_application', entityId: id, details: { option: input.option }});
  response.writeHead(303, { ...noindexHeaders(), location: `/application/${id}`, 'set-cookie': websiteCookie(cookieName(id), secret), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  response.end();
}
async function body(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('body-limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
/**
 * A whole page for a customer who has hit a mistake (an old link, a form that
 * expired, a file we could not take). Plain words and what to do next — never a
 * bare status word or a technical sentence they cannot act on. Status codes
 * stay what they were; only what the customer reads changes.
 */
function customerMessage(res: ServerResponse, status: number, rules: Rules, title: string, body: string): void {
  send(res, status, page(title, `<h1>${esc(title)}</h1>${body}`, rules.playbook.whatsapp), true);
}
const LOGIN_LINK = `<p><a class="btn btn-primary" href="/application/login">Ask for a new email link</a></p>`;
/**
 * What a customer typed into a form that we then refused, kept so the page can
 * hand it straight back instead of making them start again. Only ever echoes
 * their own words into their own page; nothing here is saved until it passes.
 */
interface FormDraft {
  answers?: Record<string, string>;
  visit?: string;
  address?: string;
  feeAccepted?: boolean;
  declare?: boolean;
  declarationName?: string;
  uploadKind?: string;
}
function send(res: ServerResponse, status: number, text: string, html = false): void {
  // Every answer from this module belongs to one customer (or to staff
  // looking at one), so it carries `X-Robots-Tag: noindex` with it.
  res.writeHead(status, { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
    'cache-control': 'no-store', 'referrer-policy': 'no-referrer', ...noindexHeaders(), 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
  res.end(text);
}
function files(store: Store, id: string): Upload[] {
  return store.db.prepare('SELECT * FROM web_application_uploads WHERE application_id=? ORDER BY created_at').all(id) as unknown as Upload[];
}
/**
 * Whether this item may be collected at all. Playbook section 9: vehicles
 * are never collected, so a car application is offered the office only —
 * the same rule WhatsApp applies.
 */
function collectable(store: Store, rules: Rules, app: Application): boolean {
  return !(store.precheck(app.precheck_id)!.category_slug === 'cars' && rules.playbook.collectionService.vehiclesExcluded);
}
/**
 * The final-checks choice (spec 01 step G; process review T10). Collection is
 * within Windhoek only, at the playbook's fixed fee, and is not saved unless
 * the customer has ticked to accept that fee and said where (Lukas, 11
 * December 2026). Plain HTML, no script: both fields sit under the choice and
 * the server enforces them.
 */
function visitChoice(store: Store, rules: Rules, app: Application, draft?: FormDraft): string {
  const fee = formatAmount(rules.playbook.collectionService.feeCents);
  const office = `<option value="shop">Bring it to our shop so we can check it</option>`;
  if (!collectable(store, rules, app)) {
    return `<label class="input-label" for="visit">How would you like to do the final checks?</label><select class="input" name="visit" id="visit">${office}</select><p>We check vehicles at our shop. We don't collect vehicles.</p>`;
  }
  // On a returned form the customer's own just-typed choice wins over what
  // was last saved, so a mistake never silently flips them back to the office.
  const home = draft?.visit ? draft.visit === 'home' : app.visit === 'home';
  const address = draft?.address ?? app.collection_address ?? '';
  const feeAccepted = draft?.feeAccepted ?? app.collection_fee_cents !== null;
  return `<label class="input-label" for="visit">How would you like to do the final checks?</label><select class="input" name="visit" id="visit">${office}<option value="home"${home ? ' selected' : ''}>Request assessment and collection at my location within Windhoek (fee ${fee})</option></select>
    <div class="input-group if-home"><label class="input-label" for="collection_address">Your address in Windhoek</label><textarea class="input" id="collection_address" name="collection_address" maxlength="300">${esc(address)}</textarea></div>
    <p class="if-home"><label class="choice"><input type="checkbox" name="collection_fee" value="accept"${feeAccepted ? ' checked' : ''}> I accept the collection fee of ${fee}</label></p>`;
}
function applicationPlan(store: Store, rules: Rules, app: Application) {
  const precheck = store.precheck(app.precheck_id)!;
  const plan = buildQuestionPlan(rules, precheck.category_slug, precheck.variant);
  // Not asked twice: only where the value check it came from has the answer.
  const answered = valueCheckAnswers(store, app)?.missingCharger !== undefined;
  return { ...plan, questions: plan.questions.filter((question) => question.id !== CHARGER || !answered) };
}
/** The condition and accessories given on the value check, which the estimate rests on. */
function valueCheckAnswers(store: Store, app: Application): Partial<ItemAttributes> | null {
  const answers = JSON.parse(store.precheck(app.precheck_id)!.answers || '[]') as unknown;
  if (!Array.isArray(answers)) return null;
  return (answers as { questionId?: string; attributes?: Partial<ItemAttributes> }[]).find((answer) => answer.questionId === VALUE_CHECK_ANSWERS)?.attributes ?? null;
}
/**
 * The questions a customer is actually shown.
 *
 * The private application was rendering the playbook's own checklist text
 * straight onto the page a customer uploads their identity document on:
 * "NO MDM/SCHOOL-MANAGEMENT PROFILE?", "NOT UNDER FINANCE — A HANDSET STILL
 * ON AN ACCOUNT CAN BE SWITCHED OFF REMOTELY BY WHOEVER IS OWED THE MONEY?",
 * sixteen of them. That is staff shorthand and internal reasoning about the
 * customer's honesty, shown to the customer, which the owner asked twice not
 * to do.
 *
 * `questionsForCustomers` already existed for this and was simply never
 * wired in here. It collapses the checklist into the few questions worth
 * asking — one per topic — and drops anything that cannot be put to a
 * customer at all. Nothing is lost: everything dropped is still on the
 * inspection worksheet, where somebody is holding the item.
 *
 * `covers` is what keeps the rest of the system working. One customer answer
 * stands for several internal checks, so it is written back against each of
 * their ids; `missing()`, the staff review screen and the worksheet go on
 * reading the ids they always read.
 */
interface Asked { id: string; ask: string; kind: string; optional: boolean; covers: string[] }

/**
 * The light clean-up for questions that are already customer-readable.
 *
 * These are the photo requests and the description box, which read fine as
 * they are. Two things still have to go, both artefacts of wording written
 * for WhatsApp:
 *
 *   - the reply instructions, which make no sense beside a dropdown;
 *   - the category in brackets at the end, which produced "Tell me exactly
 *     what you have… (Phones (iPhone and Android))" on a page that already
 *     says which category this application is for.
 *
 * And "tell me" becomes "tell us". On WhatsApp the agent is one voice; the
 * website is the shop.
 */
function readable(ask: string): string {
  return ask
    .replace(/^Can you confirm:\s*/i, '')
    .replace(/Reply \*yes\*[\s\S]*$/i, '')
    .replace(/\s*\([^()]*(\([^()]*\))?[^()]*\)\s*$/, '')
    .replace(/\btell me\b/gi, (m) => (m[0] === 'T' ? 'Tell us' : 'tell us'))
    .trim();
}

function askedQuestions(plan: ReturnType<typeof buildQuestionPlan>, kinds: string[]): Asked[] {
  // The plan's confirmations are already the plain questions
  // (`questionsForCustomers`, applied in `buildQuestionPlan`), so the website
  // and WhatsApp ask exactly the same ones. `covers` still carries the
  // internal check ids each answer is written back against.
  return liveQuestions(plan, kinds)
    .filter(q => q.kind !== 'photo')
    .map(q => ({ id: q.id, ask: readable(q.ask), kind: q.kind, optional: Boolean(q.optional), covers: q.covers ?? [q.id] }));
}

/**
 * A vehicle's documents (playbook section 5; Lukas, 11 December 2026): an
 * uploaded certified copy of the ID and uploaded vehicle papers, with the
 * physical certified copy and the original papers brought to the final check.
 */
function isVehicle(store: Store, app: Application): boolean {
  return store.precheck(app.precheck_id)!.category_slug === 'cars';
}
const VEHICLE_ID = 'Certified copy of your ID. Upload a photo of it, and bring the certified copy when we check your item';
const VEHICLE_PAPERS = 'Vehicle papers. Upload a photo of them, and bring the originals when we check your vehicle';

function missing(store: Store, rules: Rules, app: Application, uploads: Upload[]): string[] {
  const kinds = uploads.map(f => f.kind), answers = JSON.parse(app.answers) as Record<string, string>;
  const result: string[] = [];
  const vehicle = isVehicle(store, app);
  if (!kinds.includes('id')) result.push(vehicle ? VEHICLE_ID : rules.playbook.requirements.find(r=>/^id\b|copy of id/i.test(r)) ?? 'ID document');
  if (vehicle && !kinds.includes('vehicle-papers')) result.push(VEHICLE_PAPERS);
  if (!kinds.includes('item')) result.push('Item photo');
  const market = store.db.prepare('SELECT quote_market_cents FROM prechecks WHERE id=?').get(app.precheck_id) as {quote_market_cents: number | null};
  const proof = proofOfPurchaseFor(rules, market.quote_market_cents);
  // Under the threshold, a signed on-screen declaration settles ownership
  // (playbook section 5). At or above it, nothing the customer declares does.
  const declared = market.quote_market_cents !== null && market.quote_market_cents < proof.thresholdCents && Boolean(declarationOf(store, app));
  if (!kinds.includes('ownership') && !declared && (proof.required || !kinds.includes('police-declaration'))) {
    result.push(proof.instruction || 'Proof of ownership, or the permitted police declaration fallback');
  }
  const plan = applicationPlan(store, rules, app);
  for (const q of liveQuestions(plan, kinds)) {
    if (q.optional || q.kind !== 'photo') continue;
    if (q.photoKind && !kinds.includes(q.photoKind) && !['id','item','ownership','police-declaration'].includes(q.photoKind)) result.push(readable(q.ask));
  }
  // Only questions the customer was actually shown can be outstanding for
  // them. A check that is deliberately not asked on the web is the
  // inspection's job, and listing it here as something they have failed to
  // provide is both wrong and unclearable.
  for (const a of askedQuestions(plan, kinds)) {
    if (a.optional) continue;
    if (!a.covers.some(id => answers[id]?.trim())) result.push(a.ask);
  }
  return [...new Set(result)];
}
interface Declaration { statement: string; typed_name: string; phone: string; market_value_cents: number; signed_at: string }
function declarationOf(store: Store, app: Application): Declaration | undefined {
  return store.db.prepare('SELECT * FROM ownership_declarations WHERE application_id=?').get(app.id) as unknown as Declaration | undefined;
}
/**
 * The market value an on-screen declaration may be signed at, or null when it
 * may not be (playbook section 5, "The on-screen ownership declaration"):
 * only under the proof-of-purchase threshold, never at or above it, never
 * where nobody has priced the item, and not where proof of ownership is in.
 */
function declarableValue(store: Store, rules: Rules, app: Application, uploads: Upload[]): number | null {
  const { quote_market_cents: market } = store.db.prepare('SELECT quote_market_cents FROM prechecks WHERE id=?').get(app.precheck_id) as {quote_market_cents: number | null};
  return market !== null && market < rules.playbook.proofOfPurchaseAboveCents && !uploads.some(f => f.kind === 'ownership') ? market : null;
}
/** Why a declaration was refused, in the customer's words (Lukas, 21 December). One reason per case declarableValue refuses. */
export function noDeclarationReason(market: number | null, proofSent: boolean, thresholdCents: number): string {
  if (proofSent) return "You have already sent us proof that the item is yours. You don't need to sign this.";
  if (market === null) return "We can't use a signed statement for this item yet. Please upload your receipt or other proof that the item is yours.";
  return `For items worth ${formatAmount(thresholdCents).replace(/\.00$/, '')} or more we need the original receipt or a settlement letter. Please upload one of these.`;
}
const signedWhen = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Africa/Windhoek', dateStyle: 'long', timeStyle: 'short' });
/**
 * The declaration form, or the record of it once signed. It settles the
 * ownership requirement at this value (`missing`), and is signed again on
 * paper at the visit. It is never recorded as a police declaration.
 */
function declarationCard(store: Store, rules: Rules, app: Application, uploads: Upload[], action: string, hidden: string, draft?: FormDraft): string {
  const signed = declarationOf(store, app);
  if (signed) {
    return `<div class="card"><h2>Ownership declaration signed</h2><p>${esc(signed.statement)}</p><p>Signed by ${esc(signed.typed_name)} on ${esc(signedWhen(signed.signed_at))}, phone ${esc(signed.phone)}. You'll sign it again on paper at your visit.</p></div>`;
  }
  if (declarableValue(store, rules, app, uploads) === null) return '';
  return `<form class="card" action="${action}" method="post">${hidden}<h2>Ownership declaration</h2><p>${esc(rules.playbook.onScreenDeclaration)}</p>
    <label><input type="checkbox" name="declare" value="yes" required${draft?.declare ? ' checked' : ''}> I have read this and it is true</label>
    <label class="input-label" for="declaration_name">Type your full name to sign</label><input class="input" id="declaration_name" name="declaration_name" autocomplete="name" maxlength="120" required value="${esc(draft?.declarationName ?? '')}">
    <p>We record your name, the date and time, and your phone number (${esc(app.phone)}). If you have a receipt or other proof of ownership, upload that instead. If not, signing this is enough for an item of this value, and you'll sign it again on paper at your visit.</p>
    <button class="btn btn-secondary" name="intent" value="declare">Sign declaration</button></form>`;
}
/** What the value check was told, so that nobody types it twice. They can still change it. */
function alreadyTold(store: Store, app: Application): string {
  const known = valueCheckAnswers(store, app);
  return [
    store.precheck(app.precheck_id)!.description,
    known?.mileageKm !== undefined ? `${known.mileageKm.toLocaleString('en-US')} km` : '',
    known?.batteryPct !== undefined ? `battery health ${known.batteryPct}%` : '',
    known?.missingBox !== undefined ? (known.missingBox ? 'no box' : 'with box') : '',
    known?.missingCharger !== undefined ? (known.missingCharger ? 'no charger' : 'with charger') : '',
  ].filter(Boolean).join(', ');
}
function customerPage(store: Store, rules: Rules, app: Application, secret: string, error = '', draft?: FormDraft): string {
  const uploads = files(store, app.id), plan = applicationPlan(store, rules, app), outstanding = missing(store, rules, app, uploads);
  const market=store.db.prepare('SELECT quote_market_cents FROM prechecks WHERE id=?').get(app.precheck_id) as {quote_market_cents:number|null};
  const proof=proofOfPurchaseFor(rules,market.quote_market_cents);
  const answers = JSON.parse(app.answers) as Record<string, string>;
  const csrf = digest(`csrf:${secret}`), action = `/application/${app.id}`;
  const hidden = `<input type="hidden" name="csrf" value="${csrf}">`;
  const questions = askedQuestions(plan, uploads.map(f => f.kind)).map(q => {
    // One customer answer can stand for several internal checks, so the
    // stored value is read from the first of them.
    // A just-typed answer on a refused form wins over the last saved one.
    const stored = draft?.answers?.[q.id] ?? q.covers.map(id => answers[id]).find(v => v !== undefined);
    const label = `<label class="input-label" for="${esc(q.id)}">${esc(q.ask)}${q.optional ? ' (optional)' : ''}</label>`;
    return `<div class="input-group">${label}${q.kind === 'confirm' ?
      `<select class="input" id="${esc(q.id)}" name="${esc(q.id)}"><option value="">Choose</option>${['yes','no','not sure'].map(v => `<option${stored === v ? ' selected' : ''}>${v}</option>`).join('')}</select>` :
      `<textarea class="input" id="${esc(q.id)}" name="${esc(q.id)}" maxlength="2000">${esc(stored ?? (q.id === 'item-description' ? alreadyTold(store, app) : ''))}</textarea>`}</div>`;
  }).join('');
  const kinds = new Map([['id',rules.playbook.requirements.find(r=>/^id\b|copy of id/i.test(r)) ?? 'ID document'], ['item','Item photos'], ['ownership','Proof of ownership'], ['police-declaration','Police declaration (where permitted)']]);
  for (const q of plan.questions) if (q.photoKind && !kinds.has(q.photoKind)) kinds.set(q.photoKind, q.ask);
  if(isVehicle(store, app)) { kinds.set('id', VEHICLE_ID); kinds.set('vehicle-papers', VEHICLE_PAPERS); }
  if(proof.required) {
    kinds.set('ownership','Original receipt or settlement letter');
    kinds.set('police-declaration','Police declaration. At this value it does not replace the receipt');
  }
  return page('Your application | Eppic Pawn Shop', `<header><h1>Thanks, ${esc(app.name.split(/\s+/)[0]!)}</h1><p class="lead">Your ${app.option === 'pawn' ? 'pawn' : 'sale'} application. This is still an estimate; nothing here approves a loan.</p></header>
    <div class="card card-highlight" role="status"><p>${app.amount_cents > 0 ? esc(isVehicle(store, app) ? rules.playbook.website.acceptedOfferVehicle : rules.playbook.website.acceptedOffer)
      : 'Your price is still pending. Our team will confirm it with you before anything goes further, so please wait for that before bringing the item in.'}</p></div>
    ${error ? `<p class="verification-banner" role="alert">${esc(error)}</p>` : ''}
    ${proof.instruction ? `<div class="card"><h2>Proof of ownership needed</h2><p>${esc(proof.instruction)}</p><p>You can still send your application without it, but it stays needed. Only ${esc(rules.playbook.ownerLabel)} can make an exception.</p></div>` : ''}
    <div class="card"><h2>Your progress</h2><ol class="plain"><li>${app.amount_cents > 0 ? 'Offer accepted' : 'Details received'} and email confirmed</li><li>${outstanding.length ? `${outstanding.length} ${outstanding.length === 1 ? 'thing' : 'things'} still needed from you` : 'Everything asked for here is in. We still check it.'}</li><li>${app.status === 'submitted' ? 'Sent to our team. If something is still missing, please add it' : 'Next: send it for review'}</li><li>${app.review_stage === 'reviewing' ? 'Staff are reviewing your application' : app.review_stage === 'visit-requested' ? 'Staff have asked you to visit. Confirm the arrangements with the shop' : 'Our team reviews it'}</li><li>We inspect the item and compare your ID, in person</li><li>If our team gives final approval, you sign the agreement and are paid</li></ol>
    ${outstanding.length ? `<details><summary>See what is still needed</summary><ul class="plain">${outstanding.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
    <p class="muted">Your reference: <code>${esc(app.id)}</code>. Please keep it. You stay signed in on this phone or computer for seven days. After that, <a href="/application/login">ask for a new email link</a>.</p></div>
    <form class="card" action="${action}" method="post">${hidden}<h2>About your item</h2><p>Answer what you know. If you say “no” or “not sure”, we check it with you.</p><p>${esc(rules.playbook.website.resetSafety)}</p>
    ${questions}${visitChoice(store, rules, app, draft)}<p class="muted if-home">${esc(rules.playbook.website.homeAssistance)}</p><button class="btn btn-primary" name="intent" value="save">Save answers</button></form>
    <div class="card"><h2>Documents and photos</h2><p>Required: ${esc(rules.playbook.requirements.find(r=>/^id\b|copy of id/i.test(r)) ?? 'ID document')}. We compare it with your original ID at the inspection. Uploads are encrypted, and only authorised staff can open them.</p><ul class="plain">${uploads.map(f=>`<li>${esc(kinds.get(f.kind) ?? f.kind)} — received</li>`).join('')}</ul>
    ${store.media ? `<form action="${action}/upload" method="post" enctype="multipart/form-data">${hidden}<label for="kind">Document or photo type</label><select class="input" id="kind" name="kind">${[...kinds].map(([k,v])=>`<option value="${esc(k)}"${draft?.uploadKind === k ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select><label for="file">Choose JPEG, PNG, WebP or PDF (maximum 5 MB)</label><input class="input" id="file" name="file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required><button class="btn btn-secondary">Send this file</button></form>` : "<p>We can't take files on this page yet. Please message us on WhatsApp.</p>"}</div>
    ${declarationCard(store, rules, app, uploads, action, hidden, draft)}
    <form class="card" action="${action}" method="post">${hidden}<h2>Send it for review</h2><p>Save your answers first. You can send it even if something is missing, but we still need it before we can go ahead. Sending it does not create a loan or an agreement.</p><button class="btn btn-primary" name="intent" value="submit">Send for review</button></form><form method="post" action="${action}/logout">${hidden}<button class="btn btn-secondary">Sign out of this application</button></form>`, rules.playbook.whatsapp, app.review_stage === 'visit-requested' ? 4 : 3);
}

/** Messages to the owner per application: a customer may change and send again, but not flood his phone. */
const MOST_OWNER_NOTICES = 5;
/** Typed by a stranger: one line, no WhatsApp formatting, and not endless. */
const plain = (value: string, most: number) => {
  const clean = value.replace(/[*_~`]/g, '').replace(/[\s\p{C}]+/gu, ' ').trim();
  return clean.length > most ? `${clean.slice(0, most - 1).trimEnd()}…` : clean;
};
/** Applications sent for review that the owner has not been told about yet, oldest first. */
export function applicationsToTell(store: Store): string[] {
  return (store.db.prepare("SELECT id FROM web_applications WHERE status='submitted' AND owner_notice_due IS NOT NULL ORDER BY owner_notice_due")
    .all() as { id: string }[]).map(row => row.id);
}
/**
 * What the owner is told when a customer presses "Send for review", or null
 * when there is nothing to tell. Contact details and the item only: no email,
 * address, link or document, because this can also go out as a template.
 */
export function applicationNotice(store: Store, rules: Rules, id: string): { body: string; due: string } | null {
  const app = store.db.prepare("SELECT * FROM web_applications WHERE id=? AND status='submitted' AND owner_notice_due IS NOT NULL").get(id) as
    (Application & { owner_notice_due: string; owner_notices: number }) | undefined;
  if (!app) return null;
  const gaps = missing(store, rules, app, files(store, app.id)).length;
  const body = [
    `*Website application ${app.owner_notices > 0 ? 'sent again after changes' : 'sent for review'}*`,
    `${plain(app.name, 80)}, ${plain(app.phone, 20)}`,
    `Item: ${plain(store.precheck(app.precheck_id)!.description, 160)}`,
    `${app.option === 'pawn' ? 'Pawn' : 'Sell'}: ${app.amount_cents > 0 ? `${formatAmount(app.amount_cents)} (estimate)` : 'price not confirmed yet'}`,
    `Final check: ${app.visit === 'home' ? 'collection from the customer' : 'at the shop'}`,
    `Still missing: ${gaps === 0 ? 'nothing' : `${gaps} ${gaps === 1 ? 'thing' : 'things'}`}`,
    'Open it under Applications on your staff page. Nothing has been approved.',
  ].join('\n');
  return { body, due: app.owner_notice_due };
}
/** The message is out. A newer submission made meanwhile stays due. */
export function markApplicationTold(store: Store, id: string, due: string): void {
  store.db.prepare('UPDATE web_applications SET owner_notices=owner_notices+1, owner_notice_due=CASE WHEN owner_notice_due=? THEN NULL ELSE owner_notice_due END WHERE id=?').run(due, id);
}

export async function applicationRequest(req: IncomingMessage, res: ServerResponse, url: URL, store: Store, rules: Rules, publicBaseUrl: string, mailer?: VerificationMailer, tellOwner?: (applicationId: string) => Promise<void>): Promise<boolean> {
  if(url.pathname==='/application/login') {
    if(req.method==='GET') {
      const csrf=websiteNonce();res.setHeader('set-cookie',websiteCookie('__Host-eppic-verify',csrf));
      send(res,200,page('Return to your application',`<h1>Return to your application</h1><p>Enter your application reference and email. If they match, we will email a private access link. Entering these details does not reveal any records.</p><form class="card" method="post"><input type="hidden" name="csrf" value="${csrf}"><label for="reference">Application reference</label><input class="input" id="reference" name="reference" required maxlength="36"><label for="email">Email</label><input class="input" id="email" name="email" type="email" required maxlength="254"><button class="btn btn-primary">Email my access link</button></form>`,rules.playbook.whatsapp),true);return true;
    }
    if(req.method!=='POST' || req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') {customerMessage(res,405,rules,'Please use the button','<p>Use the button on the page to get your email link.</p><p><a href="/application/login">Return to your application</a></p>');return true;}
    const form=new URLSearchParams((await body(req,4096)).toString('utf8'));
    if(!validWebsiteCsrf(req,form.get('csrf') ?? '',undefined,'__Host-eppic-verify')) {customerMessage(res,403,rules,'Please try again','<p>The page was open for too long, so nothing was sent. Please go back and try again.</p><p><a href="/application/login">Return to your application</a></p>');return true;}
    if(!mailer) {customerMessage(res,503,rules,"We can't email you yet",'<p>Our email is not working right now. Please message us on WhatsApp.</p>');return true;}
    const app=store.db.prepare('SELECT id,email,verification_requested_at FROM web_applications WHERE id=? AND lower(email)=lower(?)').get(form.get('reference') ?? '',form.get('email') ?? '') as {id:string;email:string;verification_requested_at:number|null}|undefined;
    if(app && Date.now()-(app.verification_requested_at ?? 0)>60000 && reserveEmail(store,app.email)) {
      const token=websiteNonce();
      store.db.prepare('UPDATE web_applications SET verification_hash=?,verification_expires_at=?,verification_requested_at=? WHERE id=?').run(digest(token),Date.now()+30*60000,Date.now(),app.id);
      try {await mailer({to:app.email,url:`${new URL(publicBaseUrl).origin}/application/access/${token}`,requestId:`access-${randomUUID()}`});}
      catch {store.audit({actor:'website',action:'web.application.email.failed',entity:'web_application',entityId:app.id,details:{}});}
    }
    send(res,200,page('Check your email',`<h1>Check your email</h1><p>If that reference and email match an application, an access link will arrive. Check your spam folder. Please wait a minute before requesting another link.</p>`,rules.playbook.whatsapp),true);return true;
  }
  const access = /^\/application\/access\/([a-f0-9]{64})$/.exec(url.pathname);
  if (access) {
    const token=access[1]!;
    if(req.method==='GET') {
      const csrf=websiteNonce();res.setHeader('set-cookie',websiteCookie('__Host-eppic-verify',csrf));
      send(res,200,page('Open your application',`<h1>Open your application</h1><p>Only carry on if you asked us for an application with this email address. This does not mean we accept the item or the loan.</p><form method="post"><input type="hidden" name="csrf" value="${csrf}"><input type="hidden" name="token" value="${token}"><button class="btn btn-primary">Open my application</button></form><p><a href="/application/login">Ask for a new email link</a></p>`,rules.playbook.whatsapp),true);return true;
    }
    if(req.method!=='POST' || req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') {customerMessage(res,405,rules,'Please use the button','<p>Use the button on the page to carry on.</p><p><a href="/application/login">Ask for a new email link</a></p>');return true;}
    const form=new URLSearchParams((await body(req,4096)).toString('utf8'));
    if(!validWebsiteCsrf(req,form.get('csrf') ?? '',undefined,'__Host-eppic-verify')) {customerMessage(res,403,rules,'Please try again','<p>The page was open for too long, so nothing was sent. Open the link in your email again, or ask for a new one.</p><p><a href="/application/login">Ask for a new email link</a></p>');return true;}
    if(form.get('token')!==token) {customerMessage(res,403,rules,'That link does not match','<p>Please open the link in your email again, or ask for a new one.</p><p><a href="/application/login">Ask for a new email link</a></p>');return true;}
    const app=store.db.prepare('SELECT id FROM web_applications WHERE verification_hash=? AND verification_expires_at>?').get(digest(token),Date.now()) as {id:string}|undefined;
    if(!app) {customerMessage(res,410,rules,'That link no longer works','<p>It is too old, or you have used it already. Please ask for a new one and open the newest email.</p><p><a href="/application/login">Ask for a new email link</a></p>');return true;}
    const secret=websiteNonce();
    const changed=store.db.prepare('UPDATE web_applications SET email_verified_at=?,verification_hash=NULL,verification_expires_at=NULL,session_hash=?,expires_at=? WHERE id=? AND verification_hash=? AND verification_expires_at>?').run(new Date().toISOString(),digest(secret),Date.now()+7*86400000,app.id,digest(token),Date.now());
    if(changed.changes!==1) {customerMessage(res,410,rules,'That link no longer works','<p>It is too old, or you have used it already. Please ask for a new one and open the newest email.</p><p><a href="/application/login">Ask for a new email link</a></p>');return true;}
    store.audit({actor:'website',action:'web.application.email.verified',entity:'web_application',entityId:app.id,details:{}});
    res.writeHead(303,{...noindexHeaders(),location:`/application/${app.id}`,'set-cookie':websiteCookie(cookieName(app.id),secret),'cache-control':'no-store','referrer-policy':'no-referrer'});res.end();return true;
  }
  const staff = /^\/staff\/([A-Za-z0-9_-]{20,64})\/applications(?:\/([a-f0-9-]{36})(?:\/file\/([a-f0-9-]{36}))?)?$/.exec(url.pathname);
  if (staff) {
    const user = store.staffByToken(staff[1]!);
    if (!['GET','POST'].includes(req.method ?? '') || !can(user, 'customers.lookup')) { send(res,404,'Not found'); return true; }
    if (req.method==='POST') {
      if(!staff[2] || staff[3] || req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') {send(res,400,'Invalid review form');return true;}
      const form=new URLSearchParams((await body(req,4096)).toString('utf8'));
      if(form.get('csrf')!==staff[1] || !sameOrigin(req, publicBaseUrl)) {send(res,403,'Invalid form');return true;}
      const stage=form.get('stage');
      if(!['pending','reviewing','visit-requested'].includes(stage ?? '')) {send(res,400,'Invalid review stage; this page cannot approve deals');return true;}
      const changed=store.db.prepare("UPDATE web_applications SET review_stage=?,updated_at=? WHERE id=? AND status='submitted' AND email_verified_at IS NOT NULL").run(stage!,new Date().toISOString(),staff[2]);
      if(changed.changes!==1) {send(res,409,'Only submitted, email-verified applications can enter staff review');return true;}
      store.audit({actor:user!.id,action:'web.application.review.updated',entity:'web_application',entityId:staff[2],details:{stage}});
      res.writeHead(303,{...noindexHeaders(),location:url.pathname,'cache-control':'no-store','referrer-policy':'no-referrer'});res.end();return true;
    }
    if (!staff[2]) {
      const apps = store.db.prepare('SELECT id,name,status,created_at FROM web_applications ORDER BY created_at DESC LIMIT 200').all() as unknown as {id:string;name:string;status:string;created_at:string}[];
      send(res,200,page('Website applications',`<h1>Website applications</h1><p>We haven't checked these contact details or files yet. Nothing here is approved or in the loan book.</p><ul class="plain">${apps.map(a=>`<li><a href="/staff/${staff[1]}/applications/${a.id}">${esc(a.name)} · ${esc(a.status)} · ${esc(a.created_at)}</a></li>`).join('')}</ul>`,rules.playbook.whatsapp),true); return true;
    }
    const app = store.db.prepare('SELECT * FROM web_applications WHERE id=?').get(staff[2]) as unknown as Application | undefined;
    if (!app) { send(res,404,'Not found'); return true; }
    const uploads = files(store,app.id);
    if (staff[3]) {
      const file = uploads.find(f=>f.id===staff[3]);
      if (!file || !store.media) {send(res,404,'Not found');return true;}
      if (file.discarded_at) {send(res,410,'This file was deleted when the enquiry ended (playbook section 9). Its record and the details read from it are kept.');return true;}
      const content = store.media.get(file.media_path);
      store.audit({actor:user!.id,action:'web.application.file.read',entity:'web_application',entityId:app.id,details:{fileId:file.id}});
      res.writeHead(200,{'content-type':'application/octet-stream','content-disposition':'attachment; filename="evidence.bin"','cache-control':'no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer',...noindexHeaders(),'content-security-policy':"default-src 'none'; sandbox"});res.end(content);return true;
    }
    const plan = applicationPlan(store,rules,app);
    const declared = declarationOf(store,app);
    const given = valueCheckAnswers(store,app);
    const declaration = declared ? `<h2>Ownership declaration (signed on screen)</h2><p>${esc(declared.statement)}</p><p>Signed by ${esc(declared.typed_name)} on ${esc(signedWhen(declared.signed_at))}, phone ${esc(declared.phone)}; estimated market value ${esc(formatAmount(declared.market_value_cents))}. <strong>Have the customer sign it again on paper at the visit.</strong> It settles the ownership requirement at this value (playbook section 5), but it is the customer's own word and not a police declaration.</p>` : '';
    send(res,200,page('Review website application',`<h1>Review ${esc(app.name)}</h1><p>${esc(app.phone)} · ${esc(app.email)} (${app.email_verified_at ? 'email confirmed; ID and phone not checked yet' : 'email not confirmed'})</p><p>${esc(app.option)} · ${app.visit === 'home' ? `collection at ${esc(app.collection_address ?? '(no address)')}${app.collection_fee_cents !== null ? ` · fee ${esc(formatAmount(app.collection_fee_cents))} accepted by the customer` : ''}` : 'office'} · ${esc(app.status)}</p>${given ? `<h2>Given on the value check</h2><p>${esc(describeAttributes(given))}. The estimate depends on this, so check each one against the item.</p>` : ''}<h2>Submitted answers</h2><dl>${plan.questions.filter(q=>q.kind!=='photo').map(q=>`<dt>${esc(q.ask)}</dt><dd>${esc((JSON.parse(app.answers) as Record<string,string>)[q.id] ?? 'Not answered')}</dd>`).join('')}</dl><h2>Evidence</h2><ul>${uploads.map(f=>f.discarded_at?`<li>${esc(f.kind)} (${fileSize(f.bytes)}). Received ${esc(f.created_at.slice(0,10))}. File deleted ${esc(f.discarded_at.slice(0,10))} when the enquiry ended</li>`:`<li><a href="${url.pathname}/file/${f.id}">${esc(f.kind)} (${fileSize(f.bytes)})</a></li>`).join('')}</ul>${declaration}<h2>Physical inspection</h2><p>Compare the ID with the customer. For a vehicle, compare it with the certified copy too. Uploaded files and the customer's own answers are not proof. Don't approve or pay out from this screen.</p><ul>${plan.inPersonChecks.map(c=>`<li>${esc(c.text)}</li>`).join('')}</ul><p>${esc(rules.playbook.website.resetSafety)} Then follow the usual inspection, and Lukas approves.</p><h2>Review progress</h2><p>Saving this approves nothing: not the offer, the inspection or the agreement.</p><form method="post"><input type="hidden" name="csrf" value="${staff[1]}"><label for="stage">Staff review stage</label><select class="input" name="stage" id="stage">${[['pending','Pending review'],['reviewing','Review started'],['visit-requested','Request customer visit']].map(([v,l])=>`<option value="${v}"${app.review_stage===v?' selected':''}>${l}</option>`).join('')}</select><button class="btn btn-secondary">Save review stage</button></form><h2>Outstanding</h2><ul>${missing(store,rules,app,uploads).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`,rules.playbook.whatsapp),true);return true;
  }
  const match = /^\/application\/([a-f0-9-]{36})(\/upload|\/logout)?$/.exec(url.pathname);
  if (!match) return false;
  const app = store.db.prepare('SELECT * FROM web_applications WHERE id=?').get(match[1]!) as unknown as Application | undefined;
  const secret = cookie(req,cookieName(match[1]!));
  if (!app || !/^[a-f0-9]{64}$/.test(secret) || digest(secret)!==app.session_hash || Date.now()>app.expires_at) {customerMessage(res,404,rules,"We can't open your application here",'<p>The link may be old, or it may be for another application.</p><p>Ask for a new email link. Then open the newest email on this phone or computer.</p>'+LOGIN_LINK);return true;}
  if (!app.email_verified_at) {send(res,req.method==='GET'?200:403,page('Check your email',`<h1>Check your email</h1><p>Open the email we sent you to carry on. Look in your spam folder too. Your application stays closed until you open that email. The link works for 30 minutes.</p>`,rules.playbook.whatsapp),true);return true;}
  if (req.method==='GET' && !match[2]) {send(res,200,customerPage(store,rules,app,secret),true);return true;}
  if (req.method!=='POST') {send(res,200,customerPage(store,rules,app,secret,'Nothing has changed. Please use the buttons on this page to save, upload, sign or send.'),true);return true;}
  // Referrer-Policy: no-referrer can produce Origin: null on browser forms.
  // Session + CSRF checks remain mandatory, including when Origin is null.
  if (!sameOrigin(req, publicBaseUrl)) {send(res,403,customerPage(store,rules,app,secret,"Something didn't work, so nothing was changed. Please use the buttons on this page. Your answers are still here."),true);return true;}
  try {
    if (match[2]==='/logout') {
      const form=new URLSearchParams((await body(req,4096)).toString('utf8'));
      if(!validWebsiteCsrf(req,form.get('csrf') ?? '',secret)) {send(res,403,customerPage(store,rules,app,secret,'The page was open for too long, so nothing was changed. You are still signed in. Please use the buttons on this page again.'),true);return true;}
      store.db.prepare('UPDATE web_applications SET expires_at=0 WHERE id=?').run(app.id);
      res.setHeader('set-cookie',websiteCookie(cookieName(app.id),'').replace('Max-Age=604800','Max-Age=0'));
      send(res,200,page('Signed out',`<h1>Signed out</h1><p>You are signed out of your application. To come back, <a href="/application/login">ask for a new email link</a>.</p>`,rules.playbook.whatsapp),true);return true;
    }
    if (match[2]==='/upload') {
      if (!store.media) {send(res,503,customerPage(store,rules,app,secret,"We can't take files on this page yet, so we did not get yours. Please message us on WhatsApp."),true);return true;}
      const type = req.headers['content-type'] ?? '';
      if (!type.startsWith('multipart/form-data;')) {send(res,415,customerPage(store,rules,app,secret,'We could not read that file. Please choose it again.'),true);return true;}
      const raw = await body(req,5_000_000 + 65536);
      const form = await new Request('https://localhost',{method:'POST',headers:{'content-type':type},body:new Blob([new Uint8Array(raw)])}).formData();
      if (!validWebsiteCsrf(req,String(form.get('csrf') ?? ''),secret)) {send(res,403,customerPage(store,rules,app,secret,'The page was open for too long, so we did not get your file. Please choose it again.'),true);return true;}
      const kind=String(form.get('kind') ?? ''), file=form.get('file');
      const allowed = new Set(['id','item','ownership','police-declaration',...(isVehicle(store, app) ? ['vehicle-papers'] : []),...applicationPlan(store,rules,app).questions.flatMap(q=>q.photoKind ? [q.photoKind] : [])]);
      if (!allowed.has(kind) || !file || typeof file==='string' || file.size===0 || file.size>5_000_000) {send(res,400,customerPage(store,rules,app,secret,'That file did not reach us. Please choose a file of up to 5 MB and try again.',{uploadKind:kind}),true);return true;}
      const previous=files(store,app.id);
      if(previous.length>=20 || previous.reduce((n,f)=>n+f.bytes,0)+file.size>50_000_000) {send(res,413,customerPage(store,rules,app,secret,'You have sent as many files as we can take here, so we did not get this one. Please message us on WhatsApp if you need to send more.'),true);return true;}
      const content=Buffer.from(await file.arrayBuffer()), format=evidenceFormat(content);
      if(!format || format.mimeType!==file.type || (kind==='item' && format.type!=='image')) {send(res,415,customerPage(store,rules,app,secret,"We can't take that file. Photos must be JPEG, PNG or WebP. Documents can also be PDF. The limit is 5 MB. Your saved answers are still here."),true);return true;}
      const sha256=createHash('sha256').update(content).digest('hex');
      // Pressing upload twice (or reloading the confirmation) must not store
      // the same file twice. The first copy stands; later identical copies are
      // answered as already received instead of being recorded again. The same
      // file sent as another type is a correction, and one we have deleted is
      // needed again, so both are taken.
      if (previous.some(f => f.sha256 === sha256 && f.kind === kind && !f.discarded_at)) {
        res.writeHead(303,{...noindexHeaders(),location:`/application/${app.id}`,'cache-control':'no-store','referrer-policy':'no-referrer'});res.end();return true;
      }
      const blob=store.media.put(content,format.extension), id=randomUUID();
      store.db.prepare('INSERT INTO web_application_uploads(id,application_id,kind,media_path,mime_type,bytes,sha256,created_at) VALUES(?,?,?,?,?,?,?,?)').run(id,app.id,kind,blob.path,format.mimeType,blob.bytes,sha256,new Date().toISOString());
      store.db.prepare("UPDATE web_applications SET status='draft',updated_at=? WHERE id=?").run(new Date().toISOString(),app.id);
      store.audit({actor:'website',action:'web.application.file.uploaded',entity:'web_application',entityId:app.id,details:{fileId:id,kind}});
    } else {
      if (req.headers['content-type']?.split(';')[0]!=='application/x-www-form-urlencoded') {send(res,415,customerPage(store,rules,app,secret,'We could not read that. Your saved answers are still here. Please use the buttons on this page.'),true);return true;}
      const form=new URLSearchParams((await body(req,100_000)).toString('utf8'));
      if(!validWebsiteCsrf(req,form.get('csrf') ?? '',secret)) {send(res,403,customerPage(store,rules,app,secret,'The page was open for too long, so nothing was changed. Your saved answers are still here. Please use the buttons on this page again.'),true);return true;}
      if(form.get('intent')==='submit') {
        const at=new Date().toISOString();
        const changed=store.db.prepare("UPDATE web_applications SET status='submitted',updated_at=?,owner_notice_due=CASE WHEN owner_notices<? THEN ? ELSE NULL END WHERE id=? AND status='draft'").run(at,MOST_OWNER_NOTICES,at,app.id);
        if(changed.changes!==1) {send(res,200,customerPage(store,rules,app,secret,"We've already received your application, so we haven't sent it twice. If something is still missing, please add it."),true);return true;}
        store.audit({actor:'website',action:'web.application.submitted',entity:'web_application',entityId:app.id,details:{}});
        // Never awaited: the customer's page does not depend on WhatsApp.
        void tellOwner?.(app.id);
      } else if(form.get('intent')==='declare') {
        // A second tap, or a reload of the form, keeps the first signature.
        if(!declarationOf(store,app)) {
          const uploads=files(store,app.id), market=declarableValue(store,rules,app,uploads);
          if(market===null) {
            const {quote_market_cents: priced} = store.db.prepare('SELECT quote_market_cents FROM prechecks WHERE id=?').get(app.precheck_id) as {quote_market_cents: number | null};
            send(res,409,customerPage(store,rules,app,secret,noDeclarationReason(priced,uploads.some(f => f.kind === 'ownership'),rules.playbook.proofOfPurchaseAboveCents)),true);return true;
          }
          const name=(form.get('declaration_name') ?? '').trim().replace(/\s+/g,' ');
          if(form.get('declare')!=='yes' || name.length>120 || !/\p{L}+\s+\p{L}+/u.test(name)) {
            send(res,400,customerPage(store,rules,app,secret,'To sign the declaration, tick the box and type your full name and surname.',{declare:form.get('declare')==='yes',declarationName:name}),true);return true;
          }
          const id=randomUUID(), at=new Date().toISOString();
          store.db.prepare('INSERT INTO ownership_declarations(id,application_id,statement,typed_name,phone,market_value_cents,signed_at) VALUES(?,?,?,?,?,?,?)').run(id,app.id,rules.playbook.onScreenDeclaration,name,app.phone,market,at);
          store.audit({actor:'website',action:'web.application.declaration.signed',entity:'web_application',entityId:app.id,details:{declarationId:id}});
        }
      } else if(form.get('intent')==='save') {
        const plan=applicationPlan(store,rules,app), asked=askedQuestions(plan, files(store,app.id).map(f=>f.kind));
        const draft: FormDraft = {
          visit: form.get('visit') ?? undefined,
          address: form.get('collection_address') ?? '',
          feeAccepted: form.get('collection_fee')==='accept',
          answers: Object.fromEntries(asked.map(q=>[q.id,(form.get(q.id) ?? '').trim()])),
        };
        const answers:Record<string,string>={};
        for(const q of asked) {
          const value=(form.get(q.id) ?? '').trim();
          if(value.length>2000 || (q.kind==='confirm' && !['','yes','no','not sure'].includes(value))) {send(res,400,customerPage(store,rules,app,secret,'We could not save one of your answers. Please make it shorter, or choose yes, no or not sure. Then save again. Your other answers are still here.',draft),true);return true;}
          // Written against every internal check the one question stands
          // for, so the worksheet and the staff screen keep reading the ids
          // they have always read.
          for(const id of q.covers) answers[id]=value;
        }
        const visit=form.get('visit');if(!['shop','home'].includes(visit ?? '')) {send(res,400,customerPage(store,rules,app,secret,'How should we check your item? You can bring it to our shop, or ask us to collect it. Please choose one and save again.',draft),true);return true;}
        let address:string|null=null, fee:number|null=null;
        if(visit==='home') {
          if(!collectable(store,rules,app)) {send(res,400,customerPage(store,rules,app,secret,'We check vehicles at our shop. We do not collect them. Your answers are still here. Please save again.',draft),true);return true;}
          address=(form.get('collection_address') ?? '').trim();
          if(address.length>300) {send(res,400,customerPage(store,rules,app,secret,'Your address is too long. Please make it shorter and save again.',draft),true);return true;}
          // Nothing is saved: the page comes back with what they just typed
          // and says what is missing, so a collection is never recorded
          // without the fee accepted and somewhere to go.
          if(address.length<5 || form.get('collection_fee')!=='accept') {
            send(res,400,customerPage(store,rules,app,secret,address.length<5 ? 'For collection, please give your address in Windhoek.' : `For collection, please tick to accept the ${formatAmount(rules.playbook.collectionService.feeCents)} fee. Or choose to bring it to our shop.`,draft),true);
            return true;
          }
          fee=rules.playbook.collectionService.feeCents;
        }
        const alreadyFee = visit==='home' && app.collection_fee_cents===fee && app.collection_address===address;
        store.db.prepare("UPDATE web_applications SET answers=?,visit=?,collection_address=?,collection_fee_cents=?,status='draft',updated_at=? WHERE id=?").run(JSON.stringify(answers),visit!,address,fee,new Date().toISOString(),app.id);
        if(visit==='home' && !alreadyFee) store.audit({actor:'website',action:'collection.fee_confirmed',entity:'web_application',entityId:app.id,details:{feeCents:fee}});
      } else {send(res,400,customerPage(store,rules,app,secret,"That didn't work, so nothing was changed. Please use the buttons on this page."),true);return true;}
    }
    res.writeHead(303,{...noindexHeaders(),location:`/application/${app.id}`,'cache-control':'no-store','referrer-policy':'no-referrer'});res.end();
  } catch(error) {
    if(error instanceof Error && error.message==='body-limit') send(res,413,customerPage(store,rules,app,secret,'That was too big, so nothing was saved. Please choose a file of up to 5 MB and try again.'),true);
    else throw error;
  }
  return true;
}

/** "48213" → "47 KB": a size staff can read at a glance. */
function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
