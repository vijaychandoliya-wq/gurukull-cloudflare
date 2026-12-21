import {checkTemplate,type Template} from '@pdfme/common';

// Draft fields are labels only. They are not linked to a student or an issued certificate.
export const DRAFT_FIELDS=['schoolName','schoolAddress','certificateTitle','studentName','certificateNumber','issueDate','body','signatureLabel'] as const;

export function initialDraft(landscape=false):Template {
 const width=landscape?297:210,height=landscape?210:297;
 const text=(name:string,y:number,size:number)=>({name,type:'text',position:{x:20,y},width:width-40,height:18,fontSize:size,alignment:'center'});
 return {basePdf:{width,height,padding:[10,10,10,10]},schemas:[[text('schoolName',20,22),text('schoolAddress',40,12),text('certificateTitle',65,20),text('studentName',90,18),text('body',115,12),text('certificateNumber',height-65,10),text('issueDate',height-48,10),text('signatureLabel',height-30,10)]]} as Template;
}

// Only text-based layouts with a blank page are supported in this review build.
// In particular, do not load external URLs or arbitrary PDF/image assets.
export function parseDraft(input:string):Template {
 if(input.length>200_000)throw Error('The draft file is too large.');
 const value:unknown=JSON.parse(input);checkTemplate(value);
 const t=value as Template;
 if(!t.basePdf||typeof t.basePdf!=='object'||!('width' in t.basePdf)||!('height' in t.basePdf))throw Error('Only blank-page layouts are supported in this draft.');
 if(t.basePdf.width>420||t.basePdf.height>420||t.basePdf.width<50||t.basePdf.height<50)throw Error('The page size is not supported.');
 if(t.schemas.length!==1||t.schemas[0].length>50||t.schemas[0].some(s=>s.type!=='text'))throw Error('Only a single page with up to 50 text fields is supported.');
 return t;
}

export function draftInputs(template:Template):Record<string,string>{
 return Object.fromEntries(template.schemas.flat().map(field=>[field.name,field.name.replace(/([a-z])([A-Z])/g,'$1 $2')]));
}
