// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {App} from 'antd';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {FeeLedgerPage} from './FeeLedgerPage';
import {NumberingPolicy} from '../components/fees/FeeSetupPanels';
const mocks=vi.hoisted(()=>({get:vi.fn(),post:vi.fn(),request:vi.fn()}));
vi.mock('../services/api',()=>({apiClient:mocks}));
vi.mock('../context/AuthContext',()=>({useAuth:()=>({schoolName:''})}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;
 Object.defineProperty(window,'matchMedia',{writable:true,value:()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}})});
 const computed=window.getComputedStyle.bind(window);vi.spyOn(window,'getComputedStyle').mockImplementation(element=>computed(element));
 mocks.get.mockImplementation(async(url:string)=>{
  if(url.endsWith('/readiness'))return {data:{data:{academicYear:null,currency:null,policyLocked:false,steps:[{key:'currency',status:'todo',blockedBy:[],count:null},{key:'year',status:'todo',blockedBy:[],count:null},{key:'numbering',status:'blocked',blockedBy:['currency','year'],count:null},{key:'heads',status:'blocked',blockedBy:['currency'],count:0},{key:'plan',status:'blocked',blockedBy:['numbering','heads'],count:0}],optional:{gateway:'not_connected',whatsappSender:false,consentGrants:0}}}};
  if(url.endsWith('/invoices'))return {data:{data:[],meta:{total:0}}};
  if(url.endsWith('/form-options'))return {data:{data:{currency:null,groups:[],students:[],classes:[],sections:[]}}};
  if(url.endsWith('/policy'))return {data:{data:null}};
  if(url.endsWith('/reminders/summary'))return {data:{data:{openFamilies:0,consentedFamilies:0,queued:0,sent:0,failed:0}}};
  if(url.endsWith('/gateway'))return {data:{data:{configured:false,enabled:false}}};
  if(url.endsWith('/pay-links'))return {data:{data:[],summary:{open:0,paidToday:0,expired7d:0}}};
  if(url.endsWith('/summary'))return {data:{data:{invoices:0,grossMinor:0,paidMinor:0,outstandingMinor:0,overdueInvoices:0}}};
  if(url.endsWith('/setup'))return {data:{data:{configuration:null}}};
  return {data:{data:[]}};
 });
 mocks.post.mockClear();host=document.createElement('div');document.body.append(host);root=createRoot(host);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();});
