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

test("real citizen router and handlers load without the admin deployment",()=>{
 // Production regression 2026-12-30: delete-report required a module under
 // admin/, which .vercelignore strips from the public deployment, so every
 // /api/citizen/* request crashed at module load. Loading the real router
 // here fails if any handler again reaches outside the public bundle.
 const handler=require("../api/citizen/[...route].js");
 assert.equal(typeof handler,"function");
});

test("public api code never requires modules from the admin deployment",()=>{
 const apiRoot=path.join(__dirname,"../api");
 const offenders=[];
 const walk=dir=>{
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
   const full=path.join(dir,entry.name);
   if(entry.isDirectory())walk(full);
   else if(entry.name.endsWith(".js")&&!entry.name.endsWith(".test.js")){
    const text=fs.readFileSync(full,"utf8");
    if(/require\(\s*["'][^"']*admin\//.test(text))offenders.push(path.relative(apiRoot,full));
   }
  }
 };
 walk(apiRoot);
 assert.deepEqual(offenders,[]);
});

test("evidence-object-deletion copies stay identical across deployments",()=>{
 const stripHeader=text=>text.replace(/^"use strict";\n(?:\n|\/\/[^\n]*\n)+/,'"use strict";\n\n');
 const publicCopy=fs.readFileSync(path.join(__dirname,"../api/_lib/evidence-object-deletion.js"),"utf8");
 const adminCopy=fs.readFileSync(path.join(__dirname,"../admin/api/_lib/evidence-object-deletion.js"),"utf8");
 assert.equal(stripHeader(publicCopy),stripHeader(adminCopy));
});
