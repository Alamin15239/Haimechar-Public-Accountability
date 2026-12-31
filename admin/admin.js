const $=s=>document.querySelector(s);const NETLIFY_ADMIN=window.HAIMECHAR_NETLIFY_ADMIN===true;if(NETLIFY_ADMIN){const retention=$("#retention-run");if(retention)retention.hidden=true;}let selected=null,cases=[];async function api(path,options={}){const response=await fetch(path,{credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json",...(options.headers||{})},...options});let data={};try{data=await response.json()}catch{}if(!response.ok){const error=new Error(data.error||"Request failed");error.data=data;throw error}return data}function showDashboard(){$("#login-view").hidden=true;$("#dashboard-view").hidden=false;loadCases()}function showLogin(){$("#login-view").hidden=false;$("#dashboard-view").hidden=true}function safe(v){return String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}async function checkSession(){try{const r=await api("/api/auth/session");if(r.authenticated)showDashboard();else showLogin()}catch{showLogin()}}$("#login-form").addEventListener("submit",async e=>{e.preventDefault();const b=$("#login-button");b.disabled=true;$("#login-error").textContent="";try{await api("/api/auth/login",{method:"POST",body:JSON.stringify({email:$("#email").value,password:$("#password").value})});$("#password").value="";showDashboard()}catch(err){$("#login-error").textContent=err.message}finally{b.disabled=false}});$("#logout").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST",body:"{}"})}finally{showLogin()}});$("#refresh").addEventListener("click",loadCases);async function loadCases(){const list=$("#case-list");list.innerHTML='<div class="empty">Loading secure queue…</div>';try{const r=await api("/api/reports");cases=r.reports||[];$("#total").textContent=r.stats.total;$("#received").textContent=r.stats.received;$("#reviewing").textContent=r.stats.reviewing;$("#verified").textContent=r.stats.verified;if(!cases.length){list.innerHTML='<div class="empty">No submissions have been received.</div>';$("#case-detail").innerHTML='<div class="empty large">The private queue is currently empty.</div>';return}list.innerHTML=cases.map(caseCard).join("");wireCaseList(list)}catch(e){list.innerHTML='<div class="empty">'+safe(e.message)+'</div>'}}function renderCase(c){if(!c)return;selected=c.id;$("#case-list").querySelectorAll(".case").forEach(b=>b.classList.toggle("active",b.dataset.id===c.id));$("#case-detail").innerHTML='<div class="eyebrow">CONFIDENTIAL CASE · '+safe(c.reference_code)+'</div><h2>'+safe(c.title)+'</h2><p class="meta">Submitted '+safe(new Date(c.submitted_at).toLocaleString())+' · '+safe(c.category)+'</p><div class="notice">Confidential information: do not disclose reporter details without a lawful and documented reason.</div><div class="field"><label>DESCRIPTION</label><p>'+safe(c.description)+'</p></div><div class="two"><div class="field"><label>LOCATION</label><p>'+safe([c.location_text,geoLabel(c)].filter(Boolean).join(' — ')||"Not provided")+'</p></div><div class="field"><label>INCIDENT DATE</label><p>'+safe(c.incident_date||"Not provided")+'</p></div></div><div class="two"><div class="field"><label>REPORTER NAME</label><p>'+safe(c.submitter_name||"Not provided")+'</p></div><div class="field"><label>ANONYMOUS</label><p>'+(c.is_anonymous?"Yes":"No")+'</p></div></div><div class="two"><div class="field"><label>EMAIL</label><p>'+safe(c.contact_email||"Not provided")+'</p></div><div class="field"><label>PHONE</label><p>'+safe(c.contact_phone||"Not provided")+'</p></div></div><div class="field"><label>PUBLICATION CONSENT</label><p>'+(c.publication_consent?"Granted":"Not granted")+'</p></div><div class="field"><label>ATTACHED EVIDENCE (METADATA ONLY)</label><div id="evidence-list" class="meta">Loading attachment details…</div></div><div class="field"><label>AI-ASSISTED VERIFICATION (PRIVATE · HUMAN REVIEW REQUIRED)</label><button type="button" id="run-verification">Run verification checks</button><div id="verification-results" class="meta">No verification run loaded.</div></div><div class="field"><label>CASE ACTIVITY</label><div id="audit-list" class="meta">Loading audit history…</div></div><div class="two"><div class="field"><label>CASE STATUS</label><select id="case-status"><option>received</option><option>under_review</option><option>verification</option><option>referred</option><option>resolved</option><option>rejected</option></select></div><div class="field"><label>VERIFICATION</label><select id="verification"><option>unverified</option><option>in_progress</option><option>verified</option><option>not_verified</option></select></div></div><div class="field"><label>PRIVATE REVIEW NOTE (NEVER PUBLISHED)</label><textarea id="review-note" rows="3" maxlength="2000" placeholder="Internal note for the case audit trail."></textarea></div><div class="field"><label>PUBLIC SUMMARY (ONLY IF CONSENTED AND VERIFIED)</label><textarea id="summary" rows="4" maxlength="2000" placeholder="Neutral, evidence-based summary. No personal data."></textarea></div><div id="publication-approval"></div><div class="actions"><button id="save-case">Save review</button></div><div class="meta" id="save-result" role="status" aria-live="polite"></div>';renderPublicationApproval(c);organizeDetail(c);wireActionBar($("#case-detail"),c);$("#case-status").value=c.status;$("#verification").value=c.verification_status;$("#summary").value=c.public_summary||"";$("#review-note").value="";$("#save-case").addEventListener("click",()=>saveCase(c));$("#run-verification").addEventListener("click",()=>runVerification(c));loadCaseDetails(c);loadVerification(c)}async function saveCase(c){const b=$("#save-case");b.disabled=true;$("#save-result").textContent="Saving…";try{const result=await api("/api/report-update",{method:"POST",body:JSON.stringify({id:c.id,status:$("#case-status").value,verificationStatus:$("#verification").value,publicSummary:$("#summary").value,reviewNote:$("#review-note").value,approvePublication:$("#approve-publication")?.checked===true,publicationChecks:$("#approve-publication")?.checked===true})});showSaveResult(result);await loadCases();await loadCaseDetails(c)}catch(e){showSaveResult(e.data,e.message)}finally{b.disabled=false}}async function loadCaseDetails(c){const evidence=$("#evidence-list"),audit=$("#audit-list");if(!evidence||!audit)return;try{const d=await api("/api/reports?id="+encodeURIComponent(c.id));if(NETLIFY_ADMIN){
evidence.innerHTML=d.evidence.length?d.evidence.map(x=>'<div class="meta evidence-row"><strong>'+safe(x.original_filename||"Unnamed file")+'</strong><span>'+safe(x.content_type||"Unknown type")+' · '+safe(x.size_bytes||"—")+' bytes · '+safe(x.scan_status)+'</span></div>').join(""):'<div class="meta">No evidence files attached.</div>';
}else{
evidence.innerHTML=d.evidence.length?d.evidence.map(x=>{const download=x.scan_status==="clean"?'<a class="evidence-download" href="/api/evidence-download?id='+encodeURIComponent(x.id)+'" rel="noopener noreferrer">Download securely</a>':'<span class="evidence-locked">Unavailable until clean scan</span>';const rescan=x.scan_status==="pending"?'<button type="button" class="evidence-rescan" data-evidence-rescan="'+safe(x.id)+'">Rescan pending file</button>':'';return '<div class="meta evidence-row"><strong>'+safe(x.original_filename||"Unnamed file")+'</strong><span>'+safe(x.content_type||"Unknown type")+' · '+safe(x.size_bytes||"—")+' bytes · '+safe(x.scan_status)+'</span>'+download+' '+rescan+' <button type="button" class="evidence-delete" data-evidence-delete="'+safe(x.id)+'">Delete evidence…</button></div>'}).join(""):'<div class="meta">No evidence files attached.</div>';evidence.querySelectorAll("[data-evidence-delete]").forEach(button=>button.addEventListener("click",()=>deleteEvidence(button.dataset.evidenceDelete,c)));evidence.querySelectorAll("[data-evidence-rescan]").forEach(button=>button.addEventListener("click",()=>rescanEvidence(button.dataset.evidenceRescan,c)));
}audit.innerHTML=d.events.length?d.events.map(x=>'<div class="audit-row"><strong>'+safe(x.event_type)+'</strong><span>'+safe(x.from_status||"—")+' → '+safe(x.to_status||"—")+' · '+safe(new Date(x.created_at).toLocaleString())+'</span><p>'+safe(x.note||"")+"</p><small>"+safe(x.actor_id||"System")+"</small></div>").join(""):'<div class="meta">No audit events recorded.</div>'}catch(e){evidence.textContent="Attachment metadata unavailable.";audit.textContent="Audit history unavailable."}}checkSession();
async function deleteEvidence(id,c){if(!window.confirm("Delete this evidence file from private storage and remove its metadata? This cannot be undone."))return;const reason=window.prompt("Enter the approved deletion reason (at least 10 characters):");if(!reason||reason.trim().length<10)return;const buttons=$("#evidence-list").querySelectorAll("[data-evidence-delete]");buttons.forEach(button=>button.disabled=true);try{await api("/api/evidence-delete",{method:"POST",body:JSON.stringify({id,reason:reason.trim()})});await loadCaseDetails(c)}catch(error){window.alert(error.message);buttons.forEach(button=>button.disabled=false)}}
const retentionButton=$("#retention-run");
if(retentionButton)retentionButton.addEventListener("click",runRetention);
async function runRetention(){
  if(!window.confirm("Run the 90-day evidence retention cleanup now? Only evidence uploaded at least 90 days ago will be permanently deleted from private storage and its metadata removed with an audit event. The run is bounded to 250 records."))return;
  const button=$("#retention-run"),status=$("#retention-result");
  button.disabled=true;
  status.textContent="Running secure retention cleanup…";
  try{
    const result=await api("/api/evidence-retention-run",{method:"POST",body:"{}"});
    status.textContent="Completed: "+result.deleted+" deleted; "+result.examined+" examined; "+result.failed+" failed across "+result.batches+" batch(es).";
    await loadCases();
    if(result.failed>0)window.alert("Some evidence could not be deleted. Failed records remain for a later retry; check server logs.");
  }catch(error){
    status.textContent="Cleanup did not complete: "+error.message;
  }finally{
    button.disabled=false;
  }
}

