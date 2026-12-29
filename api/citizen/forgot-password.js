const {normalizeEmail,validEmail,originAllowed}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const email=normalizeEmail(req.body?.email);
 if(!validEmail(email))return res.status(200).json({accepted:true,message:"If the account exists, use one of its saved recovery codes on the password reset screen. Email delivery is not enabled yet."});
 return res.status(200).json({accepted:true,message:"If the account exists, use one of its saved recovery codes on the password reset screen. Email delivery is not enabled yet."});
};
