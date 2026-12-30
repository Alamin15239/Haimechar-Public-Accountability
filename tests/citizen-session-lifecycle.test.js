"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const root=path.join(__dirname,"..");
function load(file,modules,env={}){
 const source=fs.readFileSync(path.join(root,file),"utf8"),module={exports:{}};
 const context={require(name){if(Object.prototype.hasOwnProperty.call(modules,name))return modules[name];throw Error("Unexpected require: "+name);},
  module,exports:module.exports,process:{env:{...env}},Buffer,console,crypto:require("node:crypto"),URL,Date,Math,JSON,String,Array,Object,Promise,Error,TypeError,RegExp};
 vm.runInNewContext(source,context,{filename:file});return module.exports;
}
function res(){return {statusCode:200,headers:{},body:null,setHeader(k,v){this.headers[k]=v;},status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;}};}
const req=(method,body={},headers={})=>({method,body,headers:{origin:"https://haimechar.example",...headers}});
const secret="s".repeat(40);
test("registration creates an account, queues verification, and sets a session cookie",async()=>{
 let calls=0;
 const sql=async()=>{calls++;return calls===1?[{attempts:1}]:[{id:"citizen-1",email:"person@example.test",display_name:"Person"}];};
 const auth={neon:()=>sql,normalizeEmail:x=>x.trim().toLowerCase(),validEmail:()=>true,passwordHash:()=>"salt:hash",
  createRecoveryCodes:()=>Array.from({length:8},(_,i)=>"RECOVERY-CODE-"+i),hashSecret:x=>"h:"+x,
  setCookie:(r,t)=>r.setHeader("Set-Cookie","session="+t+"; HttpOnly; Secure"),originAllowed:()=>true,PASSWORD_MIN:12,PASSWORD_MAX:256};
 const handler=load("api/_lib/citizen-handlers/register.js",{"crypto":require("node:crypto"),"../_lib/citizen-auth":auth,"../_lib/citizen-email":{issueAndQueue:async()=>({queued:true})}},{DATABASE_URL:"postgres://isolated.invalid/db",CITIZEN_AUTH_SECRET:secret});
 const response=res();await handler(req("POST",{email:" Person@Example.Test ",name:"Person",password:"long-secure-password"}),response);
 assert.equal(response.statusCode,201);assert.equal(response.body.created,true);assert.equal(response.body.verificationQueued,true);
 assert.equal(response.body.recoveryCodes.length,8);assert.match(response.headers["Set-Cookie"],/HttpOnly/);assert.equal(calls,2);
});
test("login authenticates and issues a session cookie",async()=>{
 let calls=0;
 const sql=async()=>{calls++;if(calls===1)return [{attempts:1}];if(calls===2)return [{id:"citizen-1",email:"person@example.test",display_name:"Person",password_hash:"stored"}];return [];};
 const auth={neon:()=>sql,normalizeEmail:x=>x.trim().toLowerCase(),validEmail:()=>true,passwordMatches:()=>true,
  hashSecret:x=>"h:"+x,setCookie:(r,t)=>r.setHeader("Set-Cookie","session="+t+"; HttpOnly"),createSession:async()=>"S".repeat(43),
  originAllowed:()=>true,PASSWORD_MIN:12,PASSWORD_MAX:256};
 const handler=load("api/_lib/citizen-handlers/login.js",{"crypto":require("node:crypto"),"../_lib/citizen-auth":auth},{DATABASE_URL:"postgres://isolated.invalid/db",CITIZEN_AUTH_SECRET:secret});
 const response=res();await handler(req("POST",{email:"person@example.test",password:"long-secure-password"}),response);
 assert.equal(response.statusCode,200);assert.equal(response.body.authenticated,true);assert.match(response.headers["Set-Cookie"],/HttpOnly/);assert.equal(calls,3);
});
test("logout revokes the presented session and clears the cookie",async()=>{
 let called=false;const sessionToken="S".repeat(43);
 const sql=async(strings,...values)=>{called=true;assert.match(strings.join("?"),/UPDATE public.citizen_sessions SET revoked_at/);assert.equal(values[0],"hash:"+sessionToken);return [];};
 const auth={neon:()=>sql,readCookie:()=>sessionToken,hashSecret:()=>"hash:"+sessionToken,
  clearCookie:r=>r.setHeader("Set-Cookie","session=; Max-Age=0"),originAllowed:()=>true};
 const handler=load("api/_lib/citizen-handlers/logout.js",{"../_lib/citizen-auth":auth},{DATABASE_URL:"postgres://isolated.invalid/db"});
 const response=res();await handler(req("POST"),response);
 assert.equal(response.statusCode,200);assert.equal(response.body.authenticated,false);assert.match(response.headers["Set-Cookie"],/Max-Age=0/);assert.equal(called,true);
});
test("session GET returns only the authenticated citizen session",async()=>{
 const citizen={id:"citizen-1",email:"person@example.test",name:"Person"};
 const handler=load("api/_lib/citizen-handlers/session.js",{
  "../_lib/citizen-auth":{neon:()=>async()=>[],requireCitizen:async()=>citizen,originAllowed:()=>true},
  "../_lib/citizen-email":{issueAndQueue:async()=>({queued:true})}
 },{DATABASE_URL:"postgres://isolated.invalid/db"});
 const response=res();await handler(req("GET"),response);
 assert.equal(response.statusCode,200);assert.equal(response.body.authenticated,true);assert.deepEqual(JSON.parse(JSON.stringify(response.body.citizen)),citizen);
});
