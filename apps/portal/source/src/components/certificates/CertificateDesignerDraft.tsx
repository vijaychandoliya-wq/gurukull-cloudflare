import {useEffect,useRef,useState} from 'react';
import {Alert,Button,Card,Popconfirm,Space,Typography} from 'antd';
import {Designer} from '@pdfme/ui';
import {generate} from '@pdfme/generator';
import {draftInputs,initialDraft,parseDraft} from './pdfmeDraft';

function download(data:Blob,name:string){const url=URL.createObjectURL(data),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}

/** Review-only designer: no official certificate is created or modified. */
export default function CertificateDesignerDraft(){
 const container=useRef<HTMLDivElement>(null),designer=useRef<Designer|null>(null),file=useRef<HTMLInputElement>(null);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{if(!container.current)return;const instance=new Designer({domContainer:container.current,template:initialDraft()});designer.current=instance;return()=>{instance.destroy();designer.current=null;};},[]);
 const current=()=>{if(!designer.current)throw Error('The designer is still loading.');return parseDraft(JSON.stringify(designer.current.getTemplate()));};
 const showError=(e:unknown)=>setError(e instanceof Error?e.message:'The draft could not be processed.');
 const exportDraft=()=>{try{setError('');download(new Blob([JSON.stringify(current(),null,2)],{type:'application/json'}),'certificate-layout-draft.json');}catch(e){showError(e);}};
 const importDraft=async(f?:File)=>{if(!f)return;try{setError('');if(f.size>200_000)throw Error('The draft file is too large.');const draft=parseDraft(await f.text());designer.current?.updateTemplate(draft);}catch(e){showError(e);}finally{if(file.current)file.current.value='';}};
 const proof=async()=>{try{setBusy(true);setError('');const draft=current();const bytes=await generate({template:draft,inputs:[draftInputs(draft)]});download(new Blob([new Uint8Array(bytes)],{type:'application/pdf'}),'certificate-layout-proof.pdf');}catch(e){showError(e);}finally{setBusy(false);}};
 const reset=(landscape:boolean)=>{setError('');designer.current?.updateTemplate(initialDraft(landscape));};
 return <Space direction="vertical" size="middle" style={{width:'100%'}}>
  <Alert type="warning" showIcon message="Design review only" description="This draft does not save to your school or create an official certificate. Export the layout file to keep your work. PDF proofs contain field labels, not student data."/>
  <Typography.Paragraph>Drag and resize the text fields. Choose portrait or landscape to start again, then export your layout or download a proof.</Typography.Paragraph>
  {error&&<Alert type="error" showIcon message="Could not process the layout" description={error}/>}
  <Space wrap><Popconfirm title="Start a new portrait draft?" description="Export your current draft first if you want to keep it." onConfirm={()=>reset(false)}><Button>New portrait</Button></Popconfirm><Popconfirm title="Start a new landscape draft?" description="Export your current draft first if you want to keep it." onConfirm={()=>reset(true)}><Button>New landscape</Button></Popconfirm><Popconfirm title="Open another draft?" description="Export your current draft first if you want to keep it." onConfirm={()=>file.current?.click()}><Button>Open draft</Button></Popconfirm><input ref={file} type="file" accept="application/json,.json" hidden onChange={e=>void importDraft(e.target.files?.[0])}/><Button onClick={exportDraft}>Export draft</Button><Button type="primary" loading={busy} onClick={()=>void proof()}>Download proof PDF</Button></Space>
  <Card><div ref={container} style={{height:750,minWidth:0}} aria-label="Certificate layout designer"/></Card>
 </Space>;
}
