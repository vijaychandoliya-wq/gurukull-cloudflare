import {describe,it,expect,vi} from 'vitest';
import {Hono} from 'hono';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {gatewayInput,payLinkInput,registerFeePayments} from '../src/fee-payments.js';

vi.mock('../src/context.js',async original=>({...await original<typeof import('../src/context.js')>(),requireAuth:async(c:any,next:any)=>{c.set('user',{id:'boundary-admin',school_id:'boundary-school',user_type:'admin'});await next();}}));
const id='00000000-0000-4000-8000-000000000001',secret='boundary-secret-kept-only-in-memory';
async function signature(raw:string){const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(raw)))).map(v=>v.toString(16).padStart(2,'0')).join('');}
function boundary(){
 const database=new DatabaseSync(':memory:'),directory=new URL('../../../migrations/',import.meta.url);
 for(const name of readdirSync(directory).filter(n=>n.endsWith('.sql')).sort())database.exec(readFileSync(new URL(name,directory),'utf8'));
 const state={status:'pending',total:12000,invoiceCount:1},writes:{sql:string;values:any[]}[]=[];
 const DB={prepare:(sql:string)=>{let values:any[]=[];const stmt={sql,values:()=>values,bind:(...v:any[])=>{values=v;return stmt;},first:async()=>{
  database.prepare('EXPLAIN '+sql).all(...values);
  if(sql.startsWith('SELECT id FROM fee_payment_intents WHERE provider_ref'))return {id};
  if(sql.includes('i.school_id AS schoolId'))return {id,schoolId:'boundary-school',studentId:'student',status:state.status,amountPaise:12000,currency:'INR',providerRef:'plink_boundary',createdBy:'boundary-admin',secret,enabled:true,leaseUntil:null};
  if(sql.startsWith("UPDATE fee_payment_intents SET status='processing'"))return {id};
  if(sql.startsWith('SELECT receipt_prefix'))return {receipt_prefix:'RCP-',number_width:5,next_receipt_number:7,version:1};
  if(sql.startsWith('SELECT timezone'))return {timezone:'Asia/Kolkata'};
  return null;
 },all:async()=>{database.prepare('EXPLAIN '+sql).all(...values);return {success:true,results:Array.from({length:state.invoiceCount},(_,i)=>({invoiceId:'invoice'+i,version:1,yearId:'year',studentId:'student',currency:'INR',balance:state.total/state.invoiceCount}))};},run:async()=>{database.prepare('EXPLAIN '+sql).all(...values);writes.push({sql,values});return {success:true,meta:{changes:1}};}};return stmt;},batch:vi.fn(async(statements:any[])=>{for(const stmt of statements){database.prepare('EXPLAIN '+stmt.sql).all(...stmt.values());writes.push({sql:stmt.sql,values:stmt.values()});}return statements.map(()=>({success:true}));})};
 const app=new Hono<any>();registerFeePayments(app);
 const call=async(payload:any,sig?:string)=>{const raw=JSON.stringify(payload);return app.request('/api/pay/webhook/razorpay',{method:'POST',headers:{'Content-Type':'application/json','x-razorpay-signature':sig??await signature(raw)},body:raw},{DB});};
 return {database,state,DB,writes,call};
}
const payload={event:'payment_link.paid',payload:{payment_link:{entity:{id:'plink_boundary',reference_id:id,amount_paid:12000,currency:'INR',status:'paid'}},payment:{entity:{id:'pay_boundary',amount:12000,currency:'INR',method:'upi',status:'captured'}}}};
describe('payment boundaries without persisted school records or provider calls',()=>{
 it('requires real credentials, unique invoices and a selection within D1 bind limits',()=>{expect(gatewayInput.safeParse({merchantId:'',merchantKey:'',webhookSecret:'short'}).success).toBe(false);expect(payLinkInput.safeParse({studentId:'s',invoiceIds:['invoice0000000001','invoice0000000001']}).success).toBe(false);expect(payLinkInput.safeParse({studentId:'s',invoiceIds:Array.from({length:41},(_,i)=>'invoice000000000'+i)}).success).toBe(false);});
 it('validates the real webhook shape and atomically guards numbering/leases before ledger confirmation',async()=>{
  const x=boundary(),fetcher=vi.spyOn(globalThis,'fetch');try{const response=await x.call(payload);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({ok:true,receiptNo:'RCP-00007',ledgerEntries:1});expect(x.DB.batch).toHaveBeenCalledOnce();expect(x.writes.some(s=>s.sql.includes('next_receipt_number=?'))).toBe(true);expect(fetcher).not.toHaveBeenCalled();for(const table of ['fee_invoices','fee_ledger_entries','fee_payment_intents','students'])expect(x.database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toMatchObject({n:0});}finally{fetcher.mockRestore();x.database.close();}
 });
 it('keeps allocation references unique when one provider capture pays multiple invoices',async()=>{const x=boundary();x.state.invoiceCount=2;try{const response=await x.call(payload);expect(response.status).toBe(200);expect(await response.json()).toMatchObject({ok:true,ledgerEntries:2});const allocations=x.writes.filter(s=>s.sql.includes('INSERT INTO fee_ledger_entries'));expect(allocations.map(s=>s.values[9])).toEqual(['pay_boundary:invoice0','pay_boundary:invoice1']);}finally{x.database.close();}});
 it('rejects an invalid signature without ledger writes',async()=>{const x=boundary();try{expect((await x.call(payload,'invalid')).status).toBe(401);expect(x.DB.batch).not.toHaveBeenCalled();expect(x.writes).toEqual([]);}finally{x.database.close();}});
 it('ignores a replay of an already recorded capture',async()=>{const x=boundary();x.state.status='paid';try{expect(await (await x.call(payload)).json()).toMatchObject({ok:true,noop:'already_recorded'});expect(x.DB.batch).not.toHaveBeenCalled();}finally{x.database.close();}});
 it('refuses a balance changed by an offline collection',async()=>{const x=boundary();x.state.total=11000;try{expect(await (await x.call(payload)).json()).toMatchObject({error:'BALANCE_CHANGED'});expect(x.DB.batch).not.toHaveBeenCalled();}finally{x.database.close();}});
 it('does not confirm a payment for a different currency',async()=>{const x=boundary();try{expect((await x.call({...payload,payload:{...payload.payload,payment:{entity:{...payload.payload.payment.entity,currency:'USD'}}}})).status).toBe(422);expect(x.DB.batch).not.toHaveBeenCalled();expect(x.writes).toEqual([]);}finally{x.database.close();}});
});
