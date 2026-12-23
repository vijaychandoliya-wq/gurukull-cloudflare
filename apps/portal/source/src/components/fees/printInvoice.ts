/** Browser-native print/save-to-PDF, using only saved invoice data and text nodes. */
export function printInvoice(invoice:Record<string,any>,schoolName:string,currencyFormat:(value:number,currency:string)=>string) {
  const frame=document.createElement('iframe');
  frame.title='Invoice print preview';frame.style.position='fixed';frame.style.width='0';frame.style.height='0';frame.style.border='0';
  document.body.append(frame);
  const doc=frame.contentDocument,win=frame.contentWindow;
  if(!doc||!win){frame.remove();throw new Error('Print preview could not be opened.');}
  doc.title=invoice.invoiceNo;
  const style=doc.createElement('style');style.textContent='body{font:14px system-ui,sans-serif;color:#17202a;padding:32px;max-width:800px;margin:auto}h1{font-size:24px;margin-bottom:8px}dt{color:#555}dd{margin:0 0 12px}table{width:100%;border-collapse:collapse;margin:28px 0}td,th{padding:12px;text-align:left;border-bottom:1px solid #ddd}td:last-child,th:last-child{text-align:right}@page{margin:15mm}';doc.head.append(style);
  const append=(tag:string,text:string,parent:HTMLElement=doc.body)=>{const node=doc.createElement(tag);node.textContent=text;parent.append(node);return node;};
  if(schoolName)append('h1',schoolName);
  append('h2',`Invoice ${invoice.invoiceNo}`);
  const details=append('dl','');
  for(const [label,value] of [['Student',invoice.studentName],['Admission no.',invoice.admissionNo],['Class / section',invoice.className],['Due date',invoice.dueDate],['Status',invoice.status]]){append('dt',String(label),details);append('dd',String(value||'—'),details);}
  const table=append('table',''),head=append('tr','',table);append('th','Fee head',head);append('th',invoice.currency,head);
  for(const [label,value] of [[invoice.feeName,invoice.amountMinor],['Paid',invoice.paidMinor],['Concession',invoice.concessionMinor],['Balance',invoice.balanceMinor]]){const row=append('tr','',table);append('td',String(label),row);append('td',currencyFormat(Number(value),invoice.currency),row);}
  append('p','This invoice is a billing record. Payments are recorded separately in the receipt ledger.');
  let cleaned=false;const cleanup=()=>{if(!cleaned){cleaned=true;frame.remove();}};
  win.addEventListener('afterprint',cleanup,{once:true});
  requestAnimationFrame(()=>{win.focus();win.print();});
  // Some browsers omit afterprint when their print window is dismissed.
  window.setTimeout(cleanup,60000);
}
