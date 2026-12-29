"use strict";
const {neon,requireCitizen,originAllowed}=require("../_lib/citizen-auth");
const {issueAndQueue}=require("../_lib/citizen-email");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(!["GET","POST"].includes(req.method)){res.setHeader("Allow","GET, POST");return res.status(405).json({error:"Method not allowed"});}
 if(req.method==="POST"&&!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 try{
  const sql=neon(process.env.DATABASE_URL),citizen=await requireCitizen(req,res,sql);if(!citizen)return;
  if(req.method==="POST"){
   const state=await sql`SELECT email_verified_at FROM public.citizen_accounts WHERE id=${citizen.id} LIMIT 1`;
   if(state[0]?.email_verified_at)return res.status(200).json({sent:false,verified:true,message:"Your email is already verified."});
   const result=await issueAndQueue(sql,citizen,"verify_email");
   if(!result.queued)return res.status(429).json({error:"Verification email limit reached. Try again later."});
   return res.status(202).json({sent:true,message:"A verification link has been queued. Check your inbox."});
  }
  return res.status(200).json({authenticated:true,citizen});
 }catch(error){console.error("Citizen session/verification request failed:",error?.code||"service error");return res.status(503).json({error:"Account service is temporarily unavailable."});}
};
