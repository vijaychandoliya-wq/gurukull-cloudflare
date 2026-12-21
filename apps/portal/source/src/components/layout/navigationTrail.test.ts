import {describe,it,expect} from 'vitest';
import {detailTrail,parentWithReturnContext} from './navigationTrail';

describe('detail-page navigation',()=>{
 it('maps direct links to their actual parent and preserves the relevant exam tab',()=>{
  expect(detailTrail('/students/abc','admin')?.parent).toBe('/students');
  expect(detailTrail('/teachers/abc','admin')?.parent).toBe('/teachers');
  expect(detailTrail('/marks-entry/abc','admin')?.parent).toBe('/exams?tab=schedules');
  expect(detailTrail('/exam-results/abc','admin')?.parent).toBe('/exams?tab=exams');
  expect(detailTrail('/certificates/abc/print','admin')?.parent).toBe('/certificates?tab=issues');
 });
 it('retains same-page filters and rejects foreign or unrelated return targets',()=>{
  expect(parentWithReturnContext('/students',{returnTo:'/students?q=Kiran&page=2'})).toBe('/students?q=Kiran&page=2');
  expect(parentWithReturnContext('/students',{returnTo:'//other.example/students?q=x'})).toBe('/students');
  expect(parentWithReturnContext('/students',{returnTo:'/teachers?q=x'})).toBe('/students');
  expect(parentWithReturnContext('/exams?tab=schedules',{returnTo:'/exams'})).toBe('/exams?tab=schedules');
 });
 it('chooses role-appropriate destinations and never constructs one from an ID',()=>{
  expect(detailTrail('/marks-entry/abc','teacher')?.parent).toBe('/exams');
  expect(detailTrail('/certificates/abc/print','parent')?.parent).toBe('/parent-portal?tab=services');
  expect(detailTrail('/certificates/abc/print','student')?.parent).toBe('/student-portal?tab=services');
  expect(detailTrail('/students/abc','parent')).toBeUndefined();
  expect(detailTrail('/certificates/abc/print','other')).toBeUndefined();
  expect(detailTrail('/students/abc/extra','admin')).toBeUndefined();
 });
});
