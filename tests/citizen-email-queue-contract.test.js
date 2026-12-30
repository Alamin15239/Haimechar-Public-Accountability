"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const {issueAndQueue,appOrigin}=require("../api/_lib/citizen-email");

function mockSql(){
 const calls=[];
 const sql=async(strings,...values)=>{
  calls.push({query:Array.from(strings).join("?"),values});
  return calls.length===1?[{id:"token-row-1"}]:[{id:"outbox-row-1"}];
 };
 return {sql,calls};
}

test("verification email stores only a token hash and queues a fragment-based link",async()=>{
 const {sql,calls}=mockSql();
 const result=await issueAndQueue(sql,{id:"citizen-1",email:"person@example.test"},"verify_email",
  {CITIZEN_APP_ORIGIN:"https://haimechar.example"});
 assert.equal(result.queued,true);
 assert.equal(calls.length,2);
 const storedHash=calls[0].values[2];
 const queuedText=calls[1].values[3];
 const match=queuedText.match(/https:\/\/haimechar\.example\/account\.html#verify=([A-Za-z0-9_-]{43})/);
 assert.ok(match,"verification link must use a URL fragment");
 assert.equal(crypto.createHash("sha256").update(match[1]).digest("hex"),storedHash);
 assert.equal(calls[0].values[1],"verify_email");
 assert.equal(calls[1].values[1],"citizen_verification");
 assert.equal(calls[1].values[4],"citizen-verify:token-row-1");
});

test("password reset email uses reset purpose and a reset fragment",async()=>{
 const {sql,calls}=mockSql();
 const result=await issueAndQueue(sql,{id:"citizen-2",email:"person@example.test"},"reset_password",
  {CITIZEN_APP_ORIGIN:"https://haimechar.example"});
 assert.equal(result.queued,true);
 assert.equal(calls[0].values[1],"reset_password");
 assert.equal(calls[1].values[1],"citizen_password_reset");
 assert.match(calls[1].values[3],/\/account\.html#reset=[A-Za-z0-9_-]{43}/);
});

test("unsupported email token purpose is rejected before database access",async()=>{
 const {sql,calls}=mockSql();
 await assert.rejects(()=>issueAndQueue(sql,{id:"citizen-3",email:"person@example.test"},"admin_magic_link",
  {CITIZEN_APP_ORIGIN:"https://haimechar.example"}),/Unsupported citizen email token purpose/);
 assert.equal(calls.length,0);
});

test("invalid app origin is rejected before a token is issued",async()=>{
 const {sql,calls}=mockSql();
 await assert.rejects(()=>issueAndQueue(sql,{id:"citizen-4",email:"person@example.test"},"verify_email",
  {CITIZEN_APP_ORIGIN:"http://haimechar.example"}),/trusted HTTPS origin/);
 assert.equal(calls.length,0);
});

test("app origin accepts only a bare trusted HTTPS origin",()=>{
 assert.equal(appOrigin({CITIZEN_APP_ORIGIN:"https://haimechar.example"}),"https://haimechar.example");
 for(const value of ["http://haimechar.example","https://haimechar.example/path","https://user:pass@haimechar.example","https://haimechar.example/?x=1"])
  assert.throws(()=>appOrigin({CITIZEN_APP_ORIGIN:value}),/trusted HTTPS origin/);
});
