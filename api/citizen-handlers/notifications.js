const {neon,requireCitizen,originAllowed}=require("../_lib/citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","private,no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(!["GET","POST"].includes(req.method)){res.setHeader("Allow","GET, POST");return res.status(405).json({error:"Method not allowed"})}
 if(req.method==="POST"&&!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 try{
  const sql=neon(process.env.DATABASE_URL),citizen=await requireCitizen(req,res,sql);if(!citizen)return;
  if(req.method==="POST"){
   const id=String(req.body?.notificationId||"");
   if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:"Invalid notification"});
   const rows=await sql`UPDATE public.citizen_notifications SET read_at=COALESCE(read_at,now())
    WHERE id=${id} AND citizen_id=${citizen.id} RETURNING id`;
   if(!rows.length)return res.status(404).json({error:"Notification not found"});
   return res.status(200).json({read:true});
  }
  const rows=await sql`SELECT id,event_type,message,read_at,created_at FROM public.citizen_notifications
   WHERE citizen_id=${citizen.id} ORDER BY created_at DESC LIMIT 50`;
  return res.status(200).json({notifications:rows});
 }catch(error){console.error("Citizen notifications failed:",error?.code||"database error");return res.status(503).json({error:"Notifications are temporarily unavailable."})}
};
