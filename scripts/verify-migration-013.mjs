// Disposable-Postgres verification for migration 013 (citizen_notifications
// admin email UPDATE grant + policy). Applies migrations 001-013 to an
// in-memory PGlite database, seeds synthetic rows, then runs the dispatcher's
// exact mark-sent/mark-failed SQL as haimechar_admin plus negative permission
// checks. Never connects to Neon or any real database; synthetic data only.
//
// Usage (PGlite is intentionally not a project dependency):
//   npm install --no-save @electric-sql/pglite
//   node scripts/verify-migration-013.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.error("Missing @electric-sql/pglite. Run: npm install --no-save @electric-sql/pglite");
  process.exit(2);
}

const repo = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const db = new PGlite();
const results = [];
const check = (name, ok, detail="") => { results.push([name, ok, detail]); console.log(`${ok?"PASS":"FAIL"} ${name} ${detail}`); };

await db.exec(`
CREATE ROLE haimechar_owner NOLOGIN;
CREATE ROLE haimechar_runtime NOLOGIN;
CREATE ROLE haimechar_admin NOLOGIN;
GRANT USAGE ON SCHEMA public TO haimechar_runtime, haimechar_admin;
`);

const migDir = path.join(repo, "db/migrations");
const files = fs.readdirSync(migDir).filter(f=>f.endsWith(".sql")).sort();
for (const f of files) {
  const sql = fs.readFileSync(path.join(migDir,f),"utf8");
  try { await db.exec(sql); console.log("applied", f); }
  catch(e){ console.log("FAILED applying", f, e.message); process.exit(2); }
}
// rerun 013 idempotency
await db.exec(fs.readFileSync(path.join(migDir,"013_citizen_notifications_admin_email_update.sql"),"utf8"));
console.log("reran 013 ok");

// seed synthetic citizen + notifications + outbox rows (as superuser)
const seed = await db.query(`
INSERT INTO public.citizen_accounts(email,password_hash,email_verified_at)
VALUES ('synthetic@example.invalid','x',now()) RETURNING id`);
const cid = seed.rows[0].id;
async function mkNotif(status='queued'){
  const r = await db.query(
    `INSERT INTO public.citizen_notifications(citizen_id,event_type,message,email_status)
     VALUES ($1,'report_status','Synthetic status update',$2) RETURNING id`,[cid,status]);
  return r.rows[0].id;
}
async function mkOutbox(notifId, status='sending', attempts=1){
  const r = await db.query(
    `INSERT INTO public.email_outbox(recipient,message_type,subject,text_body,idempotency_key,status,attempt_count)
     VALUES ('synthetic@example.invalid','report_status','Synthetic','Synthetic body',$1,$2,$3) RETURNING id`,
    [`citizen-report-status:${notifId}`,status,attempts]);
  return r.rows[0].id;
}
const nSent = await mkNotif(); const oSent = await mkOutbox(nSent);
const nFail = await mkNotif(); const oFail = await mkOutbox(nFail);
const nNeg  = await mkNotif();
const nSkip = await mkNotif('skipped');
const nDone = await mkNotif('sent');

// exact dispatcher mark-sent SQL (admin/api/_lib/email-outbox.js:82-93), params inlined
const markSent = `
WITH delivered AS (
  UPDATE public.email_outbox SET status='sent', provider_message_id='synthetic-provider-id',
    sent_at=now(), updated_at=now(), last_error_code=NULL
  WHERE id='${oSent}' AND status='sending'
  RETURNING id,idempotency_key,attempt_count
)
UPDATE public.citizen_notifications n SET email_status='sent',
  email_attempts=LEAST(20,delivered.attempt_count), emailed_at=now(),
  last_error_code=NULL
FROM delivered
WHERE n.id::text=split_part(delivered.idempotency_key,':',2)
  AND delivered.idempotency_key LIKE 'citizen-report-status:%'
RETURNING n.id, n.email_status, n.email_attempts, n.emailed_at IS NOT NULL AS has_emailed_at, n.last_error_code`;
// exact dispatcher mark-failed SQL (:100-110)
const markFailed = `
WITH failed AS (
  UPDATE public.email_outbox SET status='failed',
    next_attempt_at=now()+interval '60 seconds', last_error_code='resend_unavailable', updated_at=now()
  WHERE id='${oFail}' AND status='sending'
  RETURNING idempotency_key,attempt_count
)
UPDATE public.citizen_notifications n SET email_status='failed',
  email_attempts=LEAST(20,failed.attempt_count), last_error_code='resend_unavailable'
FROM failed
WHERE n.id::text=split_part(failed.idempotency_key,':',2)
  AND failed.idempotency_key LIKE 'citizen-report-status:%'
RETURNING n.id, n.email_status, n.email_attempts, n.last_error_code`;

async function asRole(role, sql){
  await db.exec(`SET ROLE ${role}`);
  try { return { ok:true, rows:(await db.query(sql)).rows }; }
  catch(e){ return { ok:false, code:e.code, message:e.message }; }
  finally { await db.exec(`RESET ROLE`); }
}

