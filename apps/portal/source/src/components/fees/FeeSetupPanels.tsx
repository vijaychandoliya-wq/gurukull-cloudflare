import React, { useRef, useState } from 'react';
import { Alert, App, Button, Checkbox, DatePicker, Divider, Flex, Form, Input, InputNumber, Modal, Select, Space, Tag, Typography } from 'antd';
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { apiClient } from '../../services/api';
import { MoneyInput, useDirtyForm } from '../portal/UX';
import { money } from '../../ux/format';

export const STANDARD_HEADS = ['Tuition Fee','Admission Fee','Exam Fee','Transport Fee','Hostel Fee','Annual Charges','Library Fee','Laboratory Fee','Extracurricular Fee','Miscellaneous Fee'];
const required = [{ required: true, message: 'Complete this field.' }];
export function CurrencySetup({ after, close }: { after: () => Promise<void>; close: () => void }) {
  const [form] = Form.useForm(), [error,setError] = useState(''), [ready,setReady] = useState(false), [busy,setBusy] = useState(false);
  const [dirty,setDirty] = useState(false), guardClose = useDirtyForm(dirty), key = useRef(crypto.randomUUID());
  React.useEffect(() => { let live = true; apiClient.get('/api/admin/setup').then(r => { if(live) { form.setFieldsValue(r.data.data.configuration || {}); setReady(true); } }).catch(() => {if(live)setError('School settings could not be loaded. Close and try again.');}); return()=>{live=false;}; },[form]);
  return <Modal open title="Set up school currency" footer={null} onCancel={()=>!busy&&guardClose(close)}>
    <Typography.Paragraph type="secondary">Use the school’s actual settings. These apply across the school, including fees.</Typography.Paragraph>
    {error&&<Alert type="error" showIcon message={error}/>}
    <Form form={form} layout="vertical" disabled={!ready||busy} onValuesChange={()=>{setDirty(true);key.current=crypto.randomUUID();}} onFinish={async values=>{setBusy(true);try{await apiClient.put('/api/admin/school/configuration',values,{headers:{'Idempotency-Key':key.current}});setDirty(false);await after();close();}catch(e:any){setError(e.response?.data?.message||'Settings could not be saved.');}finally{setBusy(false);}}}>
      <Form.Item name="currency" label="School currency" rules={required}><Select showSearch options={['INR','USD','EUR','GBP','AUD','CAD','NZD','JPY','AED','SGD','ZAR'].map(value=>({value,label:value==='INR'?'INR — Indian Rupee (₹)':value}))}/></Form.Item>
      <Form.Item name="timezone" label="School timezone" rules={required}><Select showSearch options={Array.from(new Set(['Asia/Kolkata',...((Intl as any).supportedValuesOf?.('timeZone')||[])])).map(value=>({value,label:value}))}/></Form.Item>
      <Form.Item name="address" label="School address" rules={required}><Input.TextArea maxLength={500}/></Form.Item>
      <Button type="primary" htmlType="submit" loading={busy}>Save school settings</Button>
    </Form>
  </Modal>;
}
export function StandardHeads({ after, close }: { after:()=>Promise<void>; close:()=>void }) {
  const [selected,setSelected]=useState(['Tuition Fee','Admission Fee','Exam Fee','Transport Fee','Library Fee']);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),key=useRef(crypto.randomUUID());
  return <Modal open title="Prepare standard fee heads" okText={`Save ${selected.length} fee heads`} okButtonProps={{disabled:!selected.length}} confirmLoading={busy} onCancel={()=>!busy&&close()} onOk={async()=>{setBusy(true);try{await apiClient.post('/api/admin/fees/default-groups',{groups:selected},{headers:{'Idempotency-Key':key.current}});await after();close();}catch(e:any){setError(e.response?.data?.message||'Fee heads could not be saved.');}finally{setBusy(false);}}}>
    <Typography.Paragraph>Select only the fee heads your school uses. Existing heads will be kept.</Typography.Paragraph>{error&&<Alert type="error" message={error}/>}
    <Checkbox.Group value={selected} onChange={v=>{setSelected(v as string[]);key.current=crypto.randomUUID();}}><Space direction="vertical">{STANDARD_HEADS.map(name=><Checkbox key={name} value={name}>{name}</Checkbox>)}</Space></Checkbox.Group>
  </Modal>;
}
export function NumberingPolicy({ policy, currency, after, setCurrency }: { policy:any; currency?:string; after:()=>Promise<void>; setCurrency:()=>void }) {
  const [form]=Form.useForm(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const values=Form.useWatch([],form)||policy||{}, {modal}=App.useApp(), key=useRef(crypto.randomUUID());
  const sample=(prefix:string,num:number)=>`${prefix||'…'}${String(num||1).padStart(Math.min(12,Math.max(1,values.numberWidth||5)),'0')}`;
  const invoice=sample(values.invoicePrefix,values.nextInvoiceNumber),receipt=sample(values.receiptPrefix,values.nextReceiptNumber);
  return <>
    <Alert showIcon type={policy?.locked?'warning':'info'} message={policy?.locked?'Numbering policy is locked':'Review the school’s numbering convention'} description={policy?.locked?'Invoices have already been issued for this year. The numbering policy cannot be changed.':'Saving prepares the policy. Issuing the first invoice permanently locks it for this academic year.'}/>
    {!currency&&<Alert type="warning" message={<Button type="link" onClick={setCurrency}>Set currency now →</Button>}/>}{error&&<Alert type="error" message={error}/>}
    <Form form={form} layout="vertical" initialValues={policy||{numberWidth:5,nextInvoiceNumber:1,nextReceiptNumber:1}} disabled={!!policy?.locked||!currency||busy} onValuesChange={()=>{key.current=crypto.randomUUID();}} onFinish={v=>modal.confirm({title:'Save this numbering policy?',content:<><Typography.Paragraph>Invoice: <strong>{invoice}</strong><br/>Receipt: <strong>{receipt}</strong></Typography.Paragraph><Typography.Paragraph>The first issued invoice locks these conventions for this year. Confirm the next unused numbers against existing school records.</Typography.Paragraph></>,okText:'Save numbering policy',onOk:async()=>{setBusy(true);try{await apiClient.put('/api/admin/fees/policy',{...v,version:policy?.version||0},{headers:{'Idempotency-Key':key.current}});await after();}catch(e:any){setError(e.response?.data?.message||'Numbering policy could not be saved.');throw e;}finally{setBusy(false);}}})}>
      <Form.Item name="invoicePrefix" label="Invoice prefix" rules={required}><Input maxLength={30} placeholder="e.g. INV/26-27/"/></Form.Item>
      <Form.Item name="receiptPrefix" label="Receipt prefix" rules={required}><Input maxLength={30} placeholder="e.g. RCP/26-27/"/></Form.Item>
      <Form.Item name="numberWidth" label="Number width" rules={required}><InputNumber min={1} max={12} precision={0}/></Form.Item>
      <Flex gap={16} wrap><Form.Item name="nextInvoiceNumber" label="Next unused invoice number" rules={required}><InputNumber min={1} max={999999999999} precision={0}/></Form.Item><Form.Item name="nextReceiptNumber" label="Next unused receipt number" rules={required}><InputNumber min={1} max={999999999999} precision={0}/></Form.Item></Flex>
      <Space wrap className="gk-fee-number-preview"><Typography.Text type="secondary">Live preview</Typography.Text><Tag>{invoice}</Tag><Tag>{receipt}</Tag></Space><Divider/>
      {!policy?.locked&&<Button type="primary" htmlType="submit" loading={busy}>Save numbering policy</Button>}
    </Form>
  </>;
}
export function FeeStructureBuilder({ options, after, onSaved, setCurrency }: { options:any; after:()=>Promise<void>; onSaved:(plan:any,preview:boolean)=>void; setCurrency:()=>void }) {
  const [form]=Form.useForm(),[error,setError]=useState(''),[busy,setBusy]=useState(false), key=useRef(crypto.randomUUID());
  const status=Form.useWatch('status',form);
  const items=Form.useWatch('items',form)||[],classIds=Form.useWatch('classIds',form)||[];
  const mandatory=items.filter((i:any)=>!i?.optional).reduce((n:number,i:any)=>n+(i?.amountMinor||0),0), optional=items.filter((i:any)=>i?.optional).reduce((n:number,i:any)=>n+(i?.amountMinor||0),0);
  const sections=(options.sections||[]).filter((s:any)=>classIds.length===1&&s.classId===classIds[0]);
  const save=async(preview:boolean)=>{try{const v=await form.validateFields();if(new Set(v.items.map((i:any)=>i.feeGroupId)).size!==v.items.length){setError('Use each fee head only once.');return;}setBusy(true);const body={...v,sectionId:v.sectionId||null,startsOn:v.startsOn.format('YYYY-MM-DD'),dueOn:v.dueOn.format('YYYY-MM-DD'),items:v.items.map((i:any)=>({...i,optional:!!i.optional}))};const r=await apiClient.post('/api/admin/fees/plans',body,{headers:{'Idempotency-Key':key.current}});key.current=crypto.randomUUID();await after();onSaved({...r.data.data,name:v.name,items:body.items},preview);}catch(e:any){if(!e.errorFields)setError(e.response?.data?.message||'Fee structure could not be saved.');}finally{setBusy(false);}};
  const groupClasses=(range:number[]) => (options.classes||[]).filter((c:any)=>range.includes(Number(c.label.match(/(?:class|grade|std\.?)[\s-]*(\d+)/i)?.[1]||c.label.match(/^\s*(\d+)\s*$/)?.[1]))).map((c:any)=>c.value);
  return <>
    {error&&<Alert type="error" showIcon message={error}/>}
    {!options.currency&&<Alert type="warning" message="Configure currency before entering amounts." action={<Button onClick={setCurrency}>Set currency now</Button>}/>}
    <Form form={form} layout="vertical" disabled={busy} initialValues={{classIds:[],status:'active',items:[{optional:false}]}} onValuesChange={changed=>{key.current=crypto.randomUUID();if(changed.classIds)form.setFieldValue('sectionId',undefined);}}>
      <Form.Item name="name" label="Fee structure name" rules={required}><Input placeholder="e.g. Primary Wing — Term 1" maxLength={120}/></Form.Item>
      <Form.Item name="term" label="Billing frequency / term" rules={required}><Input maxLength={80} placeholder="Monthly, Quarterly, Annual or the school’s term"/></Form.Item>
      <Form.Item name="classIds" label="Target classes" extra="Leave empty to apply to all classes."><Select mode="multiple" allowClear options={options.classes||[]} placeholder="All classes"/></Form.Item>
      <Space wrap size="small" style={{marginBottom:16}}><Button size="small" onClick={()=>{form.setFieldsValue({classIds:[],sectionId:undefined});key.current=crypto.randomUUID();}}>All classes</Button>{[['Pre-primary',[]],['Primary (1–5)',[1,2,3,4,5]],['Middle (6–8)',[6,7,8]],['Secondary (9–12)',[9,10,11,12]]].map(([label,range])=>{const ids=label==='Pre-primary'?(options.classes||[]).filter((c:any)=>/nursery|lkg|ukg|pre[ -]?primary|kindergarten/i.test(c.label)).map((c:any)=>c.value):groupClasses(range as number[]);return <Button size="small" key={String(label)} disabled={!ids.length} onClick={()=>{form.setFieldsValue({classIds:ids,sectionId:undefined});key.current=crypto.randomUUID();}}>{label as string}</Button>;})}</Space>
      <Form.Item name="sectionId" label="Section" extra={classIds.length!==1?'Select exactly one class to choose a section.':'Leave empty for all sections.'}><Select disabled={classIds.length!==1} allowClear placeholder="All sections" options={sections}/></Form.Item>
      <Flex gap={16} wrap><Form.Item name="startsOn" label="Start date" rules={required}><DatePicker/></Form.Item><Form.Item name="dueOn" label="Due date" dependencies={['startsOn']} rules={[...required,({getFieldValue})=>({validator:(_,v)=>!v||!getFieldValue('startsOn')||!v.isBefore(getFieldValue('startsOn'),'day')?Promise.resolve():Promise.reject(new Error('Due date must follow the start date.'))})]}><DatePicker/></Form.Item></Flex>
      <Form.Item name="status" label="Status" rules={required}><Select options={[{value:'active',label:'Active'},{value:'inactive',label:'Draft'}]}/></Form.Item>
      <Divider orientation="left">Fee heads & amounts</Divider>
      <Form.List name="items" rules={[{validator:async(_,v)=>{if(!v?.length)throw new Error('Add at least one fee head.');if(v.every((i:any)=>i?.optional))throw new Error('Include at least one mandatory fee head.');}}]}>{(fields,{add,remove},{errors})=><>
        {fields.map(({key:rowKey,name,...rest})=><div className="gk-fee-line-item" key={rowKey}>
          <Form.Item {...rest} name={[name,'feeGroupId']} label={`Fee head ${name+1}`} rules={required}><Select showSearch optionFilterProp="label" options={options.groups||[]}/></Form.Item>
          <Form.Item {...rest} name={[name,'amountMinor']} label="Amount" rules={required}><MoneyInput onSetupCurrency={setCurrency} currency={options.currency} min={1} max={1000000000000}/></Form.Item>
          <Flex justify="space-between"><Form.Item {...rest} name={[name,'optional']} valuePropName="checked"><Checkbox>Optional — select before billing</Checkbox></Form.Item><Button danger type="text" aria-label={`Remove fee head ${name+1}`} icon={<DeleteOutlined/>} disabled={fields.length===1} onClick={()=>remove(name)}/></Flex>
        </div>)}<Form.ErrorList errors={errors}/><Button icon={<PlusOutlined/>} disabled={fields.length>=20} onClick={()=>add({optional:false})}>Add fee head</Button>
      </>}</Form.List>
      <Divider/><div className="gk-fee-builder-total"><Typography.Text>Mandatory total per student</Typography.Text><Typography.Title level={3}>{options.currency?money(mandatory,options.currency):'Set currency to view total'}</Typography.Title>{optional>0&&<Typography.Text type="secondary">Optional fees: {money(optional,options.currency)} per eligible student, only when selected in preview.</Typography.Text>}</div>
      <Space wrap><Button type="primary" disabled={!options.currency||status==='inactive'} loading={busy} onClick={()=>save(true)}>Save & preview student assignment</Button><Button disabled={!options.currency} loading={busy} onClick={()=>save(false)}>Save fee structure</Button></Space>
      {status==='inactive'&&<Typography.Paragraph type="secondary">Save this draft, then activate it from Fee structures before assigning students.</Typography.Paragraph>}
    </Form>
    {!options.groups?.length&&<Alert type="info" message={<>Create fee heads first. <Link to="?tab=groups">Open fee heads →</Link></>}/>}
  </>;
}