async function rescanEvidence(id,c){
  if(!window.confirm("Rescan this pending evidence file using Bouncer malware scanning? The file remains private and unavailable unless the scan and integrity checks pass."))return;
  const buttons=$("#evidence-list").querySelectorAll("[data-evidence-rescan]");
  buttons.forEach(button=>button.disabled=true);
  try{
    const result=await api("/api/evidence-rescan",{method:"POST",body:JSON.stringify({id})});
    await loadCaseDetails(c);
    if(result.scanStatus==="clean")window.alert("Rescan passed. The file is now available for secure administrator download.");
    else window.alert("The file was rejected by the malware scanner and is no longer available.");
  }catch(error){
    window.alert(error.message);
    buttons.forEach(button=>button.disabled=false);
  }
}

async function runVerification(c){
  const button=$("#run-verification"),output=$("#verification-results");
  if(!button||!output)return;
  if(!window.confirm("Run private, deterministic checks for date inconsistencies, exact duplicate files and matching report text? Results are review leads only, not a decision that a complaint is true or false."))return;
  button.disabled=true;output.textContent="Running private verification checks…";
  try{
    const result=await api("/api/verification",{method:"POST",body:JSON.stringify({reportId:c.id})});
    output.textContent="Completed. "+result.findingsCount+" finding(s). Human review is required; no automated truth decision was made.";
    await loadVerification(c);
  }catch(error){
    output.textContent="Verification did not complete: "+error.message;
    // A failed request may still have persisted partial findings. Reload the
    // latest run so administrators can inspect those saved review leads.
    await loadVerification(c);
  }
  finally{button.disabled=false}
}
async function loadVerification(c){
  const output=$("#verification-results");if(!output)return;
  try{
    const result=await api("/api/verification?reportId="+encodeURIComponent(c.id));
    if(!result.runs.length){output.textContent="No verification run has been recorded.";return}
    const findings=result.findings||[];
    output.innerHTML='<p>'+safe(result.runs[0].status)+' · '+safe(result.runs[0].summary||"No summary")+'</p>'+
      (findings.length?findings.map(item=>'<article class="audit-row"><strong>'+safe(item.title)+'</strong><span>'+safe(item.finding_type)+' · '+safe(item.severity)+' · '+(item.confidence===null?"confidence unavailable":safe(Math.round(Number(item.confidence)*100))+"%")+'</span><p>'+safe(item.details)+'</p><small>Automated suggestion — a reviewer must decide whether it is relevant. It is not a conclusion about the report.</small>'+renderFindingReview(item)+'</article>').join(""):'<p>No findings from the current deterministic checks.</p>')+
      '<p class="meta">Findings are indicators only. They do not establish that a report is false.</p>';
  }catch(error){output.textContent="Verification results unavailable: "+error.message}
}

