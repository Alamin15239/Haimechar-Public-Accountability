"use strict";
const crypto=require("crypto");
const {neon,hashSecret,passwordHash,clearCookie,originAllowed,PASSWORD_MIN,PASSWORD_MAX}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"});}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const token=typeof req.body?.token==="string"?req.body.token:"",password=req.body?.newPassword;
 if(!/^[A-Za-z0-9_-]{43}$/.test(token)||typeof password!=="string"||password.length<PASSWORD_MIN||password.length>PASSWORD_MAX)
  return res.status(400).json({error:"Enter a valid reset link and a password of at least 12 characters."});
 try{
  if(typeof process.env.CITIZEN_AUTH_SECRET!=="string"||Buffer.byteLength(process.env.CITIZEN_AUTH_SECRET)<32)throw new Error("Citizen auth secret is not configured");
  const ip=String(req.headers["x-vercel-forwarded-for"]||req.headers["x-forwarded-for"]||"").split(",")[0].trim().slice(0,80);
  const fingerprint=crypto.createHmac("sha256",process.env.CITIZEN_AUTH_SECRET).update(hashSecret(token)+"|"+ip).digest("hex");
  const sql=neon(process.env.DATABASE_URL);
  const limits=await sql`WITH cleanup AS (DELETE FROM public.citizen_auth_attempts WHERE attempted_at<now()-interval '24 hours' RETURNING id),
   inserted AS (INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fingerprint}) RETURNING id)
   SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts WHERE fingerprint=${fingerprint} AND attempted_at>now()-interval '15 minutes') AS attempts FROM inserted`;
  if((limits[0]?.attempts||0)>8)return res.status(429).json({error:"Too many password reset attempts. Try again later."});
  const digest=hashSecret(token),encoded=passwordHash(password);
  const rows=await sql`WITH consumed AS (
    UPDATE public.citizen_email_tokens SET consumed_at=now()
    WHERE token_hash=${digest} AND purpose='reset_password'
      AND consumed_at IS NULL AND expires_at>now()
    RETURNING citizen_id
   ), changed AS (
    UPDATE public.citizen_accounts SET password_hash=${encoded},updated_at=now()
    WHERE id=(SELECT citizen_id FROM consumed) AND status='active'
    RETURNING id
   ), revoked AS (
    UPDATE public.citizen_sessions SET revoked_at=now()
    WHERE citizen_id=(SELECT id FROM changed) AND revoked_at IS NULL RETURNING session_hash
   ), codes AS (
    UPDATE public.citizen_recovery_codes SET used_at=COALESCE(used_at,now())
    WHERE citizen_id=(SELECT id FROM changed) RETURNING code_hash
   )
   SELECT id FROM changed`;
  clearCookie(res);
  if(!rows.length)return res.status(400).json({error:"Reset link is invalid, expired, or already used."});
  return res.status(200).json({reset:true,message:"Password updated. Sign in with your new password."});
 }catch(error){console.error("Citizen recovery-code password reset failed:",error?.code||"database error");return res.status(503).json({error:"Password reset is temporarily unavailable."});}
};
