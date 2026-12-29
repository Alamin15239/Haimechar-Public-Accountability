"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const crypto=require("node:crypto");
const auth=require("../api/_lib/citizen-auth");
test("citizen passwords are salted scrypt hashes and verify safely",()=>{
 const encoded=auth.passwordHash("correct horse battery staple");
 assert.match(encoded,/^[0-9a-f]{32}:[0-9a-f]{128}$/);
 assert.equal(auth.passwordMatches("correct horse battery staple",encoded),true);
 assert.equal(auth.passwordMatches("incorrect horse battery staple",encoded),false);
 assert.equal(auth.passwordMatches("short",encoded),false);
});
test("password policy rejects short and oversized values",()=>{
 assert.throws(()=>auth.passwordHash("short"),/12 and 256/);
 assert.throws(()=>auth.passwordHash("x".repeat(257)),/12 and 256/);
});
test("recovery codes are high-entropy, unique and stored as SHA-256 digests",()=>{
 const codes=auth.createRecoveryCodes(8);
 assert.equal(codes.length,8);
 assert.equal(new Set(codes).size,8);
 for(const code of codes){
  assert.match(code,/^[A-Z0-9_-]{24}$/);
  assert.match(auth.hashSecret(code),/^[a-f0-9]{64}$/);
 }
});
test("session bearer secrets are stored only as SHA-256 hashes",()=>{
 const token=crypto.randomBytes(32).toString("base64url");
 const digest=auth.hashSecret(token);
 assert.match(digest,/^[a-f0-9]{64}$/);
 assert.equal(digest,crypto.createHash("sha256").update(token).digest("hex"));
 assert.notEqual(digest,token);
});
test("email normalization and validation are deterministic",()=>{
 assert.equal(auth.normalizeEmail("  Person@Example.COM "), "person@example.com");
 assert.equal(auth.validEmail("person@example.com"),true);
 assert.equal(auth.validEmail("bad-address"),false);
});
test("cookie parser safely rejects malformed encoding",()=>{
 const req={headers:{cookie:"__Host-haimechar_citizen=%E0%A4%A"}};
 assert.equal(auth.readCookie(req),null);
});
test("origin validation rejects cross-origin state changes",()=>{
 const env={CITIZEN_APP_ORIGIN:"https://portal.example.test"};
 assert.equal(auth.originAllowed({headers:{origin:"https://portal.example.test"}},env),true);
 assert.equal(auth.originAllowed({headers:{origin:"https://attacker.example"}},env),false);
});