let r = await asRole("haimechar_admin", markSent);
check("admin mark-sent (exact dispatcher SQL)", r.ok && r.rows[0]?.email_status==="sent" && r.rows[0]?.has_emailed_at===true, JSON.stringify(r.rows||r));
r = await asRole("haimechar_admin", markFailed);
check("admin mark-failed (exact dispatcher SQL)", r.ok && r.rows[0]?.email_status==="failed" && r.rows[0]?.last_error_code==="resend_unavailable", JSON.stringify(r.rows||r));
// retry transition failed -> sent directly on notification columns
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='sent',email_attempts=2,emailed_at=now(),last_error_code=NULL WHERE id='${nFail}' RETURNING email_status`);
check("admin failed->sent retry transition", r.ok && r.rows[0]?.email_status==="sent", JSON.stringify(r.rows||r));

// negative: unrelated columns
for (const [col,expr] of [["message","'rewritten'"],["event_type","'other'"],["read_at","now()"],["next_attempt_at","now()"],["citizen_id",`'${cid}'`],["created_at","now()"]]) {
  r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET ${col}=${expr} WHERE id='${nNeg}'`);
  check(`admin cannot update ${col}`, !r.ok && r.code==="42501", `code=${r.code}`);
}
// negative: mixed allowed+unrelated in one statement
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='failed',last_error_code='x',message='rewritten' WHERE id='${nNeg}'`);
check("admin mixed allowed+unrelated rejected", !r.ok && r.code==="42501", `code=${r.code}`);
// negative: delete / insert still? insert is granted (existing), delete not
r = await asRole("haimechar_admin", `DELETE FROM public.citizen_notifications WHERE id='${nNeg}'`);
check("admin cannot DELETE", !r.ok && r.code==="42501", `code=${r.code}`);
// negative: policy - sent row cannot be rewritten (0 rows, RLS USING)
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='failed',last_error_code='x' WHERE id='${nDone}' RETURNING id`);
check("admin cannot rewrite sent row (RLS)", r.ok && r.rows.length===0, JSON.stringify(r.rows||r));
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='failed',last_error_code='x' WHERE id='${nSkip}' RETURNING id`);
check("admin cannot rewrite skipped row (RLS)", r.ok && r.rows.length===0, JSON.stringify(r.rows||r));
// negative: policy WITH CHECK - sent without emailed_at, failed without error, queued/skipped result
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='sent',last_error_code=NULL WHERE id='${nNeg}'`);
check("WITH CHECK blocks sent w/o emailed_at", !r.ok, `code=${r.code} ${r.message||""}`);
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='failed',last_error_code=NULL WHERE id='${nNeg}'`);
check("WITH CHECK blocks failed w/o error code", !r.ok, `code=${r.code}`);
r = await asRole("haimechar_admin", `UPDATE public.citizen_notifications SET email_status='skipped',last_error_code='x' WHERE id='${nNeg}'`);
check("WITH CHECK blocks skipped result", !r.ok, `code=${r.code}`);
// runtime role: has broad UPDATE by design (inbox owner) - verify unchanged, but cannot touch outbox
r = await asRole("haimechar_runtime", `SELECT count(*)::int AS c FROM public.email_outbox`);
check("runtime cannot read email_outbox", !r.ok && r.code==="42501", `code=${r.code}`);
// grant catalog: admin column privileges exactly 4 UPDATE columns, no table-level UPDATE
const grants = await db.query(`
SELECT column_name, privilege_type FROM information_schema.column_privileges
WHERE table_schema='public' AND table_name='citizen_notifications' AND grantee='haimechar_admin'
ORDER BY privilege_type, column_name`);
console.log("admin column privileges:", JSON.stringify(grants.rows));
const updCols = grants.rows.filter(x=>x.privilege_type==="UPDATE").map(x=>x.column_name).sort();
check("admin UPDATE columns exactly the 4", JSON.stringify(updCols)===JSON.stringify(["email_attempts","email_status","emailed_at","last_error_code"]), updCols.join(","));
const tbl = await db.query(`
SELECT privilege_type FROM information_schema.table_privileges
WHERE table_schema='public' AND table_name='citizen_notifications' AND grantee='haimechar_admin' ORDER BY 1`);
console.log("admin table privileges:", JSON.stringify(tbl.rows));
check("no broad table-level UPDATE for admin", !tbl.rows.some(x=>x.privilege_type==="UPDATE"));
const pol = await db.query(`SELECT polname, polcmd, pg_get_expr(polqual,polrelid) AS using_expr, pg_get_expr(polwithcheck,polrelid) AS check_expr
FROM pg_policy WHERE polrelid='public.citizen_notifications'::regclass ORDER BY polname`);
console.log("policies:", JSON.stringify(pol.rows,null,1));

const failed = results.filter(x=>!x[1]);
console.log(`\n${results.length-failed.length}/${results.length} checks passed`);
process.exit(failed.length?1:0);
