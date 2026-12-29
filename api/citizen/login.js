const crypto=require("crypto");
const {neon,normalizeEmail,validEmail,passwordMatches,hashSecret,setCookie,createSession,originAllowed,PASSWORD_MIN,PASSWORD_MAX}=require("../_lib/citizen-auth");
function fingerprint(email,req,env){
 if(typeof env.CITIZEN_AUTH_SECRET!=="string"||Buffer.byteLength(env.CITIZEN_AUTH_SECRET)<32)throw new Error("Citizen auth secret is not configured");
 const ip=String(req.headers["x-vercel-forwarded-for"]||req.headers["x-forwarded-for"]||"").split(",")[0].trim().slice(0,80);
 return crypto.createHmac("sha256",env.CITIZEN_AUTH_SECRET).update(email+"|"+ip).digest("hex");
}
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const body=req.body&&typeof req.body==="object"&&!Array.isArray(req.body)?req.body:{};
 const email=normalizeEmail(body.email),password=body.password;
 if(!validEmail(email)||typeof password!=="string"||password.length<PASSWORD_MIN||password.length>PASSWORD_MAX)
  return res.status(401).json({error:"Invalid email or password."});
 try{
  const sql=neon(process.env.DATABASE_URL),fp=fingerprint(email,req,process.env);
  const limits=await sql`WITH cleanup AS (DELETE FROM public.citizen_auth_attempts WHERE attempted_at<now()-interval '24 hours' RETURNING id),
   inserted AS (INSERT INTO public.citizen_auth_attempts(fingerprint) VALUES(${fp}) RETURNING id)
   SELECT (SELECT count(*)::int FROM public.citizen_auth_attempts WHERE fingerprint=${fp} AND attempted_at>now()-interval '15 minutes') AS attempts FROM inserted`;
  if((limits[0]?.attempts||0)>8)return res.status(429).json({error:"Too many sign-in attempts. Try again later."});
  const rows=await sql`SELECT id,email,display_name,password_hash,email_verified_at FROM public.citizen_accounts
   WHERE email_normalized=${email} AND status='active' LIMIT 1`;
  if(!rows.length||!passwordMatches(password,rows[0].password_hash))return res.status(401).json({error:"Invalid email or password."});
  await sql`DELETE FROM public.citizen_auth_attempts WHERE fingerprint=${fp}`;
  const token=await createSession(sql,rows[0].id);setCookie(res,token);
  return res.status(200).json({authenticated:true,citizen:{id:rows[0].id,email:rows[0].email,name:rows[0].display_name}});
 }catch(error){
  console.error("Citizen sign-in failed:",error?.code||"database error");
  return res.status(503).json({error:"Sign in is temporarily unavailable."});
 }
};
