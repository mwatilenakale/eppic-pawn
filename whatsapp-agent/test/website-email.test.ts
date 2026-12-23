import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verificationMailer } from '../src/web/email.ts';
import type { Config } from '../src/config.ts';

test('missing mail configuration never enables an unverified upload path',()=>{
  assert.equal(verificationMailer({} as Config),undefined);
});
test('email integration sends only an access link and rejects delivery errors',async()=>{
  const config={publicBaseUrl:'https://example.test',verificationEmail:{apiKey:'fixture-key',from:'Eppic <applications@example.test>'}} as Config;
  let payload:Record<string,unknown>|undefined;
  const send:typeof fetch=async(url,options)=>{
    assert.equal(url,'https://api.resend.com/emails');
    assert.equal((options!.headers as Record<string,string>).authorization,'Bearer fixture-key');
    payload=JSON.parse(String(options!.body));return new Response('{"id":"fixture"}',{status:200});
  };
  await verificationMailer(config,send)!({to:'customer@example.test',url:'https://example.test/application/access/fixture',requestId:'fixture-id'});
  assert.deepEqual(payload?.to,['customer@example.test']);
  assert.match(String(payload?.text),/Open this link within 30 minutes to carry on/);
  assert.doesNotMatch(String(payload?.text),/fixture-key/);
  await assert.rejects(verificationMailer(config,async()=>new Response('',{status:503}))!({to:'customer@example.test',url:'https://example.test',requestId:'fixture'}),/delivery failed/);
});
