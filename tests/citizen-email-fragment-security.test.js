"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const source=fs.readFileSync(path.join(__dirname,"../account.js"),"utf8");
const match=source.match(/async function processEmailFragment\(\)\s*\{[\s\S]*?\n\}/);
assert.ok(match,"processEmailFragment function must exist");
const processEmailFragment=match[0];

function contextFor(hash){
 const calls=[];
 const context={
  window:{location:{hash,pathname:"/account.html",search:"?from=email"}},
  URLSearchParams,
  history:{replaceState(...args){calls.push({type:"clear",args});context.window.location.hash="";}},
  api:async(path,options)=>{calls.push({type:"api",path,options});return {verified:true,message:"Email verified."};},
  setStatus:(selector,message)=>calls.push({type:"status",selector,message}),
  showTab:tab=>calls.push({type:"tab",tab})
 };
 return {context,calls};
}

test("reset fragment is removed from browser history before showing the password form",async()=>{
 const token="R".repeat(43),{context,calls}=contextFor("#reset="+token);
 await vm.runInNewContext("("+processEmailFragment+")()",context);
 assert.equal(context.window.location.hash,"");
 assert.equal(context.window.emailResetToken,token);
 assert.deepEqual(calls.map(x=>x.type),["clear","tab"]);
 assert.equal(calls[1].tab,"email-token-reset");
});

test("verification token is posted in the request body only after the URL fragment is cleared",async()=>{
 const token="V".repeat(43),{context,calls}=contextFor("#verify="+token);
 await vm.runInNewContext("("+processEmailFragment+")()",context);
 assert.equal(context.window.location.hash,"");
 assert.deepEqual(calls.map(x=>x.type),["clear","api","status"]);
 assert.equal(calls[1].path,"/api/citizen/forgot-password");
 assert.deepEqual(JSON.parse(calls[1].options.body),{action:"verify",token});
 assert.equal(calls[1].path.includes(token),false);
});
