import { z } from 'zod';
import type { Hono } from 'hono';
import { db, readBody, requireAuth, requireRole, type ApiContext, type AppEnv } from './context.js';
import { digest, fail } from './security.js';
import { audit, cleanupGuards, command, commandReplay, dateInput, guard, nullableText, parse, requiredText } from './management-common.js';
import { dateInYear, workflowYear, workflowYearGuard } from './workflow-common.js';

export const feePlanInput = z.object({
  name: requiredText(120), term: requiredText(80), classIds: z.array(requiredText(100)).max(50),
  sectionId: nullableText(100), startsOn: dateInput, dueOn: dateInput,
  status: z.enum(['active', 'inactive']),
  items: z.array(z.object({ feeGroupId: requiredText(100), amountMinor: z.number().int().positive().max(1_000_000_000_000), optional: z.boolean() }).strict()).min(1).max(20),
}).strict().superRefine((v, ctx) => {
  if (v.dueOn < v.startsOn) ctx.addIssue({ code: 'custom', path: ['dueOn'], message: 'Due date must follow the start date.' });
  if (v.sectionId && v.classIds.length !== 1) ctx.addIssue({ code: 'custom', path: ['sectionId'], message: 'Select one class before selecting a section.' });
  if (new Set(v.classIds).size !== v.classIds.length) ctx.addIssue({ code: 'custom', path: ['classIds'], message: 'Classes must be unique.' });
  if (new Set(v.items.map(i => i.feeGroupId)).size !== v.items.length) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Use each fee head once.' });
  if (v.items.every(i => i.optional)) ctx.addIssue({ code: 'custom', path: ['items'], message: 'Include at least one mandatory fee head.' });
});
export const assignmentInput = z.object({ optionalGroupIds: z.array(requiredText(100)).max(20).default([]), snapshot: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();

// One ordered source is used for both the preview and the atomic INSERT...SELECT.
export function eligibleFeesSql() { return `SELECT s.id AS studentId,f.id AS structureId,f.version,f.amount_paise AS amountMinor,u.full_name AS studentName,s.admission_no AS admissionNo,c.name AS className,sn.name AS sectionName,g.name AS feeName
 FROM fee_structures f JOIN students s ON s.school_id=f.school_id AND s.academic_year_id=f.academic_year_id
 JOIN users u ON u.id=s.user_id AND u.school_id=s.school_id
 JOIN fee_groups g ON g.id=f.fee_group_id AND g.school_id=f.school_id AND g.archived_at IS NULL AND g.name<>'Migration & Arrears'
 LEFT JOIN classes c ON c.id=s.class_id AND c.school_id=s.school_id LEFT JOIN sections sn ON sn.id=s.section_id AND sn.school_id=s.school_id
 WHERE f.school_id=? AND f.academic_year_id=? AND (f.plan_id=? OR (f.plan_id IS NULL AND f.id=?))
 AND f.archived_at IS NULL AND f.status='active' AND s.status='active' AND u.status='active'
 AND (f.class_id IS NULL OR f.class_id=s.class_id) AND (f.section_id IS NULL OR f.section_id=s.section_id)
 AND (f.is_optional=0 OR f.fee_group_id IN (SELECT value FROM json_each(?)))
 AND NOT EXISTS(SELECT 1 FROM fee_invoices i WHERE i.school_id=f.school_id AND i.student_id=s.id AND i.status!='cancelled' AND (i.structure_id=f.id OR (i.structure_id IS NULL AND i.academic_year_id=f.academic_year_id AND i.fee_group_id=f.fee_group_id AND i.due_on=f.due_on)))
 ORDER BY s.id,f.id LIMIT 5001`; }
type Eligible = { studentId: string; structureId: string; version: number; amountMinor: number; studentName: string; admissionNo: string; className: string; sectionName: string; feeName: string };
const signatureSql = `SELECT COALESCE(group_concat(studentId||':'||structureId||':'||version||':'||amountMinor,'|'),'') FROM (${eligibleFeesSql()})`;
export function assignmentSignature(rows: Pick<Eligible, 'studentId'|'structureId'|'version'|'amountMinor'>[]) { return rows.map(r => `${r.studentId}:${r.structureId}:${r.version}:${r.amountMinor}`).join('|'); }
async function assignment(c: ApiContext, id: string, optionalGroupIds: string[]) {
  const u = requireRole(c, 'admin'), year = await workflowYear(c);
  const policy = await db(c).prepare(`SELECT p.* FROM finance_policy p JOIN school_configuration cfg ON cfg.school_id=p.school_id AND cfg.currency=p.currency WHERE p.school_id=? AND p.academic_year_id=?`).bind(u.school_id, year.id).first<any>();
  if (!policy) fail(409, 'ACTUAL_FINANCE_POLICY_REQUIRED', 'Save the numbering policy before previewing assignment.');
  const structure = await db(c).prepare(`SELECT id FROM fee_structures WHERE school_id=? AND academic_year_id=? AND (plan_id=? OR (plan_id IS NULL AND id=?)) AND archived_at IS NULL LIMIT 1`).bind(u.school_id, year.id, id, id).first();
  if (!structure) fail(404, 'FEE_STRUCTURE_NOT_FOUND');
  const plan=await db(c).prepare('SELECT currency FROM fee_plans WHERE school_id=? AND id=? AND archived_at IS NULL').bind(u.school_id,id).first<{currency:string}>();
  if(plan&&plan.currency!==policy.currency)fail(409,'PLAN_CURRENCY_CHANGED','The school currency changed after this plan was saved. Create a new plan in the current currency.');
  const binds = [u.school_id, year.id, id, id, JSON.stringify([...new Set(optionalGroupIds)].sort())];
  const result = await db(c).prepare(eligibleFeesSql()).bind(...binds).all<Eligible>();
  if (!result.success) fail(503, 'FEES_READ_FAILED');
  if (result.results.length > 5000) fail(422, 'ASSIGNMENT_TOO_LARGE', 'This assignment exceeds 5,000 fee-head invoices. Create smaller class-scoped plans.');
  const rows = result.results, signature = assignmentSignature(rows);
  const snapshot = await digest(JSON.stringify([u.school_id, year.id, id, binds[4], signature, policy.version, policy.next_invoice_number, policy.currency]));
  return { u, year, policy, rows, binds, signature, snapshot };
}
export function registerFeePlanManagement(app: Hono<AppEnv>) {
  app.get('/api/admin/fees/plans', requireAuth, async c => {
    const u = requireRole(c, 'admin'), year = await workflowYear(c);
    const result = await db(c).prepare(`SELECT p.*,p.starts_on AS startsOn,p.due_on AS dueOn,
      (SELECT COUNT(DISTINCT i.student_id) FROM fee_invoices i JOIN fee_structures f ON f.id=i.structure_id AND f.school_id=i.school_id WHERE f.plan_id=p.id AND i.school_id=p.school_id) AS assignedStudents
      FROM fee_plans p WHERE p.school_id=? AND p.academic_year_id=? AND p.archived_at IS NULL ORDER BY p.created_at DESC`).bind(u.school_id, year.id).all<any>();
    const items = await db(c).prepare(`SELECT f.plan_id AS planId,f.fee_group_id AS feeGroupId,g.name AS feeGroupName,f.amount_paise AS amountMinor,f.is_optional AS optional,f.class_id AS classId,c.name AS className,f.section_id AS sectionId,sn.name AS sectionName FROM fee_structures f JOIN fee_groups g ON g.id=f.fee_group_id AND g.school_id=f.school_id LEFT JOIN classes c ON c.id=f.class_id AND c.school_id=f.school_id LEFT JOIN sections sn ON sn.id=f.section_id AND sn.school_id=f.school_id WHERE f.school_id=? AND f.academic_year_id=? AND f.plan_id IS NOT NULL AND f.archived_at IS NULL`).bind(u.school_id, year.id).all<any>();
    if (!result.success || !items.success) fail(503, 'FEES_READ_FAILED');
    return c.json({ data: result.results.map(p => ({ ...p, items: items.results.filter(i => i.planId === p.id) })) });
  });
  app.put('/api/admin/fees/plans/:id/status', requireAuth, async c => {
    const u=requireRole(c,'admin'), id=c.req.param('id')!, v=parse(z.object({version:z.number().int().positive(),status:z.enum(['active','inactive','archived'])}).strict(),await readBody(c)),year=await workflowYear(c),g=crypto.randomUUID();
    return c.json(await command(c,'fee_plan.status',{id,...v},()=>[
      workflowYearGuard(c,year.id,g),
      guard(c,'EXISTS(SELECT 1 FROM fee_plans WHERE id=? AND school_id=? AND academic_year_id=? AND version=? AND archived_at IS NULL)',[id,u.school_id,year.id,v.version],g+'-version'),
      db(c).prepare('UPDATE fee_plans SET status=?,version=version+1,archived_at=? WHERE id=? AND school_id=?').bind(v.status==='active'?'active':'inactive',v.status==='archived'?Math.floor(Date.now()/1000):null,id,u.school_id),
      db(c).prepare('UPDATE fee_structures SET status=?,version=version+1,archived_at=?,updated_by=?,updated_at=unixepoch() WHERE plan_id=? AND school_id=?').bind(v.status==='active'?'active':'inactive',v.status==='archived'?Math.floor(Date.now()/1000):null,u.id,id,u.school_id),
      audit(c,v.status,'fee_plan',id),cleanupGuards(c,g),cleanupGuards(c,g+'-version')
    ],{message:'Fee structure status updated. Issued invoices are unchanged.'}));
  });
  app.post('/api/admin/fees/plans', requireAuth, async c => {
    const u = requireRole(c, 'admin'), v = parse(feePlanInput, await readBody(c)), year = await workflowYear(c);
    dateInYear(v.startsOn, year); dateInYear(v.dueOn, year);
    const cfg=await db(c).prepare('SELECT currency FROM school_configuration WHERE school_id=? AND configuration_verified_at IS NOT NULL').bind(u.school_id).first<{currency:string}>();
    if(!cfg?.currency)fail(409,'SCHOOL_SETUP_REQUIRED');
    const id = crypto.randomUUID(), g = crypto.randomUUID();
    const classes = JSON.stringify(v.classIds.length ? v.classIds : [null]), items = JSON.stringify(v.items);
    return c.json(await command(c, 'fee_plan.create', v, () => [
      workflowYearGuard(c, year.id, g),
      guard(c, `EXISTS(SELECT 1 FROM school_configuration WHERE school_id=? AND currency=? AND configuration_verified_at IS NOT NULL)
        AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE NOT EXISTS(SELECT 1 FROM fee_groups WHERE id=json_extract(j.value,'$.feeGroupId') AND school_id=? AND archived_at IS NULL))
        AND NOT EXISTS(SELECT 1 FROM json_each(?) j WHERE j.value IS NOT NULL AND NOT EXISTS(SELECT 1 FROM classes WHERE id=j.value AND school_id=?))`, [u.school_id, cfg.currency, items, u.school_id, classes, u.school_id], g+'-relations'),
      db(c).prepare(`INSERT INTO fee_plans(id,school_id,academic_year_id,name,term,currency,starts_on,due_on,status,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,unixepoch())`).bind(id,u.school_id,year.id,v.name,v.term,cfg.currency,v.startsOn,v.dueOn,v.status,u.id),
      db(c).prepare(`INSERT INTO fee_structures(id,school_id,academic_year_id,fee_group_id,class_id,section_id,name,term,amount_paise,starts_on,due_on,status,created_by,updated_by,created_at,updated_at,plan_id,is_optional)
        SELECT lower(hex(randomblob(16))),?,?,json_extract(i.value,'$.feeGroupId'),cl.value,?,?,?,json_extract(i.value,'$.amountMinor'),?,?,?,?,?,unixepoch(),unixepoch(),?,json_extract(i.value,'$.optional') FROM json_each(?) i CROSS JOIN json_each(?) cl`).bind(u.school_id,year.id,v.sectionId,v.name,v.term,v.startsOn,v.dueOn,v.status,u.id,u.id,id,items,classes),
      audit(c,'create','fee_plan',id),cleanupGuards(c,g),cleanupGuards(c,g+'-relations'),
    ], { message: 'Fee structure saved. Review student assignment before issuing invoices.', data: { id, kind: 'plan' } }), 201);
  });
  app.post('/api/admin/fees/assignment/:id/preview', requireAuth, async c => {
    const v = parse(assignmentInput, await readBody(c)), x = await assignment(c, c.req.param('id')!, v.optionalGroupIds);
    const studentIds = [...new Set(x.rows.map(r => r.studentId))];
    return c.json({ data: { snapshot: x.snapshot, currency: x.policy.currency, invoiceCount: x.rows.length, studentCount: studentIds.length,
      totalMinor: x.rows.reduce((n,r) => n+r.amountMinor,0), students: x.rows,
      invoiceSample: x.policy.invoice_prefix+String(x.policy.next_invoice_number).padStart(x.policy.number_width,'0'),
      policyWillLock: !(await db(c).prepare('SELECT id FROM fee_invoices WHERE school_id=? AND academic_year_id=? LIMIT 1').bind(x.u.school_id,x.year.id).first()) } });
  });
  app.post('/api/admin/fees/assignment/:id/confirm', requireAuth, async c => {
    const u = requireRole(c,'admin'), id = c.req.param('id')!, v = parse(assignmentInput.required({ snapshot: true }), await readBody(c));
    const input = { id,...v };
    const replay = await commandReplay(c,'fee_assignment.confirm',input); if (replay) return c.json(replay);
    const x = await assignment(c,id,v.optionalGroupIds);
    if (x.snapshot !== v.snapshot) fail(409,'ASSIGNMENT_CHANGED','The roster, structure or numbering changed. Preview the assignment again.');
    if (!x.rows.length) fail(409,'NO_ELIGIBLE_STUDENTS','No new eligible students match this structure.');
    const g = crypto.randomUUID();
    return c.json(await command(c,'fee_assignment.confirm',input,()=>[
      workflowYearGuard(c,x.year.id,g),
      guard(c,`EXISTS(SELECT 1 FROM finance_policy p JOIN school_configuration cfg ON cfg.school_id=p.school_id AND cfg.currency=p.currency WHERE p.school_id=? AND p.academic_year_id=? AND p.version=? AND p.next_invoice_number=?)`,[u.school_id,x.year.id,x.policy.version,x.policy.next_invoice_number],g+'-policy'),
      guard(c,`(${signatureSql})=?`,[...x.binds,x.signature],g+'-roster'),
      db(c).prepare(`INSERT INTO fee_invoices(id,school_id,student_id,fee_group_id,structure_id,invoice_no,amount_paise,due_date,due_on,currency,academic_year_id,created_at,updated_at)
        SELECT lower(hex(randomblob(16))),f.school_id,e.studentId,f.fee_group_id,f.id,?||printf('%0*d',?,?+ROW_NUMBER() OVER(ORDER BY e.studentId,e.structureId)-1),e.amountMinor,unixepoch(f.due_on),f.due_on,?,f.academic_year_id,unixepoch(),unixepoch()
        FROM (${eligibleFeesSql()}) e JOIN fee_structures f ON f.id=e.structureId AND f.school_id=?`).bind(x.policy.invoice_prefix,x.policy.number_width,x.policy.next_invoice_number,x.policy.currency,...x.binds,u.school_id),
      db(c).prepare('UPDATE finance_policy SET next_invoice_number=next_invoice_number+? WHERE school_id=? AND academic_year_id=?').bind(x.rows.length,u.school_id,x.year.id),
      audit(c,'assign','fee_structure',id),cleanupGuards(c,g),cleanupGuards(c,g+'-policy'),cleanupGuards(c,g+'-roster'),
    ],{ message: `${x.rows.length} invoices issued to ${new Set(x.rows.map(r=>r.studentId)).size} students.`, data: { assigned:x.rows.length } }),201);
  });
}
