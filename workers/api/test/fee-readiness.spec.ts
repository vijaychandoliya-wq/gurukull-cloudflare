import {readFileSync,readdirSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {describe,it,expect} from 'vitest';
import {READINESS_SQL,buildReadiness} from '../src/fee-readiness.js';

const status=(r:ReturnType<typeof buildReadiness>)=>Object.fromEntries(r.steps.map(s=>[s.key,s.status]));
describe('fee readiness',()=>{
 it('reports a school with nothing configured as todo/blocked, never done',()=>{
  const r=buildReadiness({heads:0,plans:0,consent:0});
  expect(status(r)).toEqual({currency:'todo',year:'todo',numbering:'blocked',heads:'blocked',plan:'blocked'});
  expect(r.optional).toEqual({gateway:'not_connected',whatsappSender:false,consentGrants:0});
  expect(r.steps.find(s=>s.key==='numbering')!.blockedBy).toEqual(['currency','year']);
 });
 it('requires verified settings, a matching-currency policy, heads and a plan in order',()=>{
  const config={currency:'INR',verifiedAt:1};
  expect(status(buildReadiness({config,year:{id:'y',name:'2026-27'},heads:0,plans:0,consent:0}))).toMatchObject({currency:'done',year:'done',numbering:'todo',heads:'todo',plan:'blocked'});
  expect(status(buildReadiness({config,year:{id:'y',name:'x'},policy:{currency:'USD',locked:0},heads:1,plans:0,consent:0})).numbering).toBe('todo');
  expect(status(buildReadiness({config:{currency:'INR',verifiedAt:null},heads:0,plans:0,consent:0})).currency).toBe('todo');
  const ready=buildReadiness({config,year:{id:'y',name:'x'},policy:{currency:'INR',locked:1},heads:2,plans:1,gateway:{enabled:0},sender:{present:1},consent:3});
  expect(ready.steps.every(s=>s.status==='done')).toBe(true);
  expect(ready.policyLocked).toBe(true);
  expect(ready.optional).toEqual({gateway:'test_required',whatsappSender:true,consentGrants:3});
 });
 it('every readiness query compiles and returns empty results on an empty migrated schema',()=>{
  const database=new DatabaseSync(':memory:');
  try{
   const directory=new URL('../../../migrations/',import.meta.url);
   for(const name of readdirSync(directory).filter(n=>n.endsWith('.sql')).sort())database.exec(readFileSync(new URL(name,directory),'utf8'));
   const bindings:Record<string,number>={plans:2};
   for(const [key,sql] of Object.entries(READINESS_SQL)){
    const rows=database.prepare(sql).all(...Array(bindings[key]??1).fill('nonpersisting-school')) as any[];
    if(['heads','plans','consent'].includes(key))expect(rows[0].n).toBe(0);else expect(rows).toEqual([]);
   }
  }finally{database.close();}
 });
});
