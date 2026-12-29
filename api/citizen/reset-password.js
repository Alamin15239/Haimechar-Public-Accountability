const crypto=require("crypto");
const {neon,normalizeEmail,validEmail,passwordHash,hashSecret,clearCookie,originAllowed,PASSWORD_MIN,PASSWORD_MAX}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const email=normalizeEmail(req.body?.email),code=typeof req.body?.recoveryCode==="string"?req.body.recoveryCode.trim().toUpperCase():"",password=req.body?.newPassword;
 if(!validEmail(email)||code.length<20||code.length>80||typeof password!=="string"||password.length<PASSWORD_MIN||password.length>PASSWORD_MAX)
  return res.status(400).json({error:"Enter your account email, a valid unused recovery code, and a new password of at least 12 characters."});
 try{
  if(typeof process.env.CITIZEN_AUTH_SECRET!=="string"||Buffer.byteLength(process.env.CITIZEN_AUTH_SECRET)<32)throw new Error("Citizen auth secret is not configured");
  const ip=String(req.headers["x-vercel-forwarded-for"]||req.headers["x-forwarded-for"]||"").split(",")[0].trim().slice(0,80);
  const fp=crypto.createHmac("sha256",process.env.CITIZEN_AUTH_SECRET).update(email+"|"+ip).digest("hex");
  const sql=neon(process.env.DATABASE_URL);
  const limits=await sql`WITH cleanup AS (DELETE FROM public.citizen_auth_attempts WHERE attempted_at<now()-interval '24 hours' RETURNING id),
   inserted AS (INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fp}) RETURNING id)
   SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts WHERE fingerprint=${fp} AND attempted_at>now()-interval '15 minutes')+1 AS attempts FROM inserted`;
  if((limits[0]?.attempts||0)>8)return res.status(429).json({error:"Too many password reset attempts. Try again later."});
  const encoded=passwordHash(password),codeHash=hashSecret(code);
  const rows=await sql`WITH account AS (
    SELECT id FROM public.citizen_accounts WHERE email_normalized=${email} AND status='active' LIMIT 1
   ), consumed AS (
    UPDATE public.citizen_recovery_codes SET used_at=now()
    WHERE code_hash=${codeHash} AND used_at IS NULL
      AND citizen_id=(SELECT id FROM account)
    RETURNING citizen_id
   ), changed AS (
    UPDATE public.citizen_accounts SET password_hash=${encoded},updated_at=now()
    WHERE id=(SELECT citizen_id FROM consumed) RETURNING id
   ), revoked AS (
    UPDATE public.citizen_sessions SET revoked_at=now()
    WHERE citizen_id=(SELECT id FROM changed) AND revoked_at IS NULL RETURNING session_hash
   )
   SELECT id FROM changed`;
  clearCookie(res);
  if(!rows.length)return res.status(400).json({error:"The recovery code is invalid or has already been used."});
  return res.status(200).json({reset:true,message:"Password updated. Sign in again with your new password."});
 }catch(error){console.error("Citizen password reset failed:",error?.code||"database error");return res.status(503).json({error:"Password reset is temporarily unavailable."})}
};
