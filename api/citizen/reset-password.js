"use strict";
const crypto=require("crypto");
const {neon,normalizeEmail,validEmail,hashSecret,passwordHash,clearCookie,originAllowed,PASSWORD_MIN,PASSWORD_MAX}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"});}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const body=req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};
 const token=typeof body.token==="string"?body.token:"",email=normalizeEmail(body.email);
 const code=typeof body.recoveryCode==="string"?body.recoveryCode.trim().toUpperCase():"",password=body.newPassword;
 if(typeof password!=="string"||password.length<PASSWORD_MIN||password.length>PASSWORD_MAX)
  return res.status(400).json({error:"Enter a new password of at least 12 characters."});
 if(token&&!/^[A-Za-z0-9_-]{43}$/.test(token))return res.status(400).json({error:"Reset link is invalid or expired."});
 if(!token&&(!validEmail(email)||code.length<20||code.length>80))
  return res.status(400).json({error:"Enter your account email and an unused recovery code."});
 try{
  if(typeof process.env.CITIZEN_AUTH_SECRET!=="string"||Buffer.byteLength(process.env.CITIZEN_AUTH_SECRET)<32)throw new Error("Citizen auth secret is not configured");
  const ip=String(req.headers["x-vercel-forwarded-for"]||req.headers["x-forwarded-for"]||"").split(",")[0].trim().slice(0,80);
  const identity=token?hashSecret(token):email+"|"+hashSecret(code);
  const fingerprint=crypto.createHmac("sha256",process.env.CITIZEN_AUTH_SECRET).update(identity+"|"+ip).digest("hex");
  const sql=neon(process.env.DATABASE_URL);
  const limits=await sql`WITH cleanup AS (DELETE FROM public.citizen_auth_attempts WHERE attempted_at<now()-interval '24 hours' RETURNING id),
   inserted AS (INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fingerprint}) RETURNING id)
   SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts WHERE fingerprint=${fingerprint} AND attempted_at>now()-interval '15 minutes') AS attempts FROM inserted`;
  if((limits[0]?.attempts||0)>8)return res.status(429).json({error:"Too many password reset attempts. Try again later."});
  const encoded=passwordHash(password);
  let rows;
  if(token){
   const digest=hashSecret(token);
   rows=await sql`WITH consumed AS (
    UPDATE public.citizen_email_tokens SET consumed_at=now()
    WHERE token_hash=${digest} AND purpose='reset_password' AND consumed_at IS NULL AND expires_at>now()
    RETURNING citizen_id
   ), changed AS (
    UPDATE public.citizen_accounts SET password_hash=${encoded},updated_at=now()
    WHERE id=(SELECT citizen_id FROM consumed) AND status='active' RETURNING id
   ), revoked AS (
    UPDATE public.citizen_sessions SET revoked_at=now()
    WHERE citizen_id=(SELECT id FROM changed) AND revoked_at IS NULL RETURNING session_hash
   ), codes AS (
    UPDATE public.citizen_recovery_codes SET used_at=COALESCE(used_at,now())
    WHERE citizen_id=(SELECT id FROM changed) RETURNING code_hash
   ) SELECT id FROM changed`;
  }else{
   const codeHash=hashSecret(code);
   rows=await sql`WITH account AS (
    SELECT id FROM public.citizen_accounts WHERE email_normalized=${email} AND status='active' LIMIT 1
   ), consumed AS (
    UPDATE public.citizen_recovery_codes SET used_at=now()
    WHERE citizen_id=(SELECT id FROM account) AND used_at IS NULL
      AND EXISTS (SELECT 1 FROM public.citizen_recovery_codes valid
        WHERE valid.code_hash=${codeHash} AND valid.used_at IS NULL
          AND valid.citizen_id=(SELECT id FROM account))
    RETURNING citizen_id
   ), changed AS (
    UPDATE public.citizen_accounts SET password_hash=${encoded},updated_at=now()
    WHERE id=(SELECT DISTINCT citizen_id FROM consumed) RETURNING id
   ), revoked AS (
    UPDATE public.citizen_sessions SET revoked_at=now()
    WHERE citizen_id=(SELECT id FROM changed) AND revoked_at IS NULL RETURNING session_hash
   ), tokens AS (
    UPDATE public.citizen_email_tokens SET consumed_at=now()
    WHERE citizen_id=(SELECT id FROM changed) AND purpose='reset_password'
      AND consumed_at IS NULL RETURNING id
   ) SELECT id FROM changed`;
  }
  clearCookie(res);
  if(!rows.length)return res.status(400).json({error:token?"Reset link is invalid, expired, or already used.":"The recovery code is invalid or has already been used."});
  return res.status(200).json({reset:true,message:"Password updated. Sign in with your new password."});
 }catch(error){console.error("Citizen password reset failed:",error?.code||"database error");return res.status(503).json({error:"Password reset is temporarily unavailable."});}
};