/* ---- Queue filtering (client-side over the loaded queue; authorization stays server-side) ---- */
const OUTCOME_LABELS={confirmed:"Confirmed relevant",dismissed:"Dismissed",needs_more_evidence:"Needs more evidence"};
const geoData=window.JonosarthoGeography||null;
function geoLabel(c){if(!geoData)return "";const base=geoData.label(c.division,c.district,"en");return [c.upazila_area,base].filter(Boolean).join(" · ")}
(function(){const sel=$("#case-division-filter");if(sel&&geoData){for(const d of geoData.DIVISIONS){const o=document.createElement("option");o.value=d.slug;o.textContent=d.en+" · "+d.bn;sel.append(o)}sel.addEventListener("change",renderCaseList)}})();
function matchesFilters(c){
  const divFilter=$("#case-division-filter")?.value||"";
  if(divFilter&&c.division!==divFilter)return false;
  const query=($("#case-search")?.value||"").trim().toLowerCase();
  const filter=$("#case-status-filter")?.value||"";
  if(query&&!(String(c.reference_code||"").toLowerCase().includes(query)||String(c.title||"").toLowerCase().includes(query)))return false;
  if(filter==="evidence")return Boolean(c.evidence_count);
  if(filter==="unreviewed")return Number(c.open_findings)>0;
  if(filter)return c.status===filter;
  return true;
}
function renderCaseList(){
  const list=$("#case-list");if(!list)return;
  const visible=cases.filter(matchesFilters);
  $("#total").textContent=String(cases.length);
  if(!cases.length){list.innerHTML='<div class="empty">No submissions have been received.</div>';return}
  if(!visible.length){list.innerHTML='<div class="empty">No cases match this search.</div>';return}
  list.innerHTML=visible.map(caseCard).join("");
  wireCaseList(list);
}
["#case-search","#case-status-filter"].forEach(selector=>{const el=$(selector);if(el)el.addEventListener(selector==="#case-search"?"input":"change",renderCaseList)});
const _loadCases=loadCases;
loadCases=async function(){await _loadCases();renderCaseList()};
$("#refresh").removeEventListener("click",_loadCases);$("#refresh").addEventListener("click",loadCases);