async function render(path='/fees'){await act(async()=>{root.render(<MemoryRouter initialEntries={[path]}><App><FeeLedgerPage/></App></MemoryRouter>);});}
async function click(text:string){const node=Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()===text)!;expect(node).toBeTruthy();await act(async()=>node.click());}
it('shows setup dependencies and opens inline currency setup without writing any records',async()=>{
 await render();expect(host.textContent).toContain('0 of 5 complete');expect(host.textContent).toContain('Academic year');expect(host.textContent).toContain('Required for all amounts');
 expect(host.textContent).not.toContain('Export CSV');await click('Set up currency →');expect(document.body.textContent).toContain('Set up school currency');
 expect(document.querySelector('.ant-modal input')).toBeTruthy();expect(mocks.post).not.toHaveBeenCalled();
});
it('opens the multi-head builder from the empty table and exposes currency setup',async()=>{
 await render('/fees?tab=structures');await click('Create fee structure');
 expect(document.body.textContent).toContain('Target classes');expect(document.body.textContent).toContain('Optional — select before billing');expect(document.body.textContent).toContain('Mandatory total per student');
 const save=Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.includes('Save & preview student assignment'))!;expect(save.disabled).toBe(true);
 expect(mocks.post).not.toHaveBeenCalled();
});
it('previews standard fee-head choices without creating them on open',async()=>{
 await render('/fees?tab=groups');await click('Prepare standard heads');
 expect(document.querySelector('.ant-modal')?.textContent).toContain('Select only the fee heads your school uses.');
 expect(document.querySelectorAll('.ant-modal input[type="checkbox"]').length).toBe(10);expect(mocks.post).not.toHaveBeenCalled();
});
it('keeps payment links disabled and explains gateway availability',async()=>{
 await render('/fees?tab=pay-links');expect(host.textContent).toContain('Razorpay');
 expect(Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Create payment link')?.disabled).toBe(true);
 await click('Configure payment gateway');expect(document.body.textContent).toContain('Merchant key secret');
});
it('puts consent setup above reminder history and disables sending',async()=>{
 await render('/fees?tab=reminders');const consent=host.querySelector('a[href="/whatsapp?tab=consent"]')!;expect(consent).toBeTruthy();
 expect(Array.from(host.querySelectorAll('button')).find(b=>b.textContent==='Send reminders')?.disabled).toBe(true);
 expect(host.textContent?.indexOf('Prepare parent consent')).toBeLessThan(host.textContent?.indexOf('Recent reminders')||0);
});
it('preserves prerequisite controls when operational reads require school setup',async()=>{
 const original=mocks.get.getMockImplementation()!;mocks.get.mockImplementation(async(url:string)=>{if(url.endsWith('/invoices'))throw {response:{data:{message:'Save school settings first.'}}};return original(url);});
 await render();expect(host.textContent).toContain('Save school settings first.');expect(host.textContent).toContain('0 of 5 complete');expect(host.querySelector('a[href="/settings"]')).toBeTruthy();
});
it('shows live invoice/receipt samples and locks policy inputs once invoices exist',async()=>{
 await act(async()=>root.render(<MemoryRouter><App><NumberingPolicy policy={{invoicePrefix:'INV-',receiptPrefix:'RCP-',numberWidth:5,nextInvoiceNumber:7,nextReceiptNumber:12,locked:1}} currency="INR" after={async()=>{}} setCurrency={()=>{}}/></App></MemoryRouter>));
 expect(host.textContent).toContain('INV-00007');expect(host.textContent).toContain('RCP-00012');expect(host.textContent).toContain('Numbering policy is locked');
 expect(Array.from(host.querySelectorAll('input')).every(input=>input.disabled)).toBe(true);
});
it('keeps fee heads, INR currency, and Fee Structure form usable when reminders return 503',async()=>{
 const original=mocks.get.getMockImplementation()!;
 mocks.get.mockImplementation(async(url:string)=>{
  if(url.endsWith('/reminders'))throw {response:{status:503,data:{message:'Reminders unavailable'}}};
  if(url.endsWith('/reminders/summary'))return {data:{data:{openFamilies:2,consentedFamilies:1,queued:0,sent:0,failed:0}}};
  if(url.endsWith('/groups'))return {data:{data:[{id:'g1',name:'Tuition Fee',description:'Monthly tuition'}]}};
  if(url.endsWith('/policy'))return {data:{data:{currency:'INR',invoicePrefix:'INV-',receiptPrefix:'RCP-',numberWidth:5,nextInvoiceNumber:1,nextReceiptNumber:1,locked:0,version:1}}};
  if(url.endsWith('/form-options'))return {data:{data:{currency:null,groups:[{value:'g1',label:'Tuition Fee'}],students:[],classes:[],sections:[]}}};
  return original(url);
 });
 async function clickTab(text:string){const node=Array.from(document.querySelectorAll('[role="tab"]')).find(el=>el.textContent?.trim()===text) as HTMLElement|undefined;expect(node).toBeTruthy();await act(async()=>node!.click());}
 await render('/fees?tab=groups');
 expect(host.textContent).toContain('Tuition Fee');
 expect(host.textContent).toContain('INR');
 expect(host.textContent).not.toContain('Set up currency →');
 await clickTab('Reminders');
 expect(host.textContent).toContain('Reminders unavailable');
 expect(host.textContent).toContain('1 of 2 families with open dues have recorded consent.');
 await clickTab('Fee structures');
 await click('Create fee structure');
 expect(document.body.textContent).toContain('Fee structure name');
 expect(document.body.textContent).not.toContain('Configure currency before entering amounts.');
});
