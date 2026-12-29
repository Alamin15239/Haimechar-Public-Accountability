const crypto=require("crypto");
const {neon,normalizeEmail,validEmail,passwordHash,createRecoveryCodes,hashSecret,setCookie,createSession,originAllowed,PASSWORD_MIN,PASSWORD_MAX}=require("../_lib/citizen-auth");
function fingerprint(email,req,env){
 if(typeof env.CITIZEN_AUTH_SECRET!=="string"||Buffer.byteLength(env.CITIZEN_AUTH_SECRET)<32)throw new Error("Citizen auth secret is not configured");
 const ip=String(req.headers["x-vercel-forwarded-for"]||req.headers["x-forwarded-for"]||"").split(",")[0].trim().slice(0,80);
 return crypto.createHmac("sha256",env.CITIZEN_AUTH_SECRET).update(email+"|"+ip).digest("hex");
}
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const body=req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};
 const email=normalizeEmail(body.email),name=typeof body.name==="string"?body.name.trim():"",password=body.password;
 if(!validEmail(email)||name.length>120||typeof password!=="string"||password.length<PASSWORD_MIN||password.length>PASSWORD_MAX)
  return res.status(400).json({error:"Enter a valid email, optional name, and a password of at least 12 characters."});
 try{
  const sql=neon(process.env.DATABASE_URL),fp=fingerprint(email,req,process.env);
  const limits=await sql`WITH cleanup AS (DELETE FROM public.citizen_auth_attempts WHERE attempted_at<now()-interval '24 hours' RETURNING id),
   inserted AS (INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fp}) RETURNING id)
   SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts WHERE fingerprint=${fp} AND attempted_at>now()-interval '15 minutes')+1 AS attempts FROM inserted`;
  if((limits[0]?.attempts||0)>8)return res.status(429).json({error:"Too many account attempts. Try again later."});
  const recoveryCodes=createRecoveryCodes(8);
  const rows=await sql`INSERT INTO public.citizen_accounts(email,display_name,password_hash)
   VALUES(${email},${name||null},${passwordHash(password)}) RETURNING id,email,display_name`;
  const citizen=rows[0];
  const recoveryHashes=recoveryCodes.map(hashSecret);
  await sql`INSERT INTO public.citizen_recovery_codes(code_hash,citizen_id)
   SELECT code_hash,${citizen.id} FROM unnest(${recoveryHashes}::text[]) AS code_hash`;
  const token=await createSession(sql,citizen.id);setCookie(res,token);
  return res.status(201).json({created:true,citizen:{id:citizen.id,email:citizen.email,name:citizen.display_name},recoveryCodes,emailVerified:false,
   notice:"Save these recovery codes now. They are shown only once. Email is not verified, so email notifications are not active yet."});
 }catch(error){
  if(error?.code==="23505")return res.status(409).json({error:"An account with this email already exists."});
  console.error("Citizen registration failed:",error?.code||"database error");
  return res.status(503).json({error:"Account registration is temporarily unavailable."});
 }
};
