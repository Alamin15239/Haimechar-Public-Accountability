"use strict";
const { neon, normalizeEmail, validEmail, originAllowed } = require("../_lib/citizen-auth");
const { issueAndQueue, rateLimit } = require("../_lib/citizen-email");
const GENERIC = {accepted:true,message:"If an active account exists for that address, a password reset link will be sent."};
module.exports=async function(req,res) {
  res.setHeader("Cache-Control","no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Referrer-Policy","no-referrer");
  if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"});}
  if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
  const email=normalizeEmail(req.body?.email);
  if(!validEmail(email))return res.status(200).json(GENERIC);
  try {
    const sql=neon(process.env.DATABASE_URL);
    if(!await rateLimit(sql,email,req))return res.status(200).json(GENERIC);
    const rows=await sql`SELECT id,email,display_name FROM public.citizen_accounts
      WHERE email_normalized=${email} AND status='active' LIMIT 1`;
    if(rows.length) {
      try { await issueAndQueue(sql,rows[0],"reset_password"); }
      catch(error) { console.error("Citizen reset email queue failed:",error?.code||"queue error"); }
    }
    return res.status(200).json(GENERIC);
  } catch(error) {
    console.error("Citizen password reset request failed:",error?.code||"database error");
    return res.status(200).json(GENERIC);
  }
};
