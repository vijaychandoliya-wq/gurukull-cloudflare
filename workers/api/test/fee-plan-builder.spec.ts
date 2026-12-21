import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { assignmentInput, assignmentSignature, eligibleFeesSql, feePlanInput, registerFeePlanManagement } from '../src/fee-plan-management.js';
import { invoiceFilters } from '../src/fee-management.js';

vi.mock('../src/context.js',async original=>({...await original<typeof import('../src/context.js')>(),requireAuth:async(c:any,next:any)=>{c.set('user',{id:'boundary-admin',school_id:'boundary-school',user_type:'admin'});await next();}}));
const input={name:'Plan',term:'Quarterly',classIds:['class-a','class-b'],sectionId:null,startsOn:'2026-04-01',dueOn:'2026-06-30',status:'active',items:[{feeGroupId:'tuition',amountMinor:12000,optional:false},{feeGroupId:'transport',amountMinor:7000,optional:true}]};
function schema(){const database=new DatabaseSync(':memory:');const directory=new URL('../../../migrations/',import.meta.url);for(const name of readdirSync(directory).filter(n=>n.endsWith('.sql')).sort())database.exec(readFileSync(new URL(name,directory),'utf8'));return database;}
describe('fee plan boundaries',()=>{
 it('accepts multiple classes and separate integer amounts without auto-enrolling optional heads',()=>{expect(feePlanInput.parse(input).items[1]).toEqual({feeGroupId:'transport',amountMinor:7000,optional:true});});
 it.each([{items:[]},{items:[{feeGroupId:'t',amountMinor:1.5,optional:false}]},{items:[{feeGroupId:'t',amountMinor:0,optional:false}]},{items:[{feeGroupId:'t',amountMinor:1,optional:true}]},{items:[input.items[0],input.items[0]]},{classIds:['a','a']},{sectionId:'section'},{dueOn:'2026-03-31'},{startsOn:'2026-02-30'}])('rejects invalid billing configuration %j',patch=>{expect(feePlanInput.safeParse({...input,...patch}).success).toBe(false);});
 it('requires a preview snapshot to confirm and defaults optional heads to excluded',()=>{expect(assignmentInput.parse({})).toEqual({optionalGroupIds:[]});expect(assignmentInput.required({snapshot:true}).safeParse({optionalGroupIds:[]}).success).toBe(false);});
 it('changes the roster signature when amount, student, structure or version changes',()=>{const row={studentId:'s',structureId:'f',version:1,amountMinor:100};for(const patch of [{studentId:'other'},{structureId:'other'},{version:2},{amountMinor:101}])expect(assignmentSignature([{...row,...patch}])).not.toBe(assignmentSignature([row]));});
 it('binds filters instead of interpolating user input and validates dates/status',()=>{const q="' OR 1=1 --",filter=invoiceFilters({q,classId:'class',status:'overdue',from:'2026-04-01'},'school','year');expect(filter.sql).not.toContain(q);expect(filter.values).toEqual(['school','year',`%${q}%`,`%${q}%`,`%${q}%`,'class','2026-04-01']);expect(filter.sql).toContain('fi.academic_year_id=?');expect(()=>invoiceFilters({status:'unknown'},'school','year')).toThrow();expect(()=>invoiceFilters({from:'2026-05-02',to:'2026-05-01'},'school','year')).toThrow();});
});
describe('fee plan SQL against empty migrated schema — no business records persisted',()=>{
 it('reads empty eligibility and validates plan creation binds using EXPLAIN',async()=>{
  const database=schema(), statements:{sql:string;args:any[]}[]=[];
  try{
   expect(database.prepare(eligibleFeesSql()).all('school','year','plan','plan','[]')).toEqual([]);
   const DB={prepare:(sql:string)=>{let args:any[]=[];const stmt={bind:(...values:any[])=>{args=values;return stmt;},first:async()=>{if(sql.includes('FROM academic_years a JOIN school_configuration'))return {id:'year',starts_on:'2026-04-01',ends_on:'2027-03-31',timezone:'Asia/Kolkata'};if(sql.startsWith('SELECT currency FROM school_configuration'))return {currency:'INR'};return null;},sql:()=>sql,args:()=>args};return stmt;},batch:async(writes:any[])=>{for(const stmt of writes){const sql=stmt.sql(),args=stmt.args();database.prepare('EXPLAIN '+sql).all(...args);statements.push({sql,args});}return writes.map(()=>({success:true,results:[]}));}};
   const app=new Hono<any>();registerFeePlanManagement(app);
   const response=await app.request('/api/admin/fees/plans',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':'boundary-command'},body:JSON.stringify(input)},{DB});
   expect(response.status).toBe(201);
   const insertion=statements.find(s=>s.sql.startsWith('INSERT INTO fee_structures'))!;
   expect(insertion.sql).toContain("json_extract(i.value,'$.amountMinor')");
   expect(insertion.args).toContain(JSON.stringify(input.items));
   for(const table of ['fee_plans','fee_structures','fee_invoices','students','users'])expect(database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toMatchObject({n:0});
  }finally{database.close();}
 });
 it('prepares the ordered roster guard and invoice generation with optional exclusions',()=>{
  const database=schema();try{
   const source=readFileSync(new URL('../src/fee-plan-management.ts',import.meta.url),'utf8');
   const invoice=source.match(/db\(c\)\.prepare\(`(INSERT INTO fee_invoices[\s\S]*?)`\)\.bind/)![1].replace('${eligibleFeesSql()}',eligibleFeesSql());
   expect(()=>database.prepare('EXPLAIN '+invoice).all('INV-',5,1,'INR','school','year','plan','plan','[]','school')).not.toThrow();
   expect(database.prepare(`SELECT COALESCE(group_concat(studentId||':'||structureId||':'||version||':'||amountMinor,'|'),'') AS signature FROM (${eligibleFeesSql()})`).get('school','year','plan','plan','[]')).toMatchObject({signature:''});
  }finally{database.close();}
 });
});

describe('assignment preview contract without persisted invoices',()=>{
 function readBoundary(){
  const state={rows:[{studentId:'s',structureId:'f',version:1,amountMinor:12000,studentName:'',admissionNo:'',className:'',sectionName:'',feeName:''}],currency:'INR',next:7};
  const batch=vi.fn(async()=>[]);
  const DB={prepare:(sql:string)=>{const stmt={bind:(..._args:any[])=>stmt,first:async()=>{
   if(sql.includes('FROM academic_years a JOIN school_configuration'))return {id:'year',starts_on:'2026-04-01',ends_on:'2027-03-31',timezone:'Asia/Kolkata'};
   if(sql.includes('FROM finance_policy p JOIN'))return {currency:'INR',version:1,next_invoice_number:state.next,number_width:5,invoice_prefix:'INV-'};
   if(sql.startsWith('SELECT id FROM fee_structures'))return {id:'plan'};
   if(sql.startsWith('SELECT currency FROM fee_plans'))return {currency:state.currency};
   return null;
  },all:async()=>({success:true,results:state.rows})};return stmt;},batch};
  const app=new Hono<any>();registerFeePlanManagement(app);
  const call=(kind:string,body:any)=>app.request(`/api/admin/fees/assignment/plan/${kind}`,{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':'boundary-command'},body:JSON.stringify(body)},{DB});
  return {state,batch,call};
 }
 it('returns a real preview total and the invoice number that will lock the policy',async()=>{
  const x=readBoundary(),response=await x.call('preview',{optionalGroupIds:[]});
  expect(response.status).toBe(200);expect(await response.json()).toMatchObject({data:{invoiceCount:1,studentCount:1,totalMinor:12000,invoiceSample:'INV-00007',policyWillLock:true}});expect(x.batch).not.toHaveBeenCalled();
 });
 it.each(['amount','numbering','roster'] as const)('rejects stale %s before calling the write batch',async(change)=>{
  const x=readBoundary(),preview=await (await x.call('preview',{})).json() as any;
  if(change==='amount')x.state.rows[0].amountMinor=13000;if(change==='numbering')x.state.next=8;if(change==='roster')x.state.rows=[];
  const response=await x.call('confirm',{snapshot:preview.data.snapshot,optionalGroupIds:[]});
  expect(response.status).toBe(409);expect(await response.json()).toMatchObject({error:'ASSIGNMENT_CHANGED'});expect(x.batch).not.toHaveBeenCalled();
 });
 it('blocks a saved plan after the currency changes instead of silently converting its amounts',async()=>{
  const x=readBoundary();x.state.currency='USD';const response=await x.call('preview',{});expect(response.status).toBe(409);expect(await response.json()).toMatchObject({error:'PLAN_CURRENCY_CHANGED'});expect(x.batch).not.toHaveBeenCalled();
 });
});
