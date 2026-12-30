"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const root=path.join(__dirname,"..");
function loadHandler(file,modules,env={}){
 const source=fs.readFileSync(path.join(root,file),"utf8");
 const module={exports:{}};
 const context={
  require(name){if(Object.prototype.hasOwnProperty.call(modules,name))return modules[name];throw new Error("Unexpected require: "+name);},
  module,exports:module.exports,process:{env:{...env}},Buffer,console,
  crypto:require("node:crypto"),URL,Date,Math,JSON,String,Array,Object,Promise,Error,TypeError,RegExp
 };
 vm.runInNewContext(source,context,{filename:file});
 return module.exports;
}
function response(){
 return {statusCode:200,headers:{},body:null,
  setHeader(name,value){this.headers[name]=value;},
  status(code){this.statusCode=code;return this;},
  json(body){this.body=body;return this;}
 };
}
const auth=(overrides={})=>({
 neon:()=>async()=>[],
 normalizeEmail:value=>typeof value==="string"?value.trim().toLowerCase():"",
 validEmail:value=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
 hashSecret:()=>"a".repeat(64),passwordHash:()=>"salt:hash",
 clearCookie:res=>res.setHeader("Set-Cookie","__Host-haimechar_citizen=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0"),
 originAllowed:req=>req.headers.origin==="https://haimechar.example",
 PASSWORD_MIN:12,PASSWORD_MAX:256,...overrides
});
const request=(method,body={},origin="https://haimechar.example")=>({method,body,headers:{origin}});

test("forgot-password rejects non-POST requests with safe headers",async()=>{
 const handler=loadHandler("api/_lib/citizen-handlers/forgot-password.js",{
  "../_lib/citizen-auth":auth(),
  "../_lib/citizen-email":{issueAndQueue:async()=>({queued:true}),rateLimit:async()=>true}
 });
 const res=response();await handler(request("GET"),res);
 assert.equal(res.statusCode,405);assert.equal(res.headers.Allow,"POST");
 assert.equal(res.headers["Cache-Control"],"no-store");
 assert.equal(res.headers["Referrer-Policy"],"no-referrer");
});

test("forgot-password rejects an untrusted origin before database access",async()=>{
 let dbCalls=0;
 const handler=loadHandler("api/_lib/citizen-handlers/forgot-password.js",{
  "../_lib/citizen-auth":auth({neon:()=>{dbCalls++;return async()=>[];}}),
  "../_lib/citizen-email":{issueAndQueue:async()=>({queued:true}),rateLimit:async()=>true}
 });
 const res=response();await handler(request("POST",{email:"citizen@example.test"} , "https://attacker.example"),res);
 assert.equal(res.statusCode,403);assert.equal(dbCalls,0);
});

test("forgot-password returns the same generic response for malformed addresses",async()=>{
 const handler=loadHandler("api/_lib/citizen-handlers/forgot-password.js",{
  "../_lib/citizen-auth":auth(),
  "../_lib/citizen-email":{issueAndQueue:async()=>({queued:true}),rateLimit:async()=>true}
 });
 const res=response();await handler(request("POST",{email:"not-an-email"}),res);
 assert.equal(res.statusCode,200);assert.deepEqual(JSON.parse(JSON.stringify(res.body)),{
  accepted:true,message:"If an active account exists for that address, a password reset link will be sent."
 });
});

test("reset-password rejects weak passwords and malformed tokens before database access",async()=>{
 let dbCalls=0;
 const handler=loadHandler("api/_lib/citizen-handlers/reset-password.js",{
  "../_lib/citizen-auth":auth({neon:()=>{dbCalls++;return async()=>[];}}),
  "crypto":require("node:crypto")
 },{DATABASE_URL:"postgres://isolated.invalid/db",CITIZEN_AUTH_SECRET:"x".repeat(40)});
 const weak=response();await handler(request("POST",{token:"A".repeat(43),newPassword:"short"}),weak);
 assert.equal(weak.statusCode,400);
 const malformed=response();await handler(request("POST",{token:"bad",newPassword:"long-enough-password"}),malformed);
 assert.equal(malformed.statusCode,400);assert.equal(dbCalls,0);
});

test("reset-password consumes a well-formed token through the handler and clears the session cookie",async()=>{
 let queryCount=0;
 const sql=async()=>{queryCount++;return queryCount===1?[{attempts:1}]:[];};
 const handler=loadHandler("api/_lib/citizen-handlers/reset-password.js",{
  "../_lib/citizen-auth":auth({neon:()=>sql}),
  "crypto":require("node:crypto")
 },{DATABASE_URL:"postgres://isolated.invalid/db",CITIZEN_AUTH_SECRET:"x".repeat(40)});
 const res=response();await handler(request("POST",{token:"A".repeat(43),newPassword:"a-secure-password-123"}),res);
 assert.equal(res.statusCode,400);
 assert.equal(queryCount,2);
 assert.match(res.headers["Set-Cookie"],/Max-Age=0/);
 assert.equal(res.headers["Cache-Control"],"no-store");
});

test("session endpoint rejects state-changing requests from untrusted origins",async()=>{
 let dbCalls=0;
 const handler=loadHandler("api/_lib/citizen-handlers/session.js",{
  "../_lib/citizen-auth":auth({neon:()=>{dbCalls++;return async()=>[];},requireCitizen:async()=>({id:"citizen-1"})}),
  "../_lib/citizen-email":{issueAndQueue:async()=>({queued:true})}
 });
 const res=response();await handler(request("POST",{},"https://attacker.example"),res);
 assert.equal(res.statusCode,403);assert.equal(dbCalls,0);
});
