"use strict";
const {neon,normalizeEmail,validEmail,hashSecret,originAllowed}=require("../_lib/citizen-auth");
const {issueAndQueue,rateLimit}=require("../_lib/citizen-email");
const GENERIC={accepted:true,message:"If an active account exists for that address, a password reset link will be sent."};
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"});}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 if(req.body?.action==="verify"){
  const token=typeof req.body.token==="string"?req.body.token:"";
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))return res.status(400).json({error:"Verification link is invalid or expired."});
  try{
   const sql=neon(process.env.DATABASE_URL),digest=hashSecret(token);
   const rows=await sql`WITH consumed AS (
    UPDATE public.citizen_email_tokens SET consumed_at=now()
    WHERE token_hash=${digest} AND purpose='verify_email' AND consumed_at IS NULL AND expires_at>now()
    RETURNING citizen_id
   ), verified AS (
    UPDATE public.citizen_accounts SET email_verified_at=COALESCE(email_verified_at,now()),updated_at=now()
    WHERE id=(SELECT citizen_id FROM consumed) AND status='active' RETURNING id
   ) SELECT id FROM verified`;
   if(!rows.length)return res.status(400).json({error:"Verification link is invalid, expired, or already used."});
   return res.status(200).json({verified:true,message:"Your email address is verified."});
  }catch(error){console.error("Citizen email verification failed:",error?.code||"database error");return res.status(503).json({error:"Email verification is temporarily unavailable."});}
 }
 const email=normalizeEmail(req.body?.email);
 if(!validEmail(email))return res.status(200).json(GENERIC);
 try{
  const sql=neon(process.env.DATABASE_URL);
  if(!await rateLimit(sql,email,req))return res.status(200).json(GENERIC);
  const rows=await sql`SELECT id,email,display_name FROM public.citizen_accounts WHERE email_normalized=${email} AND status='active' LIMIT 1`;
  if(rows.length){try{await issueAndQueue(sql,rows[0],"reset_password");}catch(error){console.error("Citizen reset email queue failed:",error?.code||"queue error");}}
  return res.status(200).json(GENERIC);
 }catch(error){console.error("Citizen password reset request failed:",error?.code||"database error");return res.status(200).json(GENERIC);}
};
