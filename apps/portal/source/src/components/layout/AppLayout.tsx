import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { Layout, Menu, Button, Avatar, Dropdown, Input, Space, Typography, Tag, Breadcrumb, Popover, List, Spin, Empty } from 'antd';
import type { MenuProps } from 'antd';
import { Link,useNavigate, useLocation } from 'react-router-dom';
import {
  DashboardOutlined,
  TeamOutlined,
  UserOutlined,
  SolutionOutlined,
  BookOutlined,
  ReadOutlined,
  CalendarOutlined,
  QuestionCircleOutlined,
  FileDoneOutlined,
  RiseOutlined,
  FileTextOutlined,
  NotificationOutlined,
  CheckSquareOutlined,
  SafetyCertificateOutlined,
  ContactsOutlined,
  WalletOutlined,
  CarOutlined,
  InboxOutlined,
  VideoCameraOutlined,
  SettingOutlined,
  IdcardOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  LogoutOutlined,
  SearchOutlined,
  ArrowLeftOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../services/api';
import {humanize, displayValue} from '../../ux/format';
import { ThemeSwitcher } from '../ThemeSwitcher';
import {LanguageSwitcher} from '../LanguageSwitcher';
import {useLanguage} from '../../i18n/LanguageProvider';
import {navigationText} from '../../i18n/navigation';
import {detailTrail,parentWithReturnContext} from './navigationTrail';
import {resolveSafeLogoUrl} from '../../utils/schoolLogo';

const { Header, Sider, Content } = Layout;
const { Text } = Typography;
const LazyAgentDrawer = React.lazy(() => import('../agent/AgentDrawer'));

/**
 * Menu grouping follows the production SchoolAdminShell so the information
 * architecture matches app.gurukull.in rather than a flat invented list.
 */
const item=(key:string,label:string,icon:React.ReactNode)=>({key,icon,label});
const MENU:MenuProps['items']=[
 item('/dashboard','Overview',<DashboardOutlined/>),
 {key:'people',icon:<TeamOutlined/>,label:'People',children:[item('/students','Students',<TeamOutlined/>),item('/parents','Parents & guardians',<UserOutlined/>),item('/teachers','Teachers',<ReadOutlined/>),item('/staff','Staff',<SolutionOutlined/>),item('/id-cards','Student ID cards',<IdcardOutlined/>),item('/teacher-id-cards','Teacher ID cards',<IdcardOutlined/>),item('/staff-id-cards','Staff ID cards',<IdcardOutlined/>)]},
 {key:'academics',icon:<BookOutlined/>,label:'Academics',children:[item('/academics','Academic years & classes',<BookOutlined/>),item('/imports','Bulk import',<InboxOutlined/>),item('/subjects','Subjects & assignments',<ReadOutlined/>),item('/timetable','Timetable',<CalendarOutlined/>),item('/homework','Homework',<FileTextOutlined/>),item('/lesson-plans','Lesson plans',<FileTextOutlined/>)]},
 {key:'assessment',icon:<SolutionOutlined/>,label:'Assessment',children:[item('/exams','Exams, marks & results',<SolutionOutlined/>),item('/quizzes','Quizzes',<QuestionCircleOutlined/>)]},
 {key:'attendance',icon:<CheckSquareOutlined/>,label:'Attendance & wellbeing',children:[item('/attendance','Student attendance',<CheckSquareOutlined/>),item('/leaves','Staff leave',<CalendarOutlined/>),item('/discipline','Student conduct',<SafetyCertificateOutlined/>)]},
 {key:'finance',icon:<WalletOutlined/>,label:'Finance',children:[item('/fees','Fees & collections',<WalletOutlined/>),item('/payroll','Payroll',<WalletOutlined/>)]},
 {key:'operations',icon:<InboxOutlined/>,label:'Campus operations',children:[item('/library','Library',<ReadOutlined/>),item('/transport','Transport',<CarOutlined/>),item('/inventory','Inventory',<InboxOutlined/>),item('/reception','Reception',<ContactsOutlined/>)]},
 {key:'communication',icon:<NotificationOutlined/>,label:'Communication',children:[item('/notices','Notices',<NotificationOutlined/>),item('/whatsapp','School WhatsApp',<NotificationOutlined/>),item('/live-classes','Live classes',<VideoCameraOutlined/>)]},
 {key:'records',icon:<FileDoneOutlined/>,label:'Records',children:[item('/certificates','Certificates',<FileDoneOutlined/>),item('/promotion','Promotions & graduation',<RiseOutlined/>),item('/alumni','Alumni',<TeamOutlined/>)]},
 {key:'reports',icon:<SettingOutlined/>,label:'Administration',children:[item('/settings','School settings',<SettingOutlined/>),item('/roles','Users & access',<UserOutlined/>),item('/feature-report','Feature status',<FileDoneOutlined/>)]},
];

function translateNavigation(items:MenuProps['items'],locale:string):MenuProps['items']{
 return items?.map(entry=>{
  if(!entry||entry.type==='divider'||entry.type==='group')return entry;
  const translated={...entry};
  if(typeof translated.label==='string')translated.label=navigationText(locale,translated.label);
  if('children' in translated&&translated.children)translated.children=translateNavigation(translated.children,locale) as typeof translated.children;
  return translated;
 });
}

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [collapsed, setCollapsed] = useState(false);
  const { user, schoolCode, schoolName, academicYear, schoolLogo, logout,hasRole } = useAuth();
  const safeSchoolLogo = resolveSafeLogoUrl(schoolLogo);
  const {locale}=useLanguage();
  const adminMenu=translateNavigation(MENU,locale);
  const text=(label:string)=>navigationText(locale,label);
  const navigate = useNavigate();
  const location = useLocation();
  const navigateSafely=(path:string)=>{const event=new CustomEvent('gk-before-navigate',{cancelable:true,detail:{proceed:()=>navigate(path)}});if(window.dispatchEvent(event))navigate(path);};
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifError, setNotifError] = useState('');
  const [notifItems, setNotifItems] = useState<Array<{id:string;title:string;dateLabel:string}>>([]);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [assistantMounted, setAssistantMounted] = useState(false);
  const isAdmin = hasRole('schooladmin','superadmin');
  const openAssistant = () => {
    setAssistantMounted(true);
    setAssistantOpen(true);
  };
  const loadNotifications = useCallback(async () => {
    setNotifLoading(true);
    setNotifError('');
    try {
      const endpoint = isAdmin ? '/api/admin/notices' : '/api/portal/notices';
      const r = await apiClient.get(endpoint, { params: { page: 1, per_page: 5 } });
      const rows = Array.isArray(r.data?.data) ? r.data.data : [];
      setNotifItems(rows.slice(0, 5).map((n: any) => ({
        id: String(n.id),
        title: String(n.title || 'Notice'),
        dateLabel: n.publishAt ? displayValue('publishAt', n.publishAt) : (n.publish_date ? displayValue('publishAt', n.publish_date) : ''),
      })));
    } catch {
      setNotifError('Could not load notifications.');
      setNotifItems([]);
    } finally {
      setNotifLoading(false);
    }
  }, [isAdmin]);
  const handleNotifOpenChange = useCallback((open: boolean) => {
    setNotifOpen(open);
    if (open) {
      void loadNotifications();
    }
  }, [loadNotifications]);
  const notificationContent = (
    <div style={{ width: 300 }}>
      {notifLoading ? (
        <div style={{ padding: '20px 0', textAlign: 'center' }}><Spin size="small" /></div>
      ) : notifError ? (
        <Typography.Text type="danger">{notifError}</Typography.Text>
      ) : notifItems.length === 0 ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text('No new notifications')} />
      ) : (
        <List
          size="small"
          dataSource={notifItems}
          renderItem={(entry) => (
            <List.Item
              key={entry.id}
              style={{ cursor: 'pointer', paddingInline: 0 }}
              onClick={() => { setNotifOpen(false); navigateSafely('/notices'); }}
            >
              <List.Item.Meta
                title={<Typography.Text strong ellipsis style={{ maxWidth: 260 }}>{entry.title}</Typography.Text>}
                description={entry.dateLabel ? <Typography.Text type="secondary" style={{ fontSize: 12 }}>{entry.dateLabel}</Typography.Text> : undefined}
              />
            </List.Item>
          )}
        />
      )}
      <div style={{ borderTop: '1px solid rgba(128,128,128,0.2)', marginTop: 8, paddingTop: 8, textAlign: 'right' }}>
        <Button type="link" size="small" onClick={() => { setNotifOpen(false); navigateSafely('/notices'); }}>
          {text('View all notices')}
        </Button>
      </div>
    </div>
  );

  const sectionKeys = ['people','academics','assessment','attendance','finance','operations','communication','records','reports'];
  const routeRoot='/'+location.pathname.split('/')[1];
  const rootPath=['/marks-entry','/exam-results'].includes(routeRoot)?'/exams':routeRoot;
  const activeSection = adminMenu?.find((item: any) => item && Array.isArray(item.children) && item.children.some((child: any) => child.key === rootPath)) as any;
  const [openKeys, setOpenKeys] = useState<string[]>(() => activeSection ? [activeSection.key] : ['people']);
  useEffect(()=>{if(activeSection)setOpenKeys([activeSection.key]);},[rootPath]);
  const currentPage=(adminMenu?.flatMap((item:any)=>item?.children||[item]) as any[]).find(item=>item.key===rootPath)?.label||humanize(rootPath.slice(1));
  const portalRole=hasRole('schooladmin','superadmin')?'admin':hasRole('teacher')?'teacher':hasRole('parent')?'parent':hasRole('student')?'student':'other';
  const trail=detailTrail(location.pathname,portalRole);
  const parentTarget=trail?parentWithReturnContext(trail.parent,location.state):'';
  const backLabel=trail?`${text('Back to')} ${text(trail.parentLabel)}`:'';

  const userMenu: MenuProps['items'] = [
    {
      key: 'profile',
      icon: <UserOutlined />,
      label: text('My profile'),
      onClick: () => navigateSafely('/profile'),
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: <LogoutOutlined />,
      label: text('Sign out'),
      onClick: () => {
        void logout().then(() => navigate('/login', { replace: true }));
      },
    },
  ];

  return (
    <Layout className="gk-shell"><a href="#portal-main" className="gk-skip-link">{text('Skip to content')}</a>
      <Sider
        theme="light"
        width={248}
        collapsedWidth={0}
        collapsible
        collapsed={collapsed}
        trigger={null}
        breakpoint="lg"
        onBreakpoint={matches=>setCollapsed(matches)}
        className="gk-sider"
        id="school-navigation"
      >
        <div className="gk-brand">
          <Avatar
            className="gk-school-avatar"
            shape="square"
            size={42}
            src={safeSchoolLogo || undefined}
            alt={schoolName || 'Gurukul'}
            style={{ background: safeSchoolLogo ? 'transparent' : '#2563eb' }}
          >
            {(schoolName || 'Gurukul').charAt(0)}
          </Avatar>
          {!collapsed && (
            <div className="gk-brand-copy" title={schoolName||'Gurukul'}>
              <Text strong ellipsis>{schoolName || 'Gurukul'}</Text>
              <Text type="secondary" ellipsis>{academicYear || text('School administration')}</Text>
            </div>
          )}
        </div>

        <Menu
          mode="inline"
          items={translateNavigation(hasRole('schooladmin','superadmin')?MENU:[{key:'/dashboard',icon:<DashboardOutlined/>,label:'My workspace'},...(hasRole('teacher')?[{key:'/attendance',icon:<CheckSquareOutlined/>,label:'My class attendance'},{key:'/homework',icon:<FileTextOutlined/>,label:'My homework'},{key:'/lesson-plans',icon:<FileTextOutlined/>,label:'My lesson plans'},{key:'/exams',icon:<BookOutlined/>,label:'My assigned exams'},{key:'/quizzes',icon:<QuestionCircleOutlined/>,label:'My quizzes'},{key:'/live-classes',icon:<VideoCameraOutlined/>,label:'My live classes'}]:[]),...(hasRole('teacher','staff','nonteaching')?[{key:'/leaves',icon:<CalendarOutlined/>,label:'My leave'},{key:'/payroll',icon:<WalletOutlined/>,label:'My payslips'}]:[]),...(hasRole('student')?[{key:'/student-portal',icon:<BookOutlined/>,label:'My learning'}]:[]),...(hasRole('parent')?[{key:'/parent-portal',icon:<BookOutlined/>,label:'My children’s learning'}]:[]),{key:'/profile',icon:<UserOutlined/>,label:'My profile'}],locale)}
          selectedKeys={[rootPath]}
          openKeys={collapsed ? [] : openKeys}
          onOpenChange={(keys) => {
            const latest = keys.find((key) => !openKeys.includes(key));
            setOpenKeys(latest && sectionKeys.includes(latest) ? [latest] : keys.filter((key) => sectionKeys.includes(key)).slice(-1));
          }}
          defaultOpenKeys={['people']}
          onClick={({ key }) => {
            if (key.startsWith('/')){navigateSafely(key);if(window.matchMedia('(max-width: 991px)').matches)setCollapsed(true);}
          }}
          style={{ borderInlineEnd: 'none' }}
        />
      </Sider>
      {!collapsed&&<button className="gk-nav-backdrop" aria-label={text('Close navigation')} onClick={()=>setCollapsed(true)}/>}
      <Layout>
        <Header
          className="gk-header"
        >
          <div className="gk-header-inner">
          <div className="gk-header-navigation">
            <Button
              className="gk-navigation-toggle"
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              onClick={() => setCollapsed((c) => !c)}
              aria-label={text(collapsed ? 'Expand navigation' : 'Collapse navigation')}
              aria-expanded={!collapsed}
              aria-controls="school-navigation"
            />
            {hasRole('schooladmin','superadmin')&&<Input
              aria-label={text('Search students')}
              className="gk-global-search"
              prefix={<SearchOutlined />}
              placeholder={text('Search students by name or admission…')}
              onPressEnter={(e) => {
                const q = (e.target as HTMLInputElement).value.trim();
                if (q) navigateSafely(`/students?q=${encodeURIComponent(q)}`);
              }}
            />}
          </div>

          <div className="gk-header-preferences">
            <ThemeSwitcher compact />
            <LanguageSwitcher compact />
          </div>
          <div className="gk-header-account">

            {isAdmin && (
              <Button
                type="text"
                shape="circle"
                icon={<RobotOutlined />}
                aria-label={text('Assistant')}
                title={text('Assistant')}
                onClick={openAssistant}
              />
            )}

              <Popover
                content={notificationContent}
                title={text('Notifications')}
                trigger={['click']}
                placement="bottomRight"
                destroyOnHidden
                open={notifOpen}
                onOpenChange={handleNotifOpenChange}
              >
                <Button type="text" shape="circle" icon={<NotificationOutlined />} aria-label={text('Notifications')} title={text('Notifications')} />
              </Popover>

            {schoolCode && <Tag color="blue">{schoolCode}</Tag>}
            {safeSchoolLogo && (
              <Avatar
                className="gk-header-school-avatar"
                shape="square"
                size={28}
                src={safeSchoolLogo}
                alt={schoolName || 'School logo'}
                style={{ background: 'transparent' }}
              />
            )}
            <Dropdown menu={{ items: userMenu }} placement="bottomRight" trigger={['click']}>
              <Button type="text" className="gk-profile-button">
                <Avatar icon={<UserOutlined />} />
                <span className="gk-profile-copy">
                  <Text strong>{user?.name}</Text>
                  <Text type="secondary">{humanize(user?.designation || user?.roles?.[0] || 'schooladmin')}</Text>
                </span>
              </Button>
            </Dropdown>
          </div>
          </div>
        </Header>

        <Content className="gk-content" id="portal-main" tabIndex={-1}><Breadcrumb className="gk-breadcrumb" items={trail?[...(portalRole==='admin'&&activeSection?[{title:activeSection.label}]:[]),{title:<Link to={parentTarget}>{text(trail.parentLabel)}</Link>},{title:text(trail.detailLabel)}]:[...(activeSection&&portalRole==='admin'?[{title:activeSection.label}]:[]),{title:currentPage}]}/>{trail&&<Link className="ant-btn ant-btn-text gk-page-back" to={parentTarget}><ArrowLeftOutlined aria-hidden="true"/><span>{backLabel}</span></Link>}{children}</Content>
      </Layout>
      {isAdmin && assistantMounted && (
        <Suspense fallback={null}>
          <LazyAgentDrawer
            open={assistantOpen}
            onClose={() => setAssistantOpen(false)}
            onNavigate={navigateSafely}
          />
        </Suspense>
      )}
    </Layout>
  );
};
