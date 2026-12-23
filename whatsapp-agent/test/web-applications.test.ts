import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store, generateMediaKey } from '../src/store/index.ts';
import { buildServer } from '../src/server.ts';
import { MemoryTransport } from '../src/whatsapp/transport.ts';
import { buildQuestionPlan } from '../src/intake/questions.ts';
import { loadRules } from '../src/playbook/index.ts';
import { PriceMemory } from '../src/valuator/memory.ts';
import { formatAmount } from '../src/money.ts';

const directory=mkdtempSync(join(tmpdir(),'eppic-application-'));
const store=new Store(':memory:',{mediaDirectory:directory,mediaKey:Buffer.from(generateMediaKey(),'hex')});
const transport=new MemoryTransport();
const emailedLinks=new Map<string,string>();
const built=buildServer({port:0,whatsapp:{token:'t',phoneNumberId:'p',appSecret:'s',verifyToken:'v'},ownerPhone:'+264811110000',ownerName:'Lukas',publicBaseUrl:'https://example.test',dbPath:':memory:',mediaDirectory:directory,mediaKey:Buffer.from(generateMediaKey(),'hex'),anthropicApiKey:null,openaiApiKey:null,valuatorProvider:null},{store,transport,valuator:null,verificationMailer:async m=>{emailedLinks.set(m.to,m.url);}});
let base:string;
before(async()=>{await new Promise<void>(r=>built.server.listen(0,r));base=`http://127.0.0.1:${(built.server.address() as {port:number}).port}`;});
after(async()=>{await built.shutdown();store.close();rmSync(directory,{recursive:true,force:true});});
const nonce=(html:string)=>/name="csrf" value="([a-f0-9]+)"/.exec(html)![1]!;
const post=(path:string,fields:Record<string,string>,cookie='',origin='https://example.test')=>fetch(base+path,{method:'POST',redirect:'manual',headers:{cookie,origin,'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(fields)});
async function application() {
  const id=store.recordPrecheck({categorySlug:'phones',variant:'iphone',description:'iPhone 15 128GB',answers:[],status:'ready',loanCents:180000,buyNowCents:225000});
  store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(400000,id);
  const start=await post('/continue',{precheck:id,option:'pawn'});
  const csrf=nonce(await start.text()), initialCookie=start.headers.get('set-cookie')!.split(';')[0]!;
  const email=`test+${id}@example.test`;
  const response=await post('/continue',{precheck:id,option:'pawn',step:'details',csrf,name:'Test Customer',phone:'081 123 4567',email},initialCookie);
  assert.equal(response.status,303);
  assert.match(response.headers.get('set-cookie')!,/HttpOnly; Secure; SameSite=Strict/);
  const path=response.headers.get('location')!, pendingCookie=response.headers.get('set-cookie')!.split(';')[0]!;
  const locked=await fetch(base+path,{headers:{cookie:pendingCookie}});
  assert.match(await locked.text(),/Check your email/);
  assert.equal((await post(path,{intent:'save',csrf:'0'.repeat(64)},pendingCookie)).status,403);
  const access=new URL(emailedLinks.get(email)!);
  const confirmation=await fetch(base+access.pathname), confirmationCsrf=nonce(await confirmation.text());
  const confirmationCookie=confirmation.headers.get('set-cookie')!.split(';')[0]!;
  const verified=await post(access.pathname,{token:access.pathname.split('/').pop()!,csrf:confirmationCsrf},confirmationCookie);
  assert.equal(verified.status,303);
  const cookie=verified.headers.get('set-cookie')!.split(';')[0]!;
  assert.equal((await post(access.pathname,{token:access.pathname.split('/').pop()!,csrf:confirmationCsrf},confirmationCookie)).status,410,'email link is single use');
  const page=await fetch(base+path,{headers:{cookie}}), html=await page.text();
  assert.equal(page.headers.get('cache-control'),'no-store');
  return {id,path,cookie,csrf:nonce(html),html};
}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1T8AAAAASUVORK5CYII=','base64');
async function upload(app:Awaited<ReturnType<typeof application>>,kind:string,content=png,mime='image/png',csrf=app.csrf) {
  const form=new FormData();form.set('csrf',csrf);form.set('kind',kind);form.set('file',new Blob([new Uint8Array(content)],{type:mime}),'evidence.png');
  return fetch(base+app.path+'/upload',{method:'POST',redirect:'manual',headers:{cookie:app.cookie,origin:'https://example.test'},body:form});
}
test('private browser sessions cannot read or edit another application',async()=>{
  const a=await application(), b=await application();
  assert.equal((await fetch(base+a.path)).status,404);
  assert.equal((await fetch(base+a.path,{headers:{cookie:b.cookie}})).status,404);
  assert.equal((await post(a.path,{intent:'save',csrf:a.csrf},b.cookie)).status,404);
  assert.equal((await post(a.path,{intent:'save',csrf:'0'.repeat(64)},a.cookie)).status,403);
  assert.equal((await post(a.path,{intent:'save',csrf:a.csrf},a.cookie,'https://attacker.test')).status,403);
  assert.equal((await post(a.path,{intent:'save',csrf:a.csrf,visit:'shop'},a.cookie,'null')).status,303,'privacy-preserving browser form is accepted with CSRF');
  assert.equal((await post(a.path,{intent:'save',csrf:'0'.repeat(64),visit:'shop'},a.cookie,'null')).status,403,'null Origin never bypasses CSRF');
  store.db.prepare('UPDATE web_applications SET expires_at=0 WHERE id=?').run(a.path.split('/').pop()!);
  assert.equal((await fetch(base+a.path,{headers:{cookie:a.cookie}})).status,404);
});
test('contact details need the intake nonce and valid email, never a client amount',async()=>{
  const app=await application();
  const denied=await post('/continue',{precheck:app.id,option:'pawn',step:'details',name:'Forged',phone:'0811234567',email:'bad'});
  assert.equal(denied.status,403);
  const row=store.db.prepare('SELECT * FROM web_applications WHERE precheck_id=?').get(app.id)!;
  assert.equal(row.amount_cents,180000);assert.equal(row.status,'draft');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM ledger_entries').get()!.n,0);
});
test('uploads are encrypted and exposed only to authorised staff',async()=>{
  const app=await application();
  assert.equal((await upload(app,'id')).status,303);
  const file=store.db.prepare('SELECT * FROM web_application_uploads WHERE application_id=?').get(app.path.split('/').pop()!)!;
  assert.ok(!readFileSync(String(file.media_path)).equals(png));
  assert.equal((await fetch(base+app.path+'/file/'+file.id,{headers:{cookie:app.cookie}})).status,404);
  assert.equal((await upload(app,'id',Buffer.from('<svg onload="alert(1)">'),'image/png')).status,415);
  assert.equal((await upload(app,'id',png,'image/png','0'.repeat(64))).status,403);
  assert.equal((await upload(app,'unknown')).status,400);
  const user=store.ensureUser({name:'Inspector',phone:'+264819990000',role:'inspector'}), token=store.issueStaffToken(user.id,'test').token;
  const queue=await fetch(`${base}/staff/${token}/applications`);assert.equal(queue.status,200);
  const path=`/staff/${token}/applications/${app.path.split('/').pop()}/file/${file.id}`;
  const download=await fetch(base+path);assert.equal(download.status,200);
  assert.equal(download.headers.get('content-type'),'application/octet-stream');
  assert.deepEqual(Buffer.from(await download.arrayBuffer()),png);
  assert.equal((await fetch(base+path.replace(token,'x'.repeat(32)))).status,404);
});
test('gaps remain outstanding after submission; remote intake creates no loan or approval',async()=>{
  const app=await application();
  assert.equal((await post(app.path,{intent:'submit',csrf:app.csrf},app.cookie)).status,303);
  const pending=await fetch(base+app.path,{headers:{cookie:app.cookie}});
  assert.match(await pending.text(),/Sent to our team\. If something is still missing, please add it/);
  const plan=buildQuestionPlan(loadRules(),'phones','iphone');
  const answers:Record<string,string>={csrf:app.csrf,intent:'save',visit:'home',collection_fee:'accept',collection_address:'5 Nelson Mandela Ave, Klein Windhoek'};
  for(const q of plan.questions) {
    if(q.kind==='photo' && q.photoKind) assert.equal((await upload(app,q.photoKind)).status,303);
    else answers[q.id]=q.kind==='confirm'?'not sure':'Fixture response';
  }
  assert.equal((await post(app.path,answers,app.cookie)).status,303);
  assert.equal((await post(app.path,{intent:'submit',csrf:app.csrf},app.cookie)).status,303);
  const row=store.db.prepare('SELECT * FROM web_applications WHERE precheck_id=?').get(app.id)!;
  assert.equal(row.status,'submitted');assert.equal(row.visit,'home');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM ledger_entries').get()!.n,0);
  assert.ok(transport.sent.every(m=>m.to==='+264811110000'),'website submissions message only the owner, never a customer');
});
test('collection is saved only with the fee accepted and an address in Windhoek',async()=>{
  const app=await application();const id=app.path.split('/').pop()!;
  const form=await (await fetch(base+app.path,{headers:{cookie:app.cookie}})).text();
  assert.match(form,/I accept the collection fee of N\$70\.00/);
  assert.match(form,/Outside Windhoek\? Contact us to discuss possible arrangements\./);
  const noFee=await post(app.path,{csrf:app.csrf,intent:'save',visit:'home',collection_address:'5 Nelson Mandela Ave, Klein Windhoek'},app.cookie);
  assert.equal(noFee.status,400);assert.match(await noFee.text(),/tick to accept the N\$70\.00 fee/);
  const noAddress=await post(app.path,{csrf:app.csrf,intent:'save',visit:'home',collection_fee:'accept'},app.cookie);
  assert.equal(noAddress.status,400);assert.match(await noAddress.text(),/your address in Windhoek/);
  let row=store.db.prepare('SELECT * FROM web_applications WHERE id=?').get(id)!;
  assert.equal(row.visit,'shop','nothing was saved');assert.equal(row.collection_fee_cents,null);
  assert.equal((await post(app.path,{csrf:app.csrf,intent:'save',visit:'home',collection_fee:'accept',collection_address:'5 Nelson Mandela Ave, Klein Windhoek'},app.cookie)).status,303);
  row=store.db.prepare('SELECT * FROM web_applications WHERE id=?').get(id)!;
  assert.equal(row.visit,'home');assert.equal(row.collection_fee_cents,7000);assert.equal(row.collection_address,'5 Nelson Mandela Ave, Klein Windhoek');
  assert.equal((await post(app.path,{csrf:app.csrf,intent:'save',visit:'shop'},app.cookie)).status,303);
  row=store.db.prepare('SELECT * FROM web_applications WHERE id=?').get(id)!;
  assert.equal(row.collection_fee_cents,null,'an office visit carries no fee');
});
test('a vehicle is offered the office only, and a forged collection request is refused',async()=>{
  const app=await application();store.db.prepare("UPDATE prechecks SET category_slug='cars', variant=NULL WHERE id=?").run(app.id);
  const form=await (await fetch(base+app.path,{headers:{cookie:app.cookie}})).text();
  assert.doesNotMatch(form,/value="home"/);assert.match(form,/We don(?:'|&#39;)t collect vehicles/);
  assert.equal((await post(app.path,{csrf:app.csrf,intent:'save',visit:'home',collection_fee:'accept',collection_address:'5 Nelson Mandela Ave'},app.cookie)).status,400);
});
test('high-value ownership rules cannot be satisfied by declaration alone',async()=>{
  const app=await application();store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(10000000,app.id);
  await upload(app,'police-declaration');await upload(app,'id');await upload(app,'item');
  const response=await post(app.path,{intent:'submit',csrf:app.csrf},app.cookie);
  assert.equal(response.status,303);
  const page=await fetch(base+app.path,{headers:{cookie:app.cookie}});
  assert.match(await page.text(),/original receipt/);
});

const declarationRow=(app:Awaited<ReturnType<typeof application>>)=>store.db.prepare('SELECT * FROM ownership_declarations WHERE application_id=?').get(app.path.split('/').pop()!) as Record<string,unknown>|undefined;
const view=async(app:Awaited<ReturnType<typeof application>>)=>(await fetch(base+app.path,{headers:{cookie:app.cookie}})).text();
test('the on-screen declaration records the name, the time and the phone, and settles ownership under the threshold',async()=>{
  const app=await application(), sign={intent:'declare',csrf:app.csrf,declare:'yes',declaration_name:'Test  Customer'};
  assert.match(app.html,/I declare that I am the lawful owner of this item/);
  for(const bad of [{...sign,declare:''},{...sign,declaration_name:'Test'},{...sign,declaration_name:''}]) {
    const refused=await post(app.path,bad,app.cookie);assert.equal(refused.status,400);assert.match(await refused.text(),/tick the box and type your full name/);
  }
  assert.equal((await post(app.path,{...sign,csrf:'0'.repeat(64)},app.cookie)).status,403);
  assert.equal(declarationRow(app),undefined);
  assert.equal((await post(app.path,sign,app.cookie)).status,303);
  const row=declarationRow(app)!;
  assert.equal(row['typed_name'],'Test Customer');assert.equal(row['phone'],'081 123 4567','the number on the application');
  assert.ok(Math.abs(Date.now()-Date.parse(String(row['signed_at'])))<60000);
  assert.equal(row['statement'],loadRules().playbook.onScreenDeclaration,'word for word from the playbook');
  const after=await view(app);
  assert.match(after,/sign it again on paper at your visit/);
  const ownershipOutstanding=/Proof of ownership, or the permitted police declaration fallback/;
  assert.match(app.html,ownershipOutstanding);
  assert.doesNotMatch(after,ownershipOutstanding,'settled at this value (Lukas, 12 December 2026)');
  // Priced at the threshold afterwards, the same signature settles nothing.
  store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(loadRules().playbook.proofOfPurchaseAboveCents,app.id);
  assert.match(await view(app),ownershipOutstanding);
  store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(400000,app.id);
  // The first signature stands, and cannot be rewritten.
  await post(app.path,{...sign,declaration_name:'Somebody Else'},app.cookie);
  assert.equal(declarationRow(app)!['typed_name'],'Test Customer');
  assert.throws(()=>store.db.prepare("UPDATE ownership_declarations SET typed_name='x'").run(),/cannot be edited/);
  assert.throws(()=>store.db.prepare('DELETE FROM ownership_declarations').run(),/cannot be deleted/);
  const user=store.ensureUser({name:'Inspector',phone:'+264819990000',role:'inspector'}), token=store.issueStaffToken(user.id,'test').token;
  const staff=await (await fetch(`${base}/staff/${token}/applications/${app.path.split('/').pop()}`)).text();
  assert.match(staff,/Have the customer sign it again on paper at the visit/);assert.match(staff,/not a police declaration/);
});
test('no on-screen declaration at or above the threshold, without a price, or with proof of ownership in',async()=>{
  const threshold=loadRules().playbook.proofOfPurchaseAboveCents;
  for(const [market,offered] of [[threshold-1,true],[threshold,false],[threshold+1,false],[null,false]] as const) {
    const app=await application();store.db.prepare('UPDATE prechecks SET quote_market_cents=? WHERE id=?').run(market,app.id);
    assert.equal(/Sign declaration/.test(await view(app)),offered,`market ${market}`);
    // The server decides, not the page: a forged form is refused too.
    const response=await post(app.path,{intent:'declare',csrf:app.csrf,declare:'yes',declaration_name:'Test Customer'},app.cookie);
    assert.equal(response.status,offered?303:409);assert.equal(Boolean(declarationRow(app)),offered);
    // Each refusal says why, in the customer's words (texts 33 and 33b, Lukas 21 December).
    if(!offered) {
      const said=await response.text();
      if(market===null) assert.match(said,/We can(?:'|&#39;)t use a signed statement for this item yet\. Please upload your receipt or other proof that the item is yours\./);
      else assert.ok(said.includes(`For items worth ${formatAmount(threshold).replace(/\.00$/,'')} or more we need the original receipt or a settlement letter. Please upload one of these.`),`market ${market}`);
    }
  }
  const proven=await application();await upload(proven,'ownership');
  assert.doesNotMatch(await view(proven),/Sign declaration/);
  // Text 33c: proof already in, so a forged form is refused and told it need not sign.
  const refused=await post(proven.path,{intent:'declare',csrf:proven.csrf,declare:'yes',declaration_name:'Test Customer'},proven.cookie);
  assert.equal(refused.status,409);
  assert.match(await refused.text(),/You have already sent us proof that the item is yours\. You don(?:'|&#39;)t need to sign this\./);
});
test('staff can update review progress but cannot approve or release a deal',async()=>{
  const app=await application();await post(app.path,{intent:'submit',csrf:app.csrf},app.cookie);
  const user=store.ensureUser({name:'Review staff',phone:'+264819990001',role:'inspector'}), token=store.issueStaffToken(user.id,'review test').token;
  const path=`/staff/${token}/applications/${app.path.split('/').pop()}`;
  assert.equal((await post(path,{csrf:token,stage:'reviewing'})).status,303);
  const progress=await fetch(base+app.path,{headers:{cookie:app.cookie}});
  assert.match(await progress.text(),/Staff are reviewing/);
  assert.equal((await post(path,{csrf:token,stage:'approved'})).status,400);
  assert.equal((await post(path,{csrf:'forged',stage:'visit-requested'})).status,403);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM approvals').get()!.n,0);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM contracts').get()!.n,0);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM ledger_entries').get()!.n,0);
});

test('returning to an application requires a fresh emailed link, not a typed email',async()=>{
  const app=await application(), appId=app.path.split('/').pop()!;
  store.db.prepare('UPDATE web_applications SET verification_requested_at=0 WHERE id=?').run(appId);
  const page=await fetch(base+'/application/login'), html=await page.text();
  const cookie=page.headers.get('set-cookie')!.split(';')[0]!;
  const response=await post('/application/login',{csrf:nonce(html),reference:appId,email:`test+${app.id}@example.test`},cookie);
  assert.equal(response.status,200);
  assert.doesNotMatch(await response.text(),/Test Customer|Detailed item checks/);
  const link=new URL(emailedLinks.get(`test+${app.id}@example.test`)!);
  assert.equal((await post(link.pathname,{token:link.pathname.split('/').pop()!})).status,403,'cannot force login without confirmation nonce');
  const confirm=await fetch(base+link.pathname), csrf=nonce(await confirm.text()), verifyCookie=confirm.headers.get('set-cookie')!.split(';')[0]!;
  store.db.prepare('UPDATE web_applications SET verification_expires_at=0 WHERE id=?').run(appId);
  assert.equal((await post(link.pathname,{token:link.pathname.split('/').pop()!,csrf},verifyCookie)).status,410);
});

test('the accepted ID requirement comes from the approved playbook',async()=>{
  const app=await application();assert.match(app.html,/ID — clear photos of it are enough; for a vehicle, a certified copy/);
  assert.doesNotMatch(app.html,/ordinary copy of ID/);
  assert.match(app.html,/informed consent/);
});

test('signing out invalidates the browser session without deleting evidence',async()=>{
  const app=await application();await upload(app,'id');
  assert.equal((await post(app.path+'/logout',{csrf:app.csrf},app.cookie)).status,200);
  assert.equal((await fetch(base+app.path,{headers:{cookie:app.cookie}})).status,404);
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM web_application_uploads WHERE application_id=?').get(app.path.split('/').pop()!)!.n,1);
});

test('iPhone acceptance scenario shows only three figures, then supports Pawn and Sell without WhatsApp',async()=>{
  const description='iPhone 15, 128GB, original box, no receipt, 95% battery health, no visible damage';
  new PriceMemory(store,loadRules()).remember({key:{categorySlug:'phones',variant:'iphone',description},marketValueCents:1044000,assessedValueCents:783000,loanCents:391500,buyNowCents:489375,adjustedBy:store.owner()!.id,note:'Fixture only'});
  // Phase 3: figures are public only in a category cleared after its accuracy test.
  store.db.prepare('INSERT OR IGNORE INTO public_range_categories (category_slug, cleared_by, cleared_at) VALUES (?,?,?)').run('phones',store.owner()!.id,new Date().toISOString());
  // The first page (since process review T2, the Value Checker's) asks for nothing personal.
  const first=await fetch(base+'/apply?category=phones&variant=iphone'), initial=await first.text();
  // Item photos may be given; nothing personal is asked (playbook section 12).
  assert.doesNotMatch(initial,/name="email"|name="phone"|name="name"|name="kind"/);
  const estimate=await post('/apply',{category:'phones',variant:'iphone',description}), figures=await estimate.text();
  assert.equal(estimate.status,200);assert.equal((figures.match(/N\$/g) ?? []).length,3);
  assert.doesNotMatch(figures,/Assessed value|N\$7,830/);
  assert.match(figures,/Estimated current market value/);assert.match(figures,/Estimated pawn loan/);assert.match(figures,/Estimated purchase offer/);
  const precheck=/name="precheck" value="([^"]+)"/.exec(figures)![1]!;
  for(const option of ['pawn','sell']) {
    const start=await post('/continue',{precheck,option}), csrf=nonce(await start.text()), cookie=start.headers.get('set-cookie')!.split(';')[0]!;
    const email=`acceptance-${option}@example.test`;
    const created=await post('/continue',{precheck,option,step:'details',csrf,name:'Acceptance Fixture',phone:'0810000000',email},cookie);
    assert.equal(created.status,303);
    const access=new URL(emailedLinks.get(email)!), confirmation=await fetch(base+access.pathname), confirmationCsrf=nonce(await confirmation.text());
    const verified=await post(access.pathname,{token:access.pathname.split('/').pop()!,csrf:confirmationCsrf},confirmation.headers.get('set-cookie')!.split(';')[0]!);
    const appCookie=verified.headers.get('set-cookie')!.split(';')[0]!, path=created.headers.get('location')!;
    const page=await fetch(base+path,{headers:{cookie:appCookie}}), html=await page.text();
    assert.match(html,/ID — clear photos of it are enough; for a vehicle, a certified copy/);assert.match(html,/original receipt/);
    assert.match(html,/police declaration/i,'fallback is explained, not automatically accepted above the threshold');
    assert.equal((await post(path,{csrf:nonce(html),intent:'submit'},appCookie)).status,303,'can submit with gaps for review');
  }
  assert.ok(transport.sent.every(m=>m.to==='+264811110000'),'only the owner is messaged');
  assert.equal(store.db.prepare('SELECT COUNT(*) n FROM ledger_entries').get()!.n,0);
});

/**
 * What the private application page is allowed to say to a customer.
 *
 * It was rendering the playbook's checklist verbatim — "NO MDM/SCHOOL-
 * MANAGEMENT PROFILE?", "NOT UNDER FINANCE — A HANDSET STILL ON AN ACCOUNT
 * CAN BE SWITCHED OFF REMOTELY BY WHOEVER IS OWED THE MONEY?" — on the same
 * screen a customer uploads their identity document on. The owner asked
 * twice that internal screening notes not be put to customers.
 */
test('the application page asks customer questions, not the staff checklist', async () => {
  const app = await application();
  const page = await fetch(base + app.path, { headers: { cookie: app.cookie } });
  const html = await page.text();

  // Scoped to the question labels. Elsewhere on the page the owner-approved
  // reset-safety guidance legitimately mentions Activation Lock — that is
  // advice to the customer, not a checklist item put to them as a question.
  const labels = [...html.matchAll(/<label class="input-label"[^>]*>([^<]*)</g)].map((m) => m[1]!);
  assert.ok(labels.length > 0, 'the form should have labelled questions');

  for (const internal of [
    'MDM', 'school-management', 'Knox', 'Factory Reset Protection',
    'device administrator', 'Activation Lock', 'iCloud/account',
    'test call for speakers', 'Face ID check',
    'switched off remotely by whoever is owed the money',
    'evidence against them if false',
    'Can you confirm',
    'Reply *yes*',
  ]) {
    const leaked = labels.find((label) => label.includes(internal));
    assert.ok(!leaked, `the staff wording "${internal}" is asked of the customer: "${leaked}"`);
  }

  // And it does ask the things that matter, in words a customer can answer.
  assert.match(html, /fully paid off/i, 'the encumbrance question must still be asked');
  assert.match(html, /accounts and passwords/i, 'the lock question must still be asked');
});

test('one customer answer satisfies every internal check behind it', async () => {
  const app = await application();
  const page = await fetch(base + app.path, { headers: { cookie: app.cookie } });
  const html = await page.text();

  // Answer the grouped questions the page actually shows.
  const fields = [...html.matchAll(/<select class="input" id="([^"]+)"/g)].map((m) => m[1]!);
  assert.ok(fields.length > 0 && fields.length <= 4, `expected a short form, got ${fields.length} questions`);

  const body = new URLSearchParams({ csrf: app.csrf, intent: 'save', visit: 'shop' });
  for (const field of fields) body.set(field, 'yes');
  const saved = await fetch(base + app.path, {
    method: 'POST', redirect: 'manual',
    headers: { cookie: app.cookie, origin: 'https://example.test', 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  assert.equal(saved.status, 303);

  // The stored answers are keyed by the internal check ids, so the staff
  // worksheet and the outstanding list keep working unchanged.
  const row = store.db.prepare('SELECT answers FROM web_applications WHERE id=?').get(app.path.split('/').pop()!) as { answers: string };
  const answers = JSON.parse(row.answers) as Record<string, string>;
  assert.ok(Object.keys(answers).length > fields.length,
    'one answer should have been written against several internal checks');
  assert.ok(Object.values(answers).every((v) => v === 'yes' || v === ''));

  // And nothing the customer answered is still listed as outstanding.
  const after = await (await fetch(base + app.path, { headers: { cookie: app.cookie } })).text();
  const needed = /See what is still needed<\/summary>([\s\S]*?)<\/details>/.exec(after)?.[1];
  assert.ok(needed, 'the list of what is still needed is on the page');
  assert.doesNotMatch(needed, /fully paid off/, 'an answered question must not remain outstanding');
});

test('what the value check was told is filled in, not asked again, and the customer can still change it', async () => {
  const app = await application();
  const id = app.path.split('/').pop()!;
  const { precheck_id } = store.db.prepare('SELECT precheck_id FROM web_applications WHERE id=?').get(id) as { precheck_id: string };
  store.db.prepare('UPDATE prechecks SET answers=? WHERE id=?')
    .run(JSON.stringify([{ questionId: 'value-check', attributes: { batteryPct: 88, missingBox: false, missingCharger: true } }]), precheck_id);
  const read = async () => (await (await fetch(base + app.path, { headers: { cookie: app.cookie } })).text());
  assert.match(await read(), />iPhone 15 128GB, battery health 88%, with box, no charger<\/textarea>/);
  assert.equal((await post(app.path, { csrf: app.csrf, intent: 'save', visit: 'shop', 'item-description': 'iPhone 15 128GB, new battery' }, app.cookie)).status, 303);
  assert.match(await read(), />iPhone 15 128GB, new battery<\/textarea>/);
});

test('while the price is pending the page never says an offer was accepted', async () => {
  const app = await application();
  const id = app.path.split('/').pop()!;
  const read = async () => (await (await fetch(base + app.path, { headers: { cookie: app.cookie } })).text());
  store.db.prepare('UPDATE web_applications SET amount_cents=300000 WHERE id=?').run(id);
  assert.match(await read(), /Offer accepted and email confirmed/);
  store.db.prepare('UPDATE web_applications SET amount_cents=0 WHERE id=?').run(id);
  const pending = await read();
  assert.match(pending, /Your price is still pending/);
  assert.doesNotMatch(pending, /offer accepted|accepted our/i);
});
