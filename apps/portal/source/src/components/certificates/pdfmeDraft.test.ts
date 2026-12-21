import {describe,it,expect} from 'vitest';
import {generate} from '@pdfme/generator';
import {PDFDocument} from '@pdfme/pdf-lib';
import {draftInputs,initialDraft,parseDraft} from './pdfmeDraft';

describe('certificate layout drafts',()=>{
 it('round trips portrait and landscape layouts and generates a readable PDF',async()=>{
  for(const landscape of [false,true]){
   const template=parseDraft(JSON.stringify(initialDraft(landscape)));
   const pdf=await PDFDocument.load(await generate({template,inputs:[draftInputs(template)]}));
   expect(pdf.getPageCount()).toBe(1);
   const {width,height}=pdf.getPage(0).getSize();
   expect(landscape?width>height:height>width).toBe(true);
  }
 });
 it('rejects invalid, remote-background, non-text and oversized drafts',()=>{
  expect(()=>parseDraft('{')).toThrow();
  const base=initialDraft();
  expect(()=>parseDraft(JSON.stringify({...base,basePdf:'https://example.com/a.pdf'}))).toThrow();
  expect(()=>parseDraft(JSON.stringify({...base,schemas:[[{name:'picture',type:'image',position:{x:0,y:0},width:20,height:20}]]}))).toThrow();
  expect(()=>parseDraft(' '.repeat(200_001))).toThrow();
 });
});
