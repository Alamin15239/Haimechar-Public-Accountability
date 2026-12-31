const {neon,requireCitizen}=require("../citizen-auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","private,no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(req.method!=="GET"){res.setHeader("Allow","GET");return res.status(405).json({error:"Method not allowed"})}
 try{
  const sql=neon(process.env.DATABASE_URL),citizen=await requireCitizen(req,res,sql);if(!citizen)return;
  const id=String(req.query?.id||"");
  if(id){
   if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:"Invalid report reference"});
   const reports=await sql`SELECT id,reference_code,category,title,description,location_text,division,district,upazila_area,incident_date,status,verification_status,public_summary,submitted_at,updated_at
    FROM public.reports WHERE id=${id} AND citizen_id=${citizen.id} LIMIT 1`;
   if(!reports.length)return res.status(404).json({error:"Report not found"});
   const events=await sql`SELECT event_type,from_status,to_status,created_at FROM public.report_events
    WHERE report_id=${id} ORDER BY created_at DESC LIMIT 50`;
   return res.status(200).json({report:reports[0],events});
  }
  const reports=await sql`SELECT id,reference_code,category,title,status,verification_status,submitted_at,updated_at
   FROM public.reports WHERE citizen_id=${citizen.id} ORDER BY submitted_at DESC LIMIT 100`;
  return res.status(200).json({reports});
 }catch(error){console.error("Citizen report lookup failed:",error?.code||"database error");return res.status(503).json({error:"Your reports are temporarily unavailable."})}
};
