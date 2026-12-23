// @vitest-environment jsdom
import {it,expect,vi} from 'vitest';
import {printFeeDemand,type FeeDemand} from './FeeDemandDrawer';

it('prints escaped saved text and respects zero-decimal school currencies',async()=>{
 const original=document.createElement.bind(document),frames:HTMLIFrameElement[]=[];
 const spy=vi.spyOn(document,'createElement').mockImplementation(((tag:string,options?:ElementCreationOptions)=>{
  const element=original(tag,options);
  if(tag==='iframe'){const frame=element as HTMLIFrameElement;frames.push(frame);Object.defineProperty(frame,'contentWindow',{get:()=>({focus(){},print(){},addEventListener(){}})});}
  return element;
 }) as typeof document.createElement);
 const unsafe='<img src=x onerror=alert(1)>',data:FeeDemand={student:{name:unsafe,admissionNo:'<b>Admission</b>',className:null,sectionName:null,yearName:null,currency:'JPY'},heads:[{invoiceNo:'<script>unsafe</script>',feeHead:unsafe,structureName:'',term:unsafe,billedMinor:1000,paidMinor:0,concessionMinor:0,balanceMinor:1000,currency:'JPY',dueOn:'2026-11-19',status:'unpaid'}],totals:{billedMinor:1000,paidMinor:0,concessionMinor:0,balanceMinor:1000},nextDue:'2026-11-19',lastReceiptNo:null};
 try{await printFeeDemand(data,unsafe);const doc=frames[0].contentDocument!;expect(doc.querySelector('img,script,b')).toBeNull();expect(doc.body.textContent).toContain(unsafe);expect(doc.body.textContent).toContain('1,000');expect(doc.body.textContent).not.toContain('10.00');}finally{spy.mockRestore();frames.forEach(f=>f.remove());}
});
