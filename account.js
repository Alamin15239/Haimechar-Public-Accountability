"use strict";
const $=selector=>document.querySelector(selector);
const authView=$("#auth-view"),dashboard=$("#dashboard-view");

// Bilingual account page, mirroring the homepage mechanism: Bengali by
// default, বাংলা/English buttons, choice persisted in localStorage under the
// same key so it carries between pages. Static copy lives in data-bn/data-en
// attributes; everything rendered here goes through t() or translateServer().
let language="bn";
try{
 const saved=localStorage.getItem("haimechar-language");
 if(saved==="bn"||saved==="en")language=saved;
}catch(_){}

const STRINGS={
 title:["নাগরিক অ্যাকাউন্ট · জনস্বার্থ","Citizen account · Jonosartho"],
 tabsLabel:["অ্যাকাউন্টের অপশন","Account options"],
 requestFailed:["অনুরোধ সম্পন্ন হয়নি। আবার চেষ্টা করুন।","Request failed"],
 emailVerified:["ইমেইল যাচাই করা হয়েছে।","Email verified."],
 verifyEmailPrompt:["ইমেইলে তথ্যের আপডেট পেতে ইমেইল ঠিকানা যাচাই করুন।","Verify your email to receive report updates by email."],
 copied:["কপি হয়েছে। কোডগুলো গোপন জায়গায় রাখুন।","Copied. Store the codes in a private place."],
 copyUnavailable:["কপি করা যাচ্ছে না। কোডগুলো নিজে নির্বাচন করে কপি করুন।","Copy is unavailable. Select and copy the codes manually."],
 loadingReports:["আপনার তথ্য লোড হচ্ছে…","Loading your reports…"],
 noReports:["অ্যাকাউন্টের সঙ্গে যুক্ত কোনো তথ্য এখনো নেই। এখানে দেখতে চাইলে তথ্য জমা দেওয়ার আগে সাইন ইন করুন।","No account-linked reports yet. Sign in before submitting a report to see it here."],
 loadingReport:["তথ্য লোড হচ্ছে…","Loading report…"],
 yourPrivateReport:["আপনার গোপন তথ্য","YOUR PRIVATE REPORT"],
 statusLabel:["অবস্থা","Status"],
 submittedLabel:["জমা দেওয়া হয়েছে","Submitted"],
 locationLabel:["স্থান","Location"],
 notProvided:["দেওয়া হয়নি","Not provided"],
 activity:["কার্যক্রম","Activity"],
 noUpdates:["এখনো কোনো আপডেট নেই।","No updates yet."],
 deleteReport:["আমার তথ্য মুছে ফেলুন","Delete my report"],
 confirmDelete:["{reference} নম্বরের তথ্য ও এর গোপন প্রমাণ ফাইলগুলো স্থায়ীভাবে মুছে ফেলবেন? এটি আর ফিরিয়ে আনা যাবে না। মুছে ফেলার একটি ছোট অডিট রেকর্ড থেকে যাবে।","Permanently delete report {reference} and its private evidence files? This cannot be undone. A minimal deletion audit record will remain."],
 deleted:["আপনার তথ্য ও প্রমাণের কপিগুলো মুছে ফেলা হয়েছে।","Your report and its evidence copies were deleted."],
 loadingNotifications:["বার্তা লোড হচ্ছে…","Loading notifications…"],
 noNotifications:["এখনো কোনো বার্তা নেই।","No notifications yet."],
 markRead:["পড়া হয়েছে বলে চিহ্নিত করুন","Mark as read"],
 statusChanged:["আপনার {reference} নম্বরের তথ্যের অবস্থা এখন: {status}।","Your report {reference} status is now {status}."],
 unknownActivity:["কার্যক্রমের আপডেট","Activity update"]
};
const STATUS_LABELS={
 received:["গ্রহণ করা হয়েছে","Received"],
 under_review:["পর্যালোচনা চলছে","Under review"],
 verification:["যাচাই চলছে","Verification"],
 referred:["সংশ্লিষ্ট জায়গায় পাঠানো হয়েছে","Referred"],
 resolved:["নিষ্পত্তি হয়েছে","Resolved"],
 rejected:["গ্রহণ করা হয়নি","Rejected"],
 unverified:["যাচাই হয়নি","Unverified"],
 in_progress:["যাচাই চলছে","Verification in progress"],
 verified:["যাচাই করা হয়েছে","Verified"],
 not_verified:["যাচাই করা যায়নি","Not verified"]
};
// Category labels match intake-client.js terminology.
const CATEGORY_LABELS={
 public_services:["সরকারি সেবা","Public services"],
 roads:["রাস্তা, সেতু ও ড্রেনেজ","Roads, bridges & drainage"],
 procurement:["দরপত্র ও চুক্তি","Tenders & contracts"],
 corruption:["ক্ষমতার অপব্যবহার / দুর্নীতি","Abuse of authority / corruption"],
 land:["ভূমি সেবা ও সম্পত্তি","Land services & property"],
 education:["শিক্ষা","Education"],
 health:["স্বাস্থ্য","Health"],
 environment:["পরিবেশ","Environment"],
 other:["অন্যান্য","Other"]
};
const EVENT_LABELS={
 report_received:["তথ্য গ্রহণ করা হয়েছে","Report received"],
 admin_review:["পর্যালোচনা দলের আপডেট","Review team update"],
 evidence_uploaded:["প্রমাণ আপলোড হয়েছে","Evidence uploaded"],
 evidence_scan_clean:["প্রমাণের নিরাপত্তা যাচাই সম্পন্ন","Evidence safety scan completed"],
 evidence_scan_rejected:["প্রমাণের নিরাপত্তা যাচাইয়ে সমস্যা","Evidence safety scan problem"],
 evidence_rescan_clean:["প্রমাণ আবার যাচাই করে নিরাপদ পাওয়া গেছে","Evidence re-scanned and found safe"],
 evidence_rescan_rejected:["প্রমাণ আবার যাচাইয়ে সমস্যা","Evidence re-scan problem"],
 evidence_rescan_deferred:["প্রমাণের আবার যাচাই পরে হবে","Evidence re-scan deferred"],
 evidence_deleted_early:["প্রমাণ মুছে ফেলা হয়েছে","Evidence deleted"],
 evidence_retention_deleted:["সংরক্ষণের মেয়াদ শেষে প্রমাণ মুছে ফেলা হয়েছে","Evidence deleted after retention period"],
 ai_verification_run:["স্বয়ংক্রিয় যাচাই সহায়তা সম্পন্ন","Automated verification assistance completed"],
 ai_verification_finding_reviewed:["যাচাইয়ের পরামর্শ পর্যালোচনা হয়েছে","Verification suggestion reviewed"],
 ai_verification_stale_run_recovered:["আটকে থাকা যাচাই আবার চালু করা হয়েছে","Stalled verification recovered"],
 report_status_changed:["অবস্থা বদলেছে","Status changed"]
};
// The API returns free-text English messages. Known messages are translated
// client-side by exact match; anything unknown falls back to the server text
// unchanged. No API contract or error code changes.
const SERVER_MESSAGES={
 "Method not allowed":"এই অনুরোধ গ্রহণ করা যাবে না।",
 "Origin not allowed":"এই অনুরোধ গ্রহণ করা যাবে না।",
 "Not found":"খুঁজে পাওয়া যায়নি।",
 "Invalid email or password.":"ইমেইল বা পাসওয়ার্ড সঠিক নয়।",
 "Too many sign-in attempts. Try again later.":"অনেকবার সাইন ইন করার চেষ্টা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
 "Sign in is temporarily unavailable.":"এই মুহূর্তে সাইন ইন করা যাচ্ছে না।",
 "Enter a valid email, optional name, and a password of at least 12 characters.":"সঠিক ইমেইল, চাইলে নাম, এবং কমপক্ষে ১২ অক্ষরের পাসওয়ার্ড দিন।",
 "Too many account attempts. Try again later.":"অনেকবার অ্যাকাউন্ট খোলার চেষ্টা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
 "An account with this email already exists.":"এই ইমেইলে আগেই একটি অ্যাকাউন্ট আছে।",
 "Account registration is temporarily unavailable.":"এই মুহূর্তে অ্যাকাউন্ট খোলা যাচ্ছে না।",
 "If an active account exists for that address, a password reset link will be sent.":"এই ঠিকানায় সক্রিয় অ্যাকাউন্ট থাকলে পাসওয়ার্ড বদলের লিংক পাঠানো হবে।",
 "Verification link is invalid or expired.":"যাচাইয়ের লিংকটি সঠিক নয় অথবা মেয়াদ শেষ হয়ে গেছে।",
 "Verification link is invalid, expired, or already used.":"যাচাইয়ের লিংকটি সঠিক নয়, মেয়াদ শেষ, অথবা আগেই ব্যবহার করা হয়েছে।",
 "Your email address is verified.":"আপনার ইমেইল ঠিকানা যাচাই করা হয়েছে।",
 "Email verification is temporarily unavailable.":"এই মুহূর্তে ইমেইল যাচাই করা যাচ্ছে না।",
 "Enter a new password of at least 12 characters.":"কমপক্ষে ১২ অক্ষরের নতুন পাসওয়ার্ড দিন।",
 "Reset link is invalid or expired.":"পাসওয়ার্ড বদলের লিংকটি সঠিক নয় অথবা মেয়াদ শেষ হয়ে গেছে।",
 "Enter your account email and an unused recovery code.":"অ্যাকাউন্টের ইমেইল ও অব্যবহৃত একটি রিকভারি কোড দিন।",
 "Too many password reset attempts. Try again later.":"অনেকবার পাসওয়ার্ড বদলের চেষ্টা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
 "Reset link is invalid, expired, or already used.":"পাসওয়ার্ড বদলের লিংকটি সঠিক নয়, মেয়াদ শেষ, অথবা আগেই ব্যবহার করা হয়েছে।",
 "The recovery code is invalid or has already been used.":"রিকভারি কোডটি সঠিক নয় অথবা আগেই ব্যবহার করা হয়েছে।",
 "Password updated. Sign in with your new password.":"পাসওয়ার্ড বদলানো হয়েছে। নতুন পাসওয়ার্ড দিয়ে সাইন ইন করুন।",
 "Password reset is temporarily unavailable.":"এই মুহূর্তে পাসওয়ার্ড বদলানো যাচ্ছে না।",
 "Signed out on this device, but server revocation could not be confirmed. Retry when service is available.":"এই ডিভাইস থেকে সাইন আউট হয়েছে, কিন্তু সার্ভারে তা নিশ্চিত করা যায়নি। সেবা চালু হলে আবার চেষ্টা করুন।",
 "Your email is already verified.":"আপনার ইমেইল আগেই যাচাই করা হয়েছে।",
 "Verification email limit reached. Try again later.":"যাচাইয়ের ইমেইল পাঠানোর সীমা শেষ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
 "A verification link has been queued. Check your inbox.":"যাচাইয়ের লিংক পাঠানোর জন্য রাখা হয়েছে। আপনার ইনবক্স দেখুন।",
 "Account service is temporarily unavailable.":"এই মুহূর্তে অ্যাকাউন্ট সেবা পাওয়া যাচ্ছে না।",
 "Invalid report reference":"তথ্যের রেফারেন্স সঠিক নয়।",
 "Report not found":"তথ্যটি খুঁজে পাওয়া যায়নি।",
 "Your reports are temporarily unavailable.":"এই মুহূর্তে আপনার তথ্য দেখা যাচ্ছে না।",
 "Invalid notification":"বার্তাটি সঠিক নয়।",
 "Notification not found":"বার্তাটি খুঁজে পাওয়া যায়নি।",
 "Notifications are temporarily unavailable.":"এই মুহূর্তে বার্তা দেখা যাচ্ছে না।",
 "A valid report reference is required.":"সঠিক তথ্যের রেফারেন্স দিতে হবে।",
 "Evidence is currently being scanned or processed. Try again shortly; the report was not deleted.":"প্রমাণ এখন যাচাই বা প্রক্রিয়াকরণ চলছে। কিছুক্ষণ পর আবার চেষ্টা করুন; তথ্যটি মোছা হয়নি।",
 "Secure evidence deletion is not configured. No report data was removed.":"নিরাপদে প্রমাণ মোছার ব্যবস্থা এখন চালু নেই। কোনো তথ্য মোছা হয়নি।",
 "The report could not be fully deleted. It remains in your account; contact support if the problem continues.":"তথ্যটি পুরোপুরি মোছা যায়নি। এটি আপনার অ্যাকাউন্টে রয়ে গেছে; সমস্যা চলতে থাকলে সহায়তার জন্য যোগাযোগ করুন।"
};
function t(key,params){
 let value=(STRINGS[key]||[key,key])[language==="en"?1:0];
 if(params)for(const [name,replacement] of Object.entries(params))value=value.replaceAll("{"+name+"}",String(replacement));
 return value;
}
function statusLabel(status){
 const entry=STATUS_LABELS[status];
 return entry?entry[language==="en"?1:0]:String(status||"").replaceAll("_"," ");
}
function categoryLabel(category){
 const entry=CATEGORY_LABELS[category];
 return entry?entry[language==="en"?1:0]:String(category||"").replaceAll("_"," ");
}
function eventLabel(eventType){
 const entry=EVENT_LABELS[eventType];
 if(entry)return entry[language==="en"?1:0];
 return language==="bn"?t("unknownActivity"):String(eventType||"").replaceAll("_"," ");
}
function formatDate(value){
 const date=new Date(value);
 return language==="bn"?date.toLocaleString("bn-BD"):date.toLocaleString();
}
function translateServer(message){
 const text=String(message||"");
 if(language!=="bn"||!text)return text;
 if(SERVER_MESSAGES[text])return SERVER_MESSAGES[text];
 const changed=text.match(/^Your report (\S+) status is now ([a-z_]+)\.$/);
 if(changed)return t("statusChanged",{reference:changed[1],status:statusLabel(changed[2])});
 return text;
}
// Status lines remember their source so a language switch re-renders them
// instead of leaving the previous language on screen.
const statusState=new Map();
function setStatus(selector,message){
 statusState.set(selector,{server:String(message||"")});
 $(selector).textContent=translateServer(message);
}
function setStatusKey(selector,key){
 statusState.set(selector,{key});
 $(selector).textContent=key?t(key):"";
}
let currentCitizen=null,lastReports=null,lastNotifications=null,lastDetail=null;
function renderVerificationStatus(){
 if(!currentCitizen)return;
 $("#verification-status").textContent=currentCitizen.email_verified_at?t("emailVerified"):t("verifyEmailPrompt");
}
function applyLanguage(next){
 language=next;
 document.documentElement.lang=next;
 document.title=t("title");
 document.querySelectorAll("[data-bn][data-en]").forEach(node=>{
  const value=node.dataset[next];
  if(value!==undefined)node.innerHTML=value;
 });
 for(const code of ["bn","en"]){
  const button=$("#language-"+code);
  if(button)button.setAttribute("aria-pressed",String(code===next));
 }
 $("#account-tabs").setAttribute("aria-label",t("tabsLabel"));
 try{localStorage.setItem("haimechar-language",next);}catch(_){}
 renderVerificationStatus();
 for(const [selector,state] of statusState){
  const node=$(selector);if(!node)continue;
  const text=state.key?t(state.key):translateServer(state.server);
  if(selector==="#verification-status"&&!text)continue;
  node.textContent=text;
 }
 if(!dashboard.hidden){
  // Re-rendering replaces dynamic buttons; keep keyboard focus in place.
  const dynamicButtons=[...dashboard.querySelectorAll("#report-list button,#notification-list button,#report-detail button")];
  const focusIndex=dynamicButtons.indexOf(document.activeElement);
  if(lastReports)renderReports(lastReports);
  if(lastNotifications)renderNotifications(lastNotifications);
  if(lastDetail)renderReportDetail(lastDetail.report,lastDetail.events);
  if(focusIndex>=0){
   const next=[...dashboard.querySelectorAll("#report-list button,#notification-list button,#report-detail button")][focusIndex];
   if(next)next.focus({preventScroll:true});
  }
 }
}
for(const code of ["bn","en"]){
 const button=$("#language-"+code);
 if(button)button.addEventListener("click",()=>applyLanguage(code));
}
async function api(path,options={}){
 const response=await fetch(path,{credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json",...(options.headers||{})},...options});
 let data={};try{data=await response.json()}catch{}
 if(!response.ok)throw new Error(data.error||t("requestFailed"));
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
 currentCitizen=citizen;
 authView.hidden=true;dashboard.hidden=false;$("#dashboard-heading").focus({preventScroll:true});$("#citizen-email").textContent=citizen.email||"";
 $("#verify-email").hidden=Boolean(citizen.email_verified_at);
 renderVerificationStatus();
 loadReports();loadNotifications();
}
function showAuth(){dashboard.hidden=true;authView.hidden=false;}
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
 try{await navigator.clipboard.writeText($("#recovery-codes").textContent);setStatusKey("#recovery-status","copied");}
 catch{setStatusKey("#recovery-status","copyUnavailable");}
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
 try{await api("/api/citizen/logout",{method:"POST",body:"{}"});}catch(error){window.alert(translateServer(error.message));}
 finally{showAuth();button.disabled=false;}
});
function element(tag,className,text){
 const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;
}
function renderReports(reports){
 const list=$("#report-list");list.replaceChildren();
 if(!reports.length){list.append(element("p","muted",t("noReports")));return;}
 for(const report of reports){
  const item=element("article","item"),open=element("button","item-open",report.title);
  open.type="button";open.addEventListener("click",()=>loadReportDetail(report.id));
  item.append(open,element("p","meta",report.reference_code+" · "+categoryLabel(report.category)+" · "+statusLabel(report.status)+" · "+formatDate(report.submitted_at)));
  list.append(item);
 }
}
async function loadReports(){
 const list=$("#report-list");list.replaceChildren(element("p","muted",t("loadingReports")));
 try{
  const result=await api("/api/citizen/reports");lastReports=result.reports;renderReports(lastReports);
 }catch(error){lastReports=null;list.replaceChildren(element("p","status",translateServer(error.message)));}
}
function renderReportDetail(report,events){
 const panel=$("#report-detail");
 const detailHeading=element("h3","",report.title);detailHeading.tabIndex=-1;
 panel.replaceChildren(element("p","eyebrow",t("yourPrivateReport")+" · "+report.reference_code),detailHeading,
  element("p","meta",t("statusLabel")+": "+statusLabel(report.status)+" · "+categoryLabel(report.category)+" · "+t("submittedLabel")+" "+formatDate(report.submitted_at)),
  element("p","",report.description),element("p","meta",t("locationLabel")+": "+([report.location_text,report.upazila_area,report.district,report.division].filter(Boolean).join(", ")||t("notProvided"))));
 const history=element("div","history");history.append(element("h4","",t("activity")));
 if(!events.length)history.append(element("p","muted",t("noUpdates")));
 for(const event of events)history.append(element("p","meta",eventLabel(event.event_type)+" · "+formatDate(event.created_at)+(event.note?" · "+event.note:"")));
 panel.append(history);
 const actions=element("div","actions"),del=element("button","danger",t("deleteReport"));
 del.type="button";del.addEventListener("click",()=>deleteReport(report.id,report.reference_code));actions.append(del);panel.append(actions);
 return detailHeading;
}
async function loadReportDetail(id){
 const panel=$("#report-detail");panel.hidden=false;panel.replaceChildren(element("p","muted",t("loadingReport")));
 try{
  const result=await api("/api/citizen/reports?id="+encodeURIComponent(id));
  lastDetail={report:result.report,events:result.events};
  renderReportDetail(result.report,result.events).focus({preventScroll:true});
 }catch(error){lastDetail=null;panel.replaceChildren(element("p","status",translateServer(error.message)));}
}
async function deleteReport(id,reference){
 if(!window.confirm(t("confirmDelete",{reference})))return;
 const button=$("#report-detail .danger");if(button)button.disabled=true;
 try{await api("/api/citizen/delete-report",{method:"POST",body:JSON.stringify({reportId:id})});$("#report-detail").hidden=true;lastDetail=null;await loadReports();window.alert(t("deleted"));}
 catch(error){window.alert(translateServer(error.message));if(button)button.disabled=false;}
}
function renderNotifications(notifications){
 const list=$("#notification-list");list.replaceChildren();
 if(!notifications.length){list.append(element("p","muted",t("noNotifications")));return;}
 for(const notification of notifications){
  const item=element("article",notification.read_at?"item":"item unread"),message=element("p","",translateServer(notification.message));
  item.append(message,element("p","meta",formatDate(notification.created_at)));
  if(!notification.read_at){
   const read=element("button","text-button",t("markRead"));read.type="button";
   read.addEventListener("click",async()=>{read.disabled=true;try{await api("/api/citizen/notifications",{method:"POST",body:JSON.stringify({notificationId:notification.id})});await loadNotifications();}catch(error){read.disabled=false;window.alert(translateServer(error.message));}});
   item.append(read);
  }
  list.append(item);
 }
}
async function loadNotifications(){
 const list=$("#notification-list");list.replaceChildren(element("p","muted",t("loadingNotifications")));
 try{
  const result=await api("/api/citizen/notifications");lastNotifications=result.notifications;renderNotifications(lastNotifications);
 }catch(error){lastNotifications=null;list.replaceChildren(element("p","status",translateServer(error.message)));}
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
$("#verify-email").addEventListener("click",async()=>{const button=$("#verify-email");button.disabled=true;setStatus("#verification-status","");try{const result=await api("/api/citizen/session",{method:"POST",body:"{}"});setStatus("#verification-status",result.message);if(result.verified){button.hidden=true;if(currentCitizen)currentCitizen.email_verified_at=currentCitizen.email_verified_at||new Date().toISOString();}}catch(error){setStatus("#verification-status",error.message);}finally{button.disabled=false;}});
async function checkSession(){
 // A password-reset link is a one-time recovery flow. Keep its form visible
 // even when this browser still has an authenticated session cookie.
 if(window.emailResetToken){showAuth();return;}
 try{const result=await api("/api/citizen/session");if(result.authenticated)showDashboard(result.citizen);else showAuth();}
 catch{showAuth();}
}
applyLanguage(language);
processEmailFragment().finally(checkSession);
