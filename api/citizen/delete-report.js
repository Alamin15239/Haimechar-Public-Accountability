const crypto=require("crypto");
const {neon,requireCitizen,originAllowed}=require("../_lib/citizen-auth");
const {deleteEvidenceObjects,validateGatewayUrl}=require("../../admin/api/_lib/evidence-object-deletion");
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Referrer-Policy","no-referrer");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const id=String(req.body?.reportId||"");
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))
  return res.status(400).json({error:"A valid report reference is required."});
 const gatewayUrl=process.env.R2_UPLOAD_GATEWAY_URL,gatewaySecret=process.env.R2_UPLOAD_GATEWAY_SECRET;
 if(!validateGatewayUrl(gatewayUrl)||typeof gatewaySecret!=="string"||gatewaySecret.length<32)
  return res.status(503).json({error:"Secure evidence deletion is not configured. No report data was removed."});
 let sql,claimed=[];
 try{
  sql=neon(process.env.DATABASE_URL);
  const citizen=await requireCitizen(req,res,sql);if(!citizen)return;
  const owned=await sql`SELECT id,reference_code FROM public.reports WHERE id=${id} AND citizen_id=${citizen.id} LIMIT 1`;
  if(!owned.length)return res.status(404).json({error:"Report not found"});
  const evidence=await sql`UPDATE public.evidence_files
   SET scan_claim_token=gen_random_uuid(),scan_claimed_at=now()
   WHERE report_id=${id} AND (scan_claimed_at IS NULL OR scan_claimed_at<now()-interval '5 minutes')
   RETURNING id,storage_key,scan_claim_token`;
  const total=await sql`SELECT count(*)::int AS count FROM public.evidence_files WHERE report_id=${id}`;
  if(evidence.length!==Number(total[0]?.count||0)){
   for(const item of evidence)await sql`UPDATE public.evidence_files SET scan_claim_token=NULL,scan_claimed_at=NULL WHERE id=${item.id} AND scan_claim_token=${item.scan_claim_token}`;
   return res.status(409).json({error:"Evidence is currently being scanned or processed. Try again shortly; the report was not deleted."});
  }
  claimed=evidence;
  for(const item of evidence){
   if(item.storage_key!=="quarantine/"+item.id&&item.storage_key!=="evidence/"+item.id)
    throw new Error("Evidence storage key did not match its record");
   await deleteEvidenceObjects({gatewayUrl,gatewaySecret,evidenceId:item.id});
  }
  if(typeof process.env.CITIZEN_AUTH_SECRET!=="string"||Buffer.byteLength(process.env.CITIZEN_AUTH_SECRET)<32)
   throw new Error("Deletion audit secret is not configured");
  const auditHash=value=>crypto.createHmac("sha256",process.env.CITIZEN_AUTH_SECRET).update(String(value)).digest("hex");
  const removed=await sql`WITH target AS MATERIALIZED (
    SELECT reference_code FROM public.reports WHERE id=${id} AND citizen_id=${citizen.id}
   ), audit AS (
    INSERT INTO public.citizen_deletion_audit(citizen_id_hash,report_reference_hash,evidence_objects_deleted)
    SELECT ${auditHash(citizen.id)},${auditHash(owned[0].reference_code)},${evidence.length*2} FROM target
    RETURNING id
   ), deleted AS (
    DELETE FROM public.reports WHERE id=${id} AND citizen_id=${citizen.id} RETURNING id
   )
   SELECT deleted.id FROM deleted CROSS JOIN audit`;
  if(!removed.length)throw new Error("Report deletion was not committed");
  return res.status(200).json({deleted:true,evidenceObjectsDeleted:evidence.length*2,audited:true});
 }catch(error){
  if(sql&&claimed.length){
   for(const item of claimed){
    try{await sql`UPDATE public.evidence_files SET scan_claim_token=NULL,scan_claimed_at=NULL
     WHERE id=${item.id} AND scan_claim_token=${item.scan_claim_token}`}catch{}
   }
  }
  console.error("Citizen report deletion failed:",error?.code||"secure deletion error");
  return res.status(503).json({error:"The report could not be fully deleted. It remains in your account; contact support if the problem continues."});
 }
};
