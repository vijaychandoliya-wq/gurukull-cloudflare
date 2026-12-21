import {describe,it,expect,vi} from 'vitest';
import {Hono} from 'hono';
import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {registerFeeReminders,processFeeReminders} from '../src/fee-reminders.js';

vi.mock('../src/context.js',async original=>({...await original<typeof import('../src/context.js')>(),requireAuth:async(c:any,next:any)=>{c.set('user',{id:'boundary-admin',school_id:'boundary-school',user_type:'admin'});c.set('school',{timezone:'Asia/Kolkata',name:''});await next();}}));

describe('fee reminders with empty data, without persisted people or invoices',()=>{
 it.each(['whatsapp','email','sms'])('does not send or queue %s when no open invoices exist',async channel=>{
  const run=vi.fn(),batch=vi.fn(),fetcher=vi.spyOn(globalThis,'fetch');
  const DB={prepare:()=>{const statement={bind:(..._values:any[])=>statement,all:async()=>({success:true,results:[]}),first:async()=>null,run};return statement;},batch};
  const app=new Hono<any>();registerFeeReminders(app);
  try{const response=await app.request('/api/admin/fees/reminders',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({channel,window:'overdue'})},{DB});expect(response.status).toBe(202);expect(await response.json()).toMatchObject({data:{queued:0,open:0,skipped:0}});expect(batch).not.toHaveBeenCalled();expect(run).not.toHaveBeenCalled();expect(fetcher).not.toHaveBeenCalled();}finally{fetcher.mockRestore();}
 });
 it('serves GET /api/admin/fees/reminders and /summary with 200 on empty migrated schema without provider config',async()=>{
  const database=new DatabaseSync(':memory:'),fetcher=vi.spyOn(globalThis,'fetch');
  try{const directory=new URL('../../../migrations/',import.meta.url);for(const name of readdirSync(directory).filter(n=>n.endsWith('.sql')).sort())database.exec(readFileSync(new URL(name,directory),'utf8'));
   const makeStmt=(sql:string)=>{let values:any[]=[];const stmt={bind:(...v:any[])=>{values=v;return stmt;},all:async()=>({success:true,results:database.prepare(sql).all(...values)}),first:async()=>database.prepare(sql).get(...values)??null,run:async()=>({success:true,meta:database.prepare(sql).run(...values)})};return stmt;};
   const DB={prepare:makeStmt,batch:async(stmts:any[])=>Promise.all(stmts.map(s=>s.all()))};
   const app=new Hono<any>();registerFeeReminders(app);
   const list=await app.request('/api/admin/fees/reminders?per_page=50',{},{DB});
   expect(list.status).toBe(200);
   expect(await list.json()).toEqual({data:[],total:0,meta:{page:1,per_page:50}});
   const summary=await app.request('/api/admin/fees/reminders/summary',{},{DB});
   expect(summary.status).toBe(200);
   expect(await summary.json()).toMatchObject({data:{total:0,queued:0,processing:0,sent:0,sentLast24h:0,failed:0,skipped:0,providerNotConfigured:0,openFamilies:0,consentedFamilies:0}});
   expect(fetcher).not.toHaveBeenCalled();
  }finally{fetcher.mockRestore();database.close();}
 });
 it('runs migration and an empty dispatcher without provider calls or business seeds',async()=>{
  const database=new DatabaseSync(':memory:'),fetcher=vi.spyOn(globalThis,'fetch');
  try{const directory=new URL('../../../migrations/',import.meta.url);for(const name of readdirSync(directory).filter(n=>n.endsWith('.sql')).sort())database.exec(readFileSync(new URL(name,directory),'utf8'));
   const DB={prepare:(sql:string)=>{let values:any[]=[];const stmt={bind:(...v:any[])=>{values=v;return stmt;},all:async()=>({success:true,results:database.prepare(sql).all(...values)}),run:async()=>({success:true,meta:database.prepare(sql).run(...values)})};return stmt;}};
   expect(await processFeeReminders({DB} as any)).toEqual({sent:0,requeued:0,failed:0,notConfigured:0});expect(fetcher).not.toHaveBeenCalled();expect(database.prepare('SELECT COUNT(*) AS total FROM fee_reminders').get()).toMatchObject({total:0});
  }finally{fetcher.mockRestore();database.close();}
 });
});
