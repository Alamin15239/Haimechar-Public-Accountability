"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");

const source=fs.readFileSync(path.join(__dirname,"../api/citizen/[...route].js"),"utf8");
const routeNames=["delete-report","forgot-password","login","logout","notifications","register","reports","reset-password","session"];
function response(){
 return {statusCode:200,headers:{},body:null,
  setHeader(name,value){this.headers[name]=value;},
  status(code){this.statusCode=code;return this;},
  json(body){this.body=body;return this;}
 };
}
function loadRouter(calls){
 const modules={};
 for(const name of routeNames)modules["../_lib/citizen-handlers/"+name]=async(req,res)=>{calls.push(name);return res.status(202).json({handled:name});};
 const module={exports:{}};
 vm.runInNewContext(source,{
  require(name){if(Object.prototype.hasOwnProperty.call(modules,name))return modules[name];throw new Error("Unexpected require: "+name);},
  module,exports:module.exports,process:{env:{}},Buffer,console,URL,Date,Math,JSON,String,Array,Object,Promise,Error,TypeError,RegExp
 },{filename:"api/citizen/[...route].js"});
 return module.exports;
}

test("citizen catch-all router dispatches every allowlisted public route",async()=>{
 const calls=[],handler=loadRouter(calls);
 for(const name of routeNames){
  const res=response();
  await handler({method:"GET",query:{route:[name]}},res);
  assert.equal(res.statusCode,202);
  assert.deepEqual(JSON.parse(JSON.stringify(res.body)),{handled:name});
 }
 assert.deepEqual(calls,routeNames);
});

test("citizen catch-all router rejects unknown and multi-segment routes without dispatch",async()=>{
 const calls=[],handler=loadRouter(calls);
 for(const route of [["unknown"],["login","extra"],[],null]){
  const res=response();
  await handler({method:"GET",query:{route}},res);
  assert.equal(res.statusCode,404);
  assert.deepEqual(JSON.parse(JSON.stringify(res.body)),{error:"Not found"});
  assert.equal(res.headers["Cache-Control"],"no-store");
 }
 assert.deepEqual(calls,[]);
});
