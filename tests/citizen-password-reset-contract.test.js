"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");

const source=fs.readFileSync(path.join(__dirname,"../api/_lib/citizen-handlers/reset-password.js"),"utf8");
const recoveryBranch=source.slice(source.indexOf("}else{"));

test("recovery-code password reset invalidates outstanding email reset links",()=>{
 assert.match(recoveryBranch,/tokens AS \(\s*UPDATE public\.citizen_email_tokens SET consumed_at=now\(\)/);
 assert.match(recoveryBranch,/WHERE citizen_id=\(SELECT id FROM changed\) AND purpose='reset_password'\s+AND consumed_at IS NULL/);
});

test("email-link password reset invalidates all recovery codes and revokes sessions",()=>{
 const emailBranch=source.slice(source.indexOf("if(token){"),source.indexOf("}else{"));
 assert.match(emailBranch,/UPDATE public\.citizen_sessions SET revoked_at=now\(\)/);
 assert.match(emailBranch,/UPDATE public\.citizen_recovery_codes SET used_at=COALESCE\(used_at,now\(\)\)/);
});
