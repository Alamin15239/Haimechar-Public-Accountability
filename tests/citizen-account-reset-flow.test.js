"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const source=fs.readFileSync(path.join(__dirname,"../account.js"),"utf8");
const match=source.match(/async function checkSession\(\)\s*\{[\s\S]*?\n\}/);
assert.ok(match,"checkSession function must exist");
const checkSession=match[0];

test("password-reset link remains visible when browser has an authenticated session",async()=>{
 let shownAuth=false,apiCalled=false,shownDashboard=false;
 const context={
  window:{emailResetToken:"synthetic-reset-token"},
  showAuth(){shownAuth=true;},
  showDashboard(){shownDashboard=true;},
  api:async()=>{apiCalled=true;return {authenticated:true,citizen:{email:"citizen@example.test"}};}
 };
 await vm.runInNewContext("("+checkSession+")()",context);
 assert.equal(shownAuth,true);
 assert.equal(apiCalled,false);
 assert.equal(shownDashboard,false);
});

test("normal authenticated sessions still open the citizen dashboard",async()=>{
 let shownDashboard=false,shownAuth=false;
 const context={
  window:{emailResetToken:null},
  showAuth(){shownAuth=true;},
  showDashboard(citizen){shownDashboard=citizen.email==="citizen@example.test";},
  api:async()=>({authenticated:true,citizen:{email:"citizen@example.test"}})
 };
 await vm.runInNewContext("("+checkSession+")()",context);
 assert.equal(shownDashboard,true);
 assert.equal(shownAuth,false);
});
