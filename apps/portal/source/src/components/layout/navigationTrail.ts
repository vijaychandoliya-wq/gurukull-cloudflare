export type PortalRole='admin'|'teacher'|'parent'|'student'|'other';
export type DetailTrail={parent:string;parentLabel:string;detailLabel:string};

/** Keep a list's URL filters only when the saved route is the expected parent. */
export function parentWithReturnContext(parent:string,state:unknown):string {
 if(!state||typeof state!=='object'||!('returnTo' in state)||typeof state.returnTo!=='string')return parent;
 const value=state.returnTo;
 if(value.length>2048||!value.startsWith('/')||value.startsWith('//'))return parent;
 try{const base=new URL(parent,'https://portal.invalid'),origin=new URL(value,'https://portal.invalid');
  if(origin.origin!==base.origin||origin.pathname!==base.pathname||origin.hash)return parent;
  return origin.search?origin.pathname+origin.search:parent;
 }catch{return parent;}
}

/** Routes are explicit: URL segments and query parameters never become navigation targets. */
export function detailTrail(path:string,role:PortalRole):DetailTrail|undefined {
 if(/^\/students\/[^/]+\/?$/.test(path)&&role==='admin')return {parent:'/students',parentLabel:'Students',detailLabel:'Student profile'};
 if(/^\/teachers\/[^/]+\/?$/.test(path)&&role==='admin')return {parent:'/teachers',parentLabel:'Teachers',detailLabel:'Teacher profile'};
 if(/^\/marks-entry\/[^/]+\/?$/.test(path)&&(role==='admin'||role==='teacher'))return {parent:role==='admin'?'/exams?tab=schedules':'/exams',parentLabel:role==='admin'?'Exams, marks & results':'My assigned exams',detailLabel:'Marks entry'};
 if(/^\/exam-results\/[^/]+\/?$/.test(path)&&role==='admin')return {parent:'/exams?tab=exams',parentLabel:'Exams, marks & results',detailLabel:'Exam results'};
 if(/^\/certificates\/[^/]+\/print\/?$/.test(path)){
  if(role==='admin')return {parent:'/certificates?tab=issues',parentLabel:'Certificates',detailLabel:'Certificate preview'};
  if(role==='parent')return {parent:'/parent-portal?tab=services',parentLabel:'My children’s learning',detailLabel:'Certificate preview'};
  if(role==='student')return {parent:'/student-portal?tab=services',parentLabel:'My learning',detailLabel:'Certificate preview'};
 }
 return undefined;
}
