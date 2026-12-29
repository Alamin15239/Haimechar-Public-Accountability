const {clearCookie,cookie,verify,createRevokeSession,originAllowed}=require("../_lib/auth");
const revokeSession=createRevokeSession();
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const user=verify(cookie(req));
 if(!user){clearCookie(res);return res.status(200).json({authenticated:false})}
 try{
  await revokeSession(user.nonce);
  clearCookie(res);
  return res.status(200).json({authenticated:false});
 }catch(e){
  clearCookie(res);
  console.error("Admin session revocation failed:",e?.code||"database error");
  return res.status(503).json({error:"Local sign-out completed, but server-side revocation could not be confirmed. Retry when service is available."});
 }
};