/* ---- Explicit publication approval ---- */
function showSaveResult(result,fallback){
  const box=$("#save-result");if(!box)return;
  const unmet=Array.isArray(result?.publicationUnmet)?result.publicationUnmet:[];
  if(unmet.length){
    const heading=result.saved?"Saved, but nothing was published. Still needed:":"Nothing was published. Still needed:";
    box.innerHTML="<p>"+safe(heading)+"</p><ul>"+unmet.map(item=>"<li>"+safe(item)+"</li>").join("")+"</ul>";
    return;
  }
  box.textContent=result?.publicApproved?"Saved. Explicitly approved for public display. An audit event was recorded.":(fallback||"Saved. An audit event was recorded; nothing was published.");
}
function renderPublicationApproval(c){
  const box=$("#publication-approval");if(!box)return;
  if(!c.publication_consent){box.innerHTML='<p class="meta">The reporter did not consent to publication, so this case cannot be published.</p>';return}
  box.innerHTML='<label class="check"><input type="checkbox" id="approve-publication"><span>Approve for public display. I confirm the facts were independently verified, the privacy and risk review is complete, the summary contains no personal data, and the concerned party was given an opportunity to respond.</span></label><p class="meta">Publication needs ALL of these in the same save: this box ticked (confirming verification, privacy review and right-of-reply handling), reporter consent to publication, verification status “verified”, a public summary of at least 20 characters, and case status under_review, verification, referred or resolved. If anything is missing, the save result lists what is still needed. Saving again without this box ticked no longer unpublishes a published case; use “Unpublish” in More options to withdraw it.</p>';
}

