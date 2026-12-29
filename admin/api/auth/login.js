const crypto=require("crypto");
const {neon}=require("@neondatabase/serverless");
const {config,issue,verify,sessionHash,setCookie,originAllowed,passwordMatches}=require("../_lib/auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!config())return res.status(503).json({error:"Administrator access is not configured yet. No private data is accessible."});
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const body=req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};
 const email=String(body.email||"").trim().toLowerCase(),password=String(body.password||"");
 const fingerprint=crypto.createHmac("sha256",process.env.ADMIN_SESSION_SECRET).update(process.env.ADMIN_EMAIL.toLowerCase()).digest("hex");
 try{
  const sql=neon(process.env.ADMIN_DATABASE_URL);
  const rows=await sql`
   WITH cleanup AS (DELETE FROM public.admin_login_attempts WHERE attempted_at < now()-interval '24 hours' RETURNING id),
   inserted AS (INSERT INTO public.admin_login_attempts(email_fingerprint) VALUES(${fingerprint}) RETURNING id),
   counts AS (SELECT count(*)::int AS attempts FROM public.admin_login_attempts WHERE email_fingerprint=${fingerprint} AND attempted_at > now()-interval '15 minutes')
   SELECT counts.attempts FROM counts CROSS JOIN (SELECT count(*) FROM cleanup) AS cleaned
  `;
  if((rows[0]?.attempts||0)>=8)return res.status(429).json({error:"Too many sign-in attempts. Try again in 15 minutes."});
  if(email!==process.env.ADMIN_EMAIL.toLowerCase()||password.length<12||password.length>256||!passwordMatches(password))return res.status(401).json({error:"Invalid credentials"});
  const token=issue(email),user=verify(token);
  if(!user)throw new Error("New administrator session could not be verified");
  await sql`DELETE FROM public.admin_login_attempts WHERE email_fingerprint=${fingerprint}`;
  await sql`WITH cleanup AS (
    DELETE FROM public.admin_sessions
    WHERE expires_at < now()-interval '30 days'
       OR (revoked_at IS NOT NULL AND revoked_at < now()-interval '30 days')
   )
   INSERT INTO public.admin_sessions(session_hash,expires_at)
   VALUES(${sessionHash(user.nonce)},to_timestamp(${user.exp}/1000.0))`;
  setCookie(res,token);
  return res.status(200).json({authenticated:true});
 }catch(e){console.error("Admin sign-in failed",e?.code||"database error");return res.status(503).json({error:"Sign in is temporarily unavailable"})}
};
