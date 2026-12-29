const {config,requireAdmin}=require("../_lib/auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");
 if(req.method!=="GET"){res.setHeader("Allow","GET");return res.status(405).json({error:"Method not allowed"})}
 if(!config())return res.status(200).json({authenticated:false,configured:false});
 const user=await requireAdmin(req,res);
 if(!user)return;
 return res.status(200).json({authenticated:true,configured:true});
};
