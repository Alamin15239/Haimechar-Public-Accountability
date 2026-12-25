const {neon}=require("@neondatabase/serverless");const {requireAdmin,config,originAllowed}=require("./_lib/auth");const statuses=new Set(["received","under_review","verification","referred","resolved","rejected"]);const verifications=new Set(["unverified","in_progress","verified","not_verified"]);
module.exports=async function(req,res){
 res.setHeader("Cache-Control","no-store");res.setHeader("X-Content-Type-Options","nosniff");
 if(req.method!=="POST"){res.setHeader("Allow","POST");return res.status(405).json({error:"Method not allowed"})}
 if(!config())return res.status(503).json({error:"Administrator access is not configured"});
 const actor=requireAdmin(req,res);if(!actor)return;if(!originAllowed(req))return res.status(403).json({error:"Origin not allowed"});
 const b=req.body&&typeof req.body==="object"?req.body:{};const id=String(b.id||"");const status=String(b.status||"");const verification=String(b.verificationStatus||"");const summary=typeof b.publicSummary==="string"?b.publicSummary.trim().slice(0,2000):"";const reviewNote=typeof b.reviewNote==="string"?b.reviewNote.trim().slice(0,2000):"";
 if(!/^[0-9a-f-]{36}$/i.test(id)||!statuses.has(status)||!verifications.has(verification))return res.status(400).json({error:"Invalid review data"});
 try{
  const sql=neon(process.env.ADMIN_DATABASE_URL);
  const result=await sql`
   WITH previous AS (
    SELECT id,status,publication_consent FROM public.reports WHERE id=${id} FOR UPDATE
   ), changed AS (
    UPDATE public.reports r SET
     status=${status}, verification_status=${verification},
     public_summary=${summary||null},
     public_approved_at=CASE WHEN previous.publication_consent=true AND ${verification}='verified' AND char_length(${summary})>=20 AND ${status} IN ('under_review','verification','referred','resolved') THEN now() ELSE NULL END,
     updated_at=now()
    FROM previous WHERE r.id=previous.id
    RETURNING r.id,r.status,r.public_approved_at
   )
   INSERT INTO public.report_events(report_id,actor_id,event_type,from_status,to_status,note)
   SELECT changed.id,${actor.email},'admin_review',previous.status,changed.status,
    CASE WHEN changed.public_approved_at IS NOT NULL THEN 'Verified and approved for public summary. ' || ${reviewNote} ELSE 'Review update; not approved for public display. ' || ${reviewNote} END
   FROM changed JOIN previous ON previous.id=changed.id
   RETURNING report_id
  `;
  if(!result.length)return res.status(404).json({error:"Case not found"});
  return res.status(200).json({saved:true,publicApproved:true===Boolean((await sql`SELECT public_approved_at IS NOT NULL AS approved FROM public.reports WHERE id=${id}`)[0]?.approved)});
 }catch(e){console.error("Admin update failed",e?.message);return res.status(503).json({error:"Review update could not be saved"})}
};