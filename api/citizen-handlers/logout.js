const {neon,readCookie,hashSecret,clearCookie,originAllowed}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const token=readCookie(req);clearCookie(res);
 if(!token||!/^[A-Za-z0-9_-]{43}$/.test(token))return res.status(200).json({authenticated:false});
 try{const sql=neon(process.env.DATABASE_URL);await sql`UPDATE public.citizen_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE session_hash=${hashSecret(token)}`;
 return res.status(200).json({authenticated:false});}
 catch(error){console.error("Citizen logout revocation failed:",error?.code||"database error");return res.status(503).json({error:"Signed out on this device, but server revocation could not be confirmed. Retry when service is available."})}
};