/* ---- Human review of automated findings ---- */
function renderFindingReview(item){
  const id=safe(item.id);
  return '<div class="finding-review" data-finding="'+id+'"><label>Reviewer decision <select class="finding-outcome" data-finding-outcome="'+id+'" aria-label="Reviewer decision for this suggestion"><option value="">Not reviewed</option>'+Object.entries(OUTCOME_LABELS).map(([value,label])=>'<option value="'+value+'"'+(item.reviewer_outcome===value?' selected':'')+'>'+label+'</option>').join("")+'</select></label><input class="finding-note" data-finding-note="'+id+'" type="text" maxlength="500" placeholder="Optional reviewer note" aria-label="Reviewer note"><button type="button" class="ghost finding-save" data-finding-save="'+id+'">Record decision</button></div>';
}
function wireFindingReview(c){
  document.querySelectorAll("[data-finding-save]").forEach(button=>button.addEventListener("click",async()=>{
    const id=button.dataset.findingSave;
    const outcome=document.querySelector('[data-finding-outcome="'+id+'"]')?.value||"";
    const note=document.querySelector('[data-finding-note="'+id+'"]')?.value||"";
    if(!outcome){window.alert("Choose a reviewer decision first.");return}
    button.disabled=true;
    try{await api("/api/verification",{method:"POST",body:JSON.stringify({findingId:id,outcome,note})});await loadVerification(c);await loadCaseDetails(c)}
    catch(error){window.alert(error.message);button.disabled=false}
  }));
}
const _loadVerification=loadVerification;
loadVerification=async function(c){await _loadVerification(c);wireFindingReview(c)};


