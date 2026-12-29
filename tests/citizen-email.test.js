"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {appOrigin,issueAndQueue,requestFingerprint}=require("../api/_lib/citizen-email");

test("citizen email links require a trusted HTTPS origin",()=>{
 assert.equal(appOrigin({CITIZEN_APP_ORIGIN:"https://portal.example.test"}),"https://portal.example.test");
 for(const value of ["http://portal.example.test","https://portal.example.test/account","https://user:pass@portal.example.test","https://portal.example.test/?x=1"])
  assert.throws(()=>appOrigin({CITIZEN_APP_ORIGIN:value}));
});

test("verification email queues a one-time token link while passing only its hash to storage",async()=>{
 const calls=[];
 const sql=async(strings,...values)=>{
  calls.push({query:strings.join("?"),values});
  return calls.length===1?[{id:"123e4567-e89b-42d3-a456-426614174000"}]:[{id:"outbox-id"}];
 };
 const result=await issueAndQueue(sql,{id:"citizen-id"},"verify_email",{CITIZEN_APP_ORIGIN:"https://portal.example.test"});
 assert.equal(result.queued,true);
 assert.equal(calls.length,2);
 const digest=calls[0].values[2];
 assert.match(digest,/^[a-f0-9]{64}$/);
 const text=calls[1].values[3];
 const link=text.match(/https:\/\/portal\\.example\\.test\/account\\.html#verify=([A-Za-z0-9_-]{43})/);
 assert.ok(link,"email contains a fragment-based verification link");
 assert.equal(crypto.createHash("sha256").update(link[1]).digest("hex"),digest);
 assert.equal(calls[1].values[1],"citizen_verification");
 assert.equal(calls[1].values[4],"citizen-verify:123e4567-e89b-42d3-a456-426614174000");
});

test("reset emails use reset purpose and a separate idempotency prefix",async()=>{
 const calls=[];
 const sql=async(strings,...values)=>{calls.push({values});return calls.length===1?[{id:"123e4567-e89b-42d3-a456-426614174001"}]:[{id:"mail-id"}];};
 await issueAndQueue(sql,{id:"citizen-id"},"reset_password",{CITIZEN_APP_ORIGIN:"https://portal.example.test"});
 assert.equal(calls[1].values[1],"citizen_password_reset");
 assert.match(calls[1].values[3],/30 minutes/);
 assert.equal(calls[1].values[4],"citizen-reset:123e4567-e89b-42d3-a456-426614174001");
});

test("rate-limit fingerprints are keyed and do not expose raw email or IP",()=>{
 const env={CITIZEN_AUTH_SECRET:"x".repeat(32)};
 const a=requestFingerprint("person@example.test",{headers:{"x-forwarded-for":"203.0.113.5"}},env);
 const b=requestFingerprint("person@example.test",{headers:{"x-forwarded-for":"203.0.113.6"}},env);
 assert.match(a,/^[a-f0-9]{64}$/);
 assert.notEqual(a,b);
 assert.equal(a,requestFingerprint("person@example.test",{headers:{"x-forwarded-for":"203.0.113.5"}},env));
});
