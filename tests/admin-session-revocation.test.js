"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const KEYS=["ADMIN_EMAIL","ADMIN_PASSWORD_HASH","ADMIN_SESSION_SECRET","ADMIN_DATABASE_URL","ADMIN_ORIGIN"];
const saved=Object.fromEntries(KEYS.map(k=>[k,process.env[k]]));
process.env.ADMIN_EMAIL="admin@example.test";
process.env.ADMIN_PASSWORD_HASH="salt:hash";
process.env.ADMIN_SESSION_SECRET="test-session-secret-with-sufficient-entropy";
process.env.ADMIN_DATABASE_URL="postgres://example.test/db";
process.env.ADMIN_ORIGIN="https://admin.example.test";
const {issue,verify,sessionHash,createRequireAdmin,createRevokeSession}=require("../admin/api/_lib/auth");
function response(){return {code:null,body:null,status(code){this.code=code;return this;},json(body){this.body=body;return this;}}}
function request(token){return {headers:{cookie:"__Host-haimechar_admin="+encodeURIComponent(token)}}}
function fakeNeon(resultOrError){let args;return {getArgs:()=>args,neonImpl:()=>async(strings,...values)=>{args=values;if(resultOrError instanceof Error)throw resultOrError;return resultOrError;}}}
test("session registry uses a SHA-256 digest, not the bearer nonce",()=>{
 const user=verify(issue(process.env.ADMIN_EMAIL)),digest=sessionHash(user.nonce);
 assert.match(digest,/^[a-f0-9]{64}$/);
 assert.notEqual(digest,user.nonce);
 assert.equal(digest,crypto.createHash("sha256").update(user.nonce).digest("hex"));
});
test("a registered, unrevoked session is accepted",async()=>{
 const token=issue(process.env.ADMIN_EMAIL),user=verify(token),db=fakeNeon([{session_hash:sessionHash(user.nonce)}]),res=response();
 const actor=await createRequireAdmin({neonImpl:db.neonImpl})(request(token),res);
 assert.equal(actor.email,process.env.ADMIN_EMAIL);
 assert.equal(res.code,null);
 assert.equal(db.getArgs()[0],sessionHash(user.nonce));
});
test("a missing or revoked session is rejected",async()=>{
 const token=issue(process.env.ADMIN_EMAIL),res=response();
 const actor=await createRequireAdmin({neonImpl:fakeNeon([]).neonImpl})(request(token),res);
 assert.equal(actor,null);
 assert.equal(res.code,401);
});
test("database failure fails closed with 503",async()=>{
 const token=issue(process.env.ADMIN_EMAIL),res=response();
 const actor=await createRequireAdmin({neonImpl:fakeNeon(new Error("database unavailable")).neonImpl,logger:{error(){}}})(request(token),res);
 assert.equal(actor,null);
 assert.equal(res.code,503);
});
test("logout revokes the matching hashed session",async()=>{
 const db=fakeNeon([]),nonce="b".repeat(32);
 await createRevokeSession({neonImpl:db.neonImpl})(nonce);
 assert.equal(db.getArgs()[0],sessionHash(nonce));
});
test("restores environment variables after the suite",()=>{for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}});