/* ---- Simple admin: Approve / Delete ---- */
const STATUS_LABELS={received:"Received · নতুন",under_review:"Under review · পর্যালোচনায়",verification:"Verification · যাচাই",referred:"Referred · পাঠানো হয়েছে",resolved:"Resolved · সমাধান",rejected:"Rejected · গ্রহণ করা হয়নি"};
function isPublished(c){return Boolean(c.public_approved_at)}
function approveButton(c){
  if(isPublished(c))return '<button type="button" class="big-btn published" disabled>✓ Published · প্রকাশিত</button>';
  if(!c.publication_consent)return '<button type="button" class="big-btn approve" disabled title="The reporter did not consent to publication">✅ অনুমোদন · Approve</button>';
  return '<button type="button" class="big-btn approve" data-approve="'+safe(c.id)+'">✅ অনুমোদন · Approve</button>';
}
function actionBar(c){
  const consentNote=!c.publication_consent&&!isPublished(c)
    ?'<p class="meta">Approve is off: the reporter did not consent to publication.</p>':'';
  return '<div class="action-bar">'+approveButton(c)
    +'<button type="button" class="big-btn delete" data-delete="'+safe(c.id)+'">🗑 মুছুন · Delete</button>'
    +'</div>'+consentNote+'<div class="meta" data-action-result role="status" aria-live="polite"></div>';
}
function caseCard(c){
  const when=new Date(c.submitted_at).toLocaleDateString();
  return '<article class="case-card '+(selected===c.id?'active':'')+'">'
    +'<button class="case" data-id="'+safe(c.id)+'"><strong>'+safe(c.title)+'</strong>'
    +'<span>'+safe(c.reference_code)+' · '+safe(c.category)+' · '+when+'</span>'
    +'<span>'+(geoLabel(c)?safe(geoLabel(c))+' · ':'')+'📎 '+safe(c.evidence_count||0)+' evidence</span>'
    +'<span class="badge">'+safe(STATUS_LABELS[c.status]||c.status)+(isPublished(c)?' · ✓ Published':'')+'</span></button>'
    +actionBar(c)+'</article>';
}
function wireCaseList(list){
  list.querySelectorAll("[data-id]").forEach(b=>b.addEventListener("click",()=>renderCase(cases.find(c=>c.id===b.dataset.id))));
  list.querySelectorAll(".case-card").forEach(card=>{
    const id=card.querySelector("[data-id]")?.dataset.id;
    const c=cases.find(x=>x.id===id);if(c)wireActionBar(card,c);
  });
}
function wireActionBar(root,c){
  root.querySelector("[data-approve]")?.addEventListener("click",()=>openApproveDialog(c));
  root.querySelector("[data-delete]")?.addEventListener("click",()=>openDeleteDialog(c));
}
function organizeDetail(c){
  const detail=$("#case-detail");if(!detail||detail.querySelector("#more-options"))return;
  const details=document.createElement("details");
  details.id="more-options";details.className="more-options";
  details.innerHTML="<summary>আরও অপশন · More options — status, verification, notes, unpublish</summary>";
  const move=[];
  detail.querySelectorAll(".two").forEach(el=>{if(!el.querySelector("#case-status"))move.push(el)});
  ["#run-verification","#audit-list","#review-note","#summary"].forEach(sel=>{
    const el=detail.querySelector(sel)?.closest(".field");if(el)move.push(el);
  });
  const statusTwo=detail.querySelector("#case-status")?.closest(".two");if(statusTwo)move.push(statusTwo);
  ["#publication-approval",".actions","#save-result"].forEach(sel=>{
    const el=detail.querySelector(sel);if(el)move.push(el);
  });
  move.forEach(el=>details.append(el));
  if(isPublished(c)){
    const un=document.createElement("div");un.className="actions";
    un.innerHTML='<button type="button" class="ghost" id="unpublish-case">প্রকাশনা তুলে নিন · Unpublish</button>';
    details.append(un);
    un.querySelector("#unpublish-case").addEventListener("click",async()=>{
      if(!window.confirm("Withdraw this case from public display? The case itself stays."))return;
      try{const r=await api("/api/report-update",{method:"POST",body:JSON.stringify({action:"unpublish",id:c.id})});
        window.alert(r.message);await loadCases();renderCase(cases.find(x=>x.id===c.id)||c);
      }catch(e){window.alert(e.message)}
    });
  }
  detail.append(details);
}
function summaryDraft(c){
  if(c.public_summary&&c.public_summary.trim().length>=20)return c.public_summary.trim();
  const text=String(c.description||"").replace(/\s+/g," ").trim();
  const draft=(String(c.title||"").trim()+". "+text).slice(0,600).trim();
  return draft.length>=20?draft:(draft+" — reported by a citizen for public review.").slice(0,600);
}
function openDialog(html){
  const dialog=$("#action-dialog");dialog.innerHTML=html;
  dialog.querySelector("[data-close]")?.addEventListener("click",()=>dialog.close());
  if(typeof dialog.showModal==="function")dialog.showModal();else dialog.setAttribute("open","");
  return dialog;
}
function openApproveDialog(c){
  const dialog=openDialog('<form method="dialog" id="approve-form">'
    +'<h2 id="dialog-title">✅ অনুমোদন · Approve &amp; publish</h2>'
    +'<p class="meta">'+safe(c.reference_code)+' · '+safe(c.title)+'</p>'
    +'<label for="approve-summary">Public summary (shown to everyone — edit it, no personal data)</label>'
    +'<textarea id="approve-summary" rows="5" maxlength="2000" required></textarea>'
    +'<p class="meta" id="approve-count" role="status"></p>'
    +'<label class="check"><input type="checkbox" id="approve-attest" required><span>I confirm: I verified the facts, the privacy and risk review is complete, the summary contains no personal data, and the concerned party was given an opportunity to respond.</span></label>'
    +'<div class="meta" id="approve-result" role="alert"></div>'
    +'<div class="dialog-actions"><button type="button" class="ghost big-btn" data-close>বাতিল · Cancel</button>'
    +'<button type="submit" class="big-btn approve" id="approve-submit">✅ প্রকাশ করুন · Publish now</button></div></form>');
  const summary=dialog.querySelector("#approve-summary");
  summary.value=summaryDraft(c);
  const count=dialog.querySelector("#approve-count");
  const update=()=>{count.textContent=summary.value.trim().length+" / 20 characters minimum";};
  summary.addEventListener("input",update);update();
  dialog.querySelector("#approve-form").addEventListener("submit",async e=>{
    e.preventDefault();
    const button=dialog.querySelector("#approve-submit");button.disabled=true;
    try{
      const r=await api("/api/report-update",{method:"POST",body:JSON.stringify({
        action:"approve",id:c.id,publicSummary:summary.value,attestation:true})});
      dialog.close();window.alert(r.publicApproved?"✓ Published · প্রকাশিত হয়েছে":r.message);
      await loadCases();const fresh=cases.find(x=>x.id===c.id);if(fresh)renderCase(fresh);
    }catch(err){
      dialog.querySelector("#approve-result").textContent=
        err.data?.publicationUnmet?.join(" ")||err.message;button.disabled=false;
    }
  });
}
function openDeleteDialog(c){
  const dialog=openDialog('<form method="dialog" id="delete-form">'
    +'<h2 id="dialog-title">🗑 মুছুন · Delete case</h2>'
    +'<p class="meta">'+safe(c.reference_code)+' · '+safe(c.title)+'</p>'
    +'<p>This permanently deletes the report, its evidence files and its history. This cannot be undone.</p>'
    +'<label class="check"><input type="checkbox" id="delete-understand" required><span>I understand this permanently deletes the report and evidence.</span></label>'
    +'<label for="delete-reference">Type the reference to confirm: <strong>'+safe(c.reference_code)+'</strong></label>'
    +'<input id="delete-reference" type="text" autocomplete="off" required>'
    +'<div class="meta" id="delete-result" role="alert"></div>'
    +'<div class="dialog-actions"><button type="button" class="ghost big-btn" data-close>বাতিল · Cancel</button>'
    +'<button type="submit" class="big-btn delete" id="delete-submit" disabled>🗑 স্থায়ীভাবে মুছুন · Delete permanently</button></div></form>');
  const check=dialog.querySelector("#delete-understand");
  const ref=dialog.querySelector("#delete-reference");
  const button=dialog.querySelector("#delete-submit");
  const update=()=>{button.disabled=!(check.checked&&ref.value.trim()===c.reference_code)};
  check.addEventListener("change",update);ref.addEventListener("input",update);
  dialog.querySelector("#delete-form").addEventListener("submit",async e=>{
    e.preventDefault();button.disabled=true;
    try{
      const r=await api("/api/report-update",{method:"POST",body:JSON.stringify({
        action:"delete",id:c.id,confirmReference:ref.value.trim()})});
      dialog.close();window.alert(r.message);selected=null;
      $("#case-detail").innerHTML='<div class="empty large">Select a case to review its details.</div>';
      await loadCases();
    }catch(err){dialog.querySelector("#delete-result").textContent=err.message;update()}
  });
}

