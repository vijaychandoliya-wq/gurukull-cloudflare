// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {LanguageProvider,useLanguage,LOCALE_STORAGE_KEY} from '../../i18n/LanguageProvider';
import {AppLayout} from './AppLayout';
import {App} from 'antd';
import {useDirtyForm} from '../portal/UX';
import {apiClient,API_BASE_URL} from '../../services/api';
const auth=vi.hoisted(()=>({role:'schooladmin',schoolLogo:null as string|null}));
vi.mock('../../context/AuthContext',()=>({useAuth:()=>({user:{name:'Unchanged name',roles:[auth.role]},schoolCode:'CODE',schoolName:'Unchanged school',academicYear:'Year',schoolLogo:auth.schoolLogo,logout:vi.fn().mockResolvedValue(undefined),hasRole:(...roles:string[])=>roles.includes(auth.role)})}));
vi.mock('../../services/api',()=>({API_BASE_URL:'',apiClient:{get:vi.fn().mockResolvedValue({data:{data:[]}})}}));
vi.mock('../ThemeSwitcher',()=>({ThemeSwitcher:()=>null}));
vi.mock('../LanguageSwitcher',()=>({LanguageSwitcher:()=>{const {setLocale}=useLanguage();return <button data-language onClick={()=>setLocale('hi')}>हिन्दी</button>;}}));
let host:HTMLDivElement,root:Root;
beforeEach(()=>{auth.role='schooladmin';auth.schoolLogo=null;localStorage.setItem(LOCALE_STORAGE_KEY,'en');(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;Object.defineProperty(window,'matchMedia',{writable:true,value:()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}})});host=document.createElement('div');document.body.append(host);root=createRoot(host);});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();localStorage.clear();});
function Location(){const location=useLocation();return <output data-path>{location.pathname+location.search}</output>;}
async function open(path='/dashboard'){await act(async()=>root.render(<MemoryRouter initialEntries={[path]}><LanguageProvider><AppLayout><Location/><input aria-label="Unsaved work" defaultValue="Keep this"/></AppLayout></LanguageProvider></MemoryRouter>));}
it('changes navigation and breadcrumbs without remounting unsaved page content',async()=>{
 await open();const input=host.querySelector<HTMLInputElement>('[aria-label="Unsaved work"]')!;
 await act(async()=>host.querySelector<HTMLButtonElement>('[data-language]')!.click());
 expect(host.textContent).toContain('अवलोकन');expect(host.textContent).toContain('शैक्षणिक कार्य');expect(host.textContent).toContain('Unchanged school');
 expect(host.querySelector('[aria-label="Unsaved work"]')).toBe(input);expect(input.value).toBe('Keep this');
 expect(host.querySelector('.gk-breadcrumb')?.textContent).toContain('अवलोकन');
});
it('translates the teacher navigation without granting administrator menu items',async()=>{
 auth.role='teacher';await open();await act(async()=>host.querySelector<HTMLButtonElement>('[data-language]')!.click());
 expect(host.textContent).toContain('मेरा कार्यक्षेत्र');expect(host.textContent).toContain('मेरी कक्षा की उपस्थिति');expect(host.textContent).not.toContain('विद्यालय सेटिंग्स');
});
it('keeps translated search and menu navigation usable',async()=>{
 await open();const search=host.querySelector<HTMLInputElement>('[aria-label="Search students"]')!;
 await act(async()=>{const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!;setter.call(search,'existing');search.dispatchEvent(new Event('input',{bubbles:true}));search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,bubbles:true}));});
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Collapse navigation"]')!.click());
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Expand navigation"]')!.click());
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Close navigation"]')!.click());
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Expand navigation"]')!.click());
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Notifications"]')!.click());
 expect(document.body.textContent).toContain('No new notifications');
 const viewAll=[...document.body.querySelectorAll('button')].find(b=>b.textContent?.includes('View all notices'))!;
 await act(async()=>viewAll.click());
 expect(host.querySelector('.gk-breadcrumb')?.textContent).toContain('Notices');
});
it('links breadcrumb and back navigation to the parent for a direct detail URL',async()=>{
 await open('/students/real-id');
 const breadcrumb=host.querySelector<HTMLAnchorElement>('.gk-breadcrumb a')!;
 expect(breadcrumb.textContent).toBe('Students');expect(breadcrumb.getAttribute('href')).toBe('/students');
 expect(host.querySelector('.gk-page-back')?.textContent).toContain('Back to Students');
 await act(async()=>breadcrumb.click());expect(host.querySelector('[data-path]')?.textContent).toBe('/students');
});
it('routes a teacher back to assigned exams instead of the administrator view',async()=>{
 auth.role='teacher';await open('/marks-entry/schedule-id');
 expect(host.querySelector<HTMLAnchorElement>('.gk-page-back')?.getAttribute('href')).toBe('/exams');
 expect(host.querySelector('.gk-breadcrumb')?.textContent).toContain('My assigned exams');
});
it('opens the Notifications popover on click and loads notices for admins',async()=>{
 const getSpy=vi.mocked(apiClient.get);
 getSpy.mockClear();
 getSpy.mockResolvedValueOnce({data:{data:[{id:'n1',title:'PTA Meeting Reminder',publishAt:'2026-12-20'}]}} as any);
 await open();
 await act(async()=>host.querySelector<HTMLButtonElement>('[aria-label="Notifications"]')!.click());
 expect(getSpy).toHaveBeenCalledWith('/api/admin/notices',{params:{page:1,per_page:5}});
 expect(document.body.textContent).toContain('PTA Meeting Reminder');
});
it('renders the Assistant button only for admins and opens the lazy drawer on click',async()=>{
 auth.role='schooladmin';
 await open();
 const btn=host.querySelector<HTMLButtonElement>('[aria-label="Assistant"]')!;
 expect(btn).not.toBeNull();
 await act(async()=>btn.click());
 auth.role='teacher';
 await open();
 expect(host.querySelector<HTMLButtonElement>('[aria-label="Assistant"]')).toBeNull();
});
it('loads portal notices for teachers when clicking the Notifications bell',async()=>{
 const getSpy=vi.mocked(apiClient.get);
 getSpy.mockClear();
 getSpy.mockResolvedValueOnce({data:{data:[{id:'t1',title:'Staff Briefing',publishAt:'2026-12-21T08:00:00Z'}]}} as any);
 auth.role='teacher';
 await open();
 const bell=host.querySelector<HTMLButtonElement>('[aria-label="Notifications"]')!;
 await act(async()=>bell.click());
 expect(getSpy).toHaveBeenCalledWith('/api/portal/notices',{params:{page:1,per_page:5}});
 expect(document.body.textContent).toContain('Staff Briefing');
 await act(async()=>bell.click());
});
it('shows the unsaved-changes warning before breadcrumb navigation',async()=>{
 function Dirty(){useDirtyForm(true);return <Location/>;}
 await act(async()=>root.render(<App><MemoryRouter initialEntries={['/students/real-id']}><LanguageProvider><AppLayout><Dirty/></AppLayout></LanguageProvider></MemoryRouter></App>));
 await act(async()=>host.querySelector<HTMLAnchorElement>('.gk-breadcrumb a')!.click());
 expect(host.querySelector('[data-path]')?.textContent).toBe('/students/real-id');
 expect(document.body.textContent).toContain('Leave without saving?');
});
it('keeps the navigation toggle separate from preferences and exposes its expanded state',async()=>{
 await open();const toggle=host.querySelector<HTMLButtonElement>('.gk-navigation-toggle')!;
 expect(toggle.closest('.gk-header-navigation')).not.toBeNull();
 expect(toggle.closest('.gk-header-preferences')).toBeNull();
 expect(host.querySelector('[data-language]')?.closest('.gk-header-preferences')).not.toBeNull();
 expect(toggle.getAttribute('aria-controls')).toBe('school-navigation');
 expect(toggle.getAttribute('aria-expanded')).toBe('true');
 await act(async()=>toggle.click());expect(toggle.getAttribute('aria-expanded')).toBe('false');
 await act(async()=>toggle.click());expect(toggle.getAttribute('aria-expanded')).toBe('true');
});
it('renders a safe schoolLogo on both the sidebar and header avatars and ignores unsafe URLs',async()=>{
 auth.schoolLogo='/api/public/school-logo/CODE?v=42';
 await open();
 const sidebarImg=host.querySelector<HTMLImageElement>('.gk-school-avatar img');
 const headerImg=host.querySelector<HTMLImageElement>('.gk-header-school-avatar img');
 expect(sidebarImg?.getAttribute('src')).toBe(`${API_BASE_URL}/api/public/school-logo/CODE?v=42`);
 expect(headerImg?.getAttribute('src')).toBe(`${API_BASE_URL}/api/public/school-logo/CODE?v=42`);
 auth.schoolLogo='https://evil.example/logo.png';
 await open();
 expect(host.querySelector('.gk-school-avatar img')).toBeNull();
 expect(host.querySelector('.gk-header-school-avatar')).toBeNull();
});
