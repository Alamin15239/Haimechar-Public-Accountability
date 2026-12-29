const {neon,requireCitizen}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="GET"){res.setHeader("Allow","GET");return res.status(405).json({error:"Method not allowed"})}
 try{const sql=neon(process.env.DATABASE_URL);const citizen=await requireCitizen(req,res,sql);if(!citizen)return;
 return res.status(200).json({authenticated:true,citizen});}
 catch(error){console.error("Citizen session check failed:",error?.code||"database error");return res.status(503).json({error:"Account service is temporarily unavailable."})}
};