/* ---- Password help: forgot / reset / change / citizen reset ---- */
$("#forgot-toggle")?.addEventListener("click",()=>{
  const form=$("#forgot-form");form.hidden=!form.hidden;
  if(!form.hidden)$("#forgot-email").focus();
});
$("#forgot-form")?.addEventListener("submit",async e=>{
  e.preventDefault();const b=$("#forgot-button");b.disabled=true;
  try{const r=await api("/api/auth/login",{method:"POST",body:JSON.stringify(
    {action:"forgot",email:$("#forgot-email").value})});
    $("#forgot-result").textContent=r.message;
  }catch(err){$("#forgot-result").textContent=err.message}finally{b.disabled=false}
});
(function(){
  const match=window.location.hash.match(/^#reset=([A-Za-z0-9_-]{43})$/);
  if(!match)return;
  history.replaceState(null,"",window.location.pathname);
  const form=$("#reset-form");if(!form)return;
  form.hidden=false;$("#login-form").hidden=true;$("#forgot-toggle").hidden=true;
  form.addEventListener("submit",async e=>{
    e.preventDefault();
    if($("#reset-password").value!==$("#reset-password-confirm").value){
      $("#reset-result").textContent="Passwords do not match.";return;
    }
    const b=$("#reset-button");b.disabled=true;
    try{const r=await api("/api/auth/login",{method:"POST",body:JSON.stringify(
      {action:"reset",token:match[1],newPassword:$("#reset-password").value})});
      $("#reset-result").textContent=r.message;
      form.hidden=true;$("#login-form").hidden=false;$("#forgot-toggle").hidden=false;
    }catch(err){$("#reset-result").textContent=err.message}finally{b.disabled=false}
  });
})();
$("#change-password-form")?.addEventListener("submit",async e=>{
  e.preventDefault();
  try{const r=await api("/api/auth/login",{method:"POST",body:JSON.stringify(
    {action:"change",currentPassword:$("#current-password").value,
     newPassword:$("#new-password").value})});
    $("#settings-result").textContent=r.message;
    $("#current-password").value="";$("#new-password").value="";
  }catch(err){$("#settings-result").textContent=err.message}
});
$("#citizen-reset-form")?.addEventListener("submit",async e=>{
  e.preventDefault();
  try{const r=await api("/api/auth/login",{method:"POST",body:JSON.stringify(
    {action:"citizen-reset",email:$("#citizen-email").value})});
    $("#settings-result").textContent=r.message;$("#citizen-email").value="";
  }catch(err){$("#settings-result").textContent=err.message}
});
