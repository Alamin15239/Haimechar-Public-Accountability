"use strict";
const $=selector=>document.querySelector(selector);
const authView=$("#auth-view"),dashboard=$("#dashboard-view");
async function api(path,options={}){
 const response=await fetch(path,{credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json",...(options.headers||{})},...options});
 let data={};try{data=await response.json()}catch{}
 if(!response.ok)throw new Error(data.error||"Request failed");
 return data;
}
function showTab(tab){
 document.querySelectorAll("[data-tab]").forEach(button=>{
  const selected=button.dataset.tab===tab;
  button.classList.toggle("active",selected);
  button.setAttribute("aria-selected",String(selected));
  button.tabIndex=selected?0:-1;
 });
 ["login","register","reset"].forEach(name=>$("#"+name+"-form").hidden=name!==tab);
 $("#email-reset-request-form").hidden=tab!=="email-reset";
 $("#email-token-reset-form").hidden=tab!=="email-token-reset";
}
const tabButtons=[...document.querySelectorAll("[data-tab]")];
tabButtons.forEach((button,index)=>{
 button.addEventListener("click",()=>showTab(button.dataset.tab));
 button.addEventListener("keydown",event=>{
  let next=null;
  if(event.key==="ArrowRight")next=tabButtons[(index+1)%tabButtons.length];
  else if(event.key==="ArrowLeft")next=tabButtons[(index-1+tabButtons.length)%tabButtons.length];
  else if(event.key==="Home")next=tabButtons[0];
  else if(event.key==="End")next=tabButtons[tabButtons.length-1];
  if(next){event.preventDefault();showTab(next.dataset.tab);next.focus();}
 });
});
$("#forgot-link").addEventListener("click",()=>{showTab("email-reset");$("#email-reset-address").focus();});
function showDashboard(citizen){
 authView.hidden=true;dashboard.hidden=false;$("#dashboard-heading").focus({preventScroll:true});$("#citizen-email").textContent=citizen.email||"";
 $("#verify-email").hidden=Boolean(citizen.email_verified_at);
 $("#verification-status").textContent=citizen.email_verified_at?"Email verified.":"Verify your email to receive report updates by email.";
 loadReports();loadNotifications();
}
function showAuth(){dashboard.hidden=true;authView.hidden=false;}
function setStatus(selector,message){$(selector).textContent=message;}
$("#login-form").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;setStatus("#login-status","");
 try{const result=await api("/api/citizen/login",{method:"POST",body:JSON.stringify({email:$("#login-email").value,password:$("#login-password").value})});$("#login-password").value="";showDashboard(result.citizen);}
 catch(error){setStatus("#login-status",error.message);}finally{button.disabled=false;}
});
$("#register-form").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;setStatus("#register-status","");
 try{
  const result=await api("/api/citizen/register",{method:"POST",body:JSON.stringify({name:$("#register-name").value,email:$("#register-email").value,password:$("#register-password").value})});
  $("#register-password").value="";$("#recovery-codes").textContent=result.recoveryCodes.join("\n");$("#recovery-panel").hidden=false;$("#recovery-heading").focus();
  $("#register-form").hidden=true;document.querySelectorAll("[data-tab]").forEach(item=>item.disabled=true);
  window.pendingCitizen=result.citizen;
 }catch(error){setStatus("#register-status",error.message);}finally{button.disabled=false;}
});
$("#copy-recovery").addEventListener("click",async()=>{
 try{await navigator.clipboard.writeText($("#recovery-codes").textContent);setStatus("#recovery-status","Copied. Store the codes in a private place.");}
 catch{setStatus("#recovery-status","Copy is unavailable. Select and copy the codes manually.");}
});
$("#saved-recovery").addEventListener("click",()=>{$("#recovery-panel").hidden=true;document.querySelectorAll("[data-tab]").forEach(item=>item.disabled=false);if(window.pendingCitizen){showDashboard(window.pendingCitizen);window.pendingCitizen=null;}});
$("#email-reset-request-form").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;setStatus("#email-reset-request-status","");
 try{const result=await api("/api/citizen/forgot-password",{method:"POST",body:JSON.stringify({email:$("#email-reset-address").value})});setStatus("#email-reset-request-status",result.message);}
 catch(error){setStatus("#email-reset-request-status",error.message);}finally{button.disabled=false;}
});
$("#email-token-reset-form").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;setStatus("#email-token-reset-status","");
 try{const result=await api("/api/citizen/reset-password",{method:"POST",body:JSON.stringify({token:window.emailResetToken,newPassword:$("#email-new-password").value})});$("#email-new-password").value="";window.emailResetToken=null;setStatus("#login-status",result.message);showTab("login");$("#login-email").focus();}
 catch(error){setStatus("#email-token-reset-status",error.message);}finally{button.disabled=false;}
});
$("#reset-form").addEventListener("submit",async event=>{
 event.preventDefault();const button=event.submitter;button.disabled=true;setStatus("#reset-status","");
 try{const result=await api("/api/citizen/reset-password",{method:"POST",body:JSON.stringify({email:$("#reset-email").value,recoveryCode:$("#recovery-code").value,newPassword:$("#new-password").value})});setStatus("#reset-status",result.message);$("#new-password").value="";$("#recovery-code").value="";}
 catch(error){setStatus("#reset-status",error.message);}finally{button.disabled=false;}
});
$("#logout").addEventListener("click",async()=>{
 const button=$("#logout");button.disabled=true;
 try{await api("/api/citizen/logout",{method:"POST",body:"{}"});}catch(error){window.alert(error.message);}
 finally{showAuth();button.disabled=false;}
});
function element(tag,className,text){
 const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;
}
async function loadReports(){
 const list=$("#report-list");list.replaceChildren(element("p","muted","Loading your reports…"));
 try{
  const result=await api("/api/citizen/reports");list.replaceChildren();
  if(!result.reports.length){list.append(element("p","muted","No account-linked reports yet. Sign in before submitting a report to see it here."));return;}
  for(const report of result.reports){
   const item=element("article","item"),open=element("button","item-open",report.title);
   open.type="button";open.addEventListener("click",()=>loadReportDetail(report.id));
   item.append(open,element("p","meta",report.reference_code+" · "+report.status.replaceAll("_"," ")+" · "+new Date(report.submitted_at).toLocaleString()));
   list.append(item);
  }
 }catch(error){list.replaceChildren(element("p","status",error.message));}
}
async function loadReportDetail(id){
 const panel=$("#report-detail");panel.hidden=false;panel.replaceChildren(element("p","muted","Loading report…"));
 try{
  const result=await api("/api/citizen/reports?id="+encodeURIComponent(id)),report=result.report;
  const detailHeading=element("h3","",report.title);detailHeading.tabIndex=-1;
  panel.replaceChildren(element("p","eyebrow","YOUR PRIVATE REPORT · "+report.reference_code),detailHeading,
   element("p","meta","Status: "+report.status.replaceAll("_"," ")+" · Submitted "+new Date(report.submitted_at).toLocaleString()),
   element("p","",report.description),element("p","meta","Location: "+(report.location_text||"Not provided")));
  const history=element("div","history");history.append(element("h4","","Activity"));
  if(!result.events.length)history.append(element("p","muted","No updates yet."));
  for(const event of result.events)history.append(element("p","meta",event.event_type.replaceAll("_"," ")+" · "+new Date(event.created_at).toLocaleString()+(event.note?" · "+event.note:"")));
  panel.append(history);detailHeading.focus({preventScroll:true});
  const actions=element("div","actions"),del=element("button","danger","Delete my report");
  del.type="button";del.addEventListener("click",()=>deleteReport(id,report.reference_code));actions.append(del);panel.append(actions);
 }catch(error){panel.replaceChildren(element("p","status",error.message));}
}
async function deleteReport(id,reference){
 if(!window.confirm("Permanently delete report "+reference+" and its private evidence files? This cannot be undone. A minimal deletion audit record will remain."))return;
 const button=$("#report-detail .danger");if(button)button.disabled=true;
 try{await api("/api/citizen/delete-report",{method:"POST",body:JSON.stringify({reportId:id})});$("#report-detail").hidden=true;await loadReports();window.alert("Your report and its evidence copies were deleted.");}
 catch(error){window.alert(error.message);if(button)button.disabled=false;}
}
async function loadNotifications(){
 const list=$("#notification-list");list.replaceChildren(element("p","muted","Loading notifications…"));
 try{
  const result=await api("/api/citizen/notifications");list.replaceChildren();
  if(!result.notifications.length){list.append(element("p","muted","No notifications yet."));return;}
  for(const notification of result.notifications){
   const item=element("article",notification.read_at?"item":"item unread"),message=element("p","",notification.message);
   item.append(message,element("p","meta",new Date(notification.created_at).toLocaleString()));
   if(!notification.read_at){
    const read=element("button","text-button","Mark as read");read.type="button";
    read.addEventListener("click",async()=>{read.disabled=true;try{await api("/api/citizen/notifications",{method:"POST",body:JSON.stringify({notificationId:notification.id})});await loadNotifications();}catch(error){read.disabled=false;window.alert(error.message);}});
    item.append(read);
   }
   list.append(item);
  }
 }catch(error){list.replaceChildren(element("p","status",error.message));}
}
async function processEmailFragment(){
 const params=new URLSearchParams(window.location.hash.slice(1));
 const verifyToken=params.get("verify"),resetToken=params.get("reset");
 if(!verifyToken&&!resetToken)return;
 history.replaceState(null,"",window.location.pathname+window.location.search);
 if(verifyToken){
  try{const result=await api("/api/citizen/forgot-password",{method:"POST",body:JSON.stringify({action:"verify",token:verifyToken})});setStatus("#email-link-status",result.message);}
  catch(error){setStatus("#email-link-status",error.message);}
 }else if(resetToken){window.emailResetToken=resetToken;showTab("email-token-reset");}
}
$("#verify-email").addEventListener("click",async()=>{const button=$("#verify-email");button.disabled=true;setStatus("#verification-status","");try{const result=await api("/api/citizen/session",{method:"POST",body:"{}"});setStatus("#verification-status",result.message);if(result.verified)button.hidden=true;}catch(error){setStatus("#verification-status",error.message);}finally{button.disabled=false;}});
async function checkSession(){
 // A password-reset link is a one-time recovery flow. Keep its form visible
 // even when this browser still has an authenticated session cookie.
 if(window.emailResetToken){showAuth();return;}
 try{const result=await api("/api/citizen/session");if(result.authenticated)showDashboard(result.citizen);else showAuth();}
 catch{showAuth();}
}
processEmailFragment().finally(checkSession);
