const {neon}=require("@neondatabase/serverless");const {requireAdmin,config}=require("./_lib/auth");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="GET"){res.setHeader("Allow","GET");return res.status(405).json({error:"Method not allowed"})}
 if(!config())return res.status(503).json({error:"Administrator access is not configured"});
 if(!await requireAdmin(req,res))return;
 const id=String(req.query?.id||"");if(!/^[0-9a-f-]{36}$/i.test(id))return res.status(400).json({error:"Invalid case reference"});
 try{
  const sql=neon(process.env.ADMIN_DATABASE_URL);
  const evidence=await sql`SELECT id,original_filename,content_type,size_bytes,uploaded_at,scanned_at,scan_status FROM public.evidence_files WHERE report_id=${id} ORDER BY uploaded_at DESC LIMIT 50`;
  const events=await sql`SELECT event_type,actor_id,from_status,to_status,note,created_at FROM public.report_events WHERE report_id=${id} ORDER BY created_at DESC LIMIT 50`;
  return res.status(200).json({evidence,events});
 }catch(e){console.error("Admin case detail failed",e?.message);return res.status(503).json({error:"Case details are temporarily unavailable"})}
};
