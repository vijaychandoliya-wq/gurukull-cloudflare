import { READINESS_SQL, buildReadiness } from '../fee-readiness.js';
import type {
  A2UIChartDatum,
  A2UIComponentBase,
  A2UISurface,
  AgentIntent,
  AgentRouteResult,
} from './contract.js';

function capChartData(data: A2UIChartDatum[]): A2UIChartDatum[] {
  return data.slice(0, 50);
}

export function classifyIntent(prompt: string): AgentIntent {
  const text = prompt.trim().toLowerCase();
  if (
    /\b(draft|create|write|compose|new)\s+(a\s+)?notice\b/.test(text) ||
    /\bannounce(ment)?\b/.test(text)
  ) {
    return 'draft_notice';
  }
  if (
    /\b(draft|create|write|assign|new)\s+(a\s+)?homework\b/.test(text)
  ) {
    return 'draft_homework';
  }
  if (/\bleaves?\b|\bapprove\s+leave\b/.test(text)) {
    return 'pending_leaves';
  }
  if (/\blibrary\b|\bbooks?\b|\bloans?\b|\boverdue\b/.test(text)) {
    return 'library_loans';
  }
  if (/\bid\s*card|\bblood\b|\bmissing\b|\bincomplete\b/.test(text)) {
    return 'id_cards';
  }
  if (/\bfee|\binvoice|\bcurrency|\bnumbering|\bbilling\b/.test(text)) {
    return 'fees';
  }
  if (/\bexam|\bmarks|\bresult|\bgrade\b/.test(text)) {
    return 'exams';
  }
  if (/\battendance|\babsent|\bpresent\b/.test(text)) {
    return 'attendance';
  }
  return 'overview';
}

function makeSurface(surfaceId: string, rootId: string, components: A2UIComponentBase[]): A2UISurface {
  return { surfaceId, rootId, components };
}

function deriveDraftNotice(prompt: string): {
  title: string;
  content: string;
  audience: string;
  expiresAt: string;
} {
  const lower = prompt.toLowerCase();
  const audience = lower.includes('teacher')
    ? 'teachers'
    : lower.includes('parent')
      ? 'parents'
      : lower.includes('student')
        ? 'students'
        : 'all';

  const cleaned = prompt
    .replace(/^(please\s+)?(draft|create|write|compose|new)\s+(a\s+)?notice\s*(about|for|regarding|:|-)?\s*/i, '')
    .replace(/^announce(ment)?\s*(about|for|regarding|:|-)?\s*/i, '')
    .trim();

  const title = cleaned
    ? cleaned.slice(0, 80).replace(/^[a-z]/, (ch) => ch.toUpperCase())
    : 'School Announcement';
  const content = cleaned
    ? cleaned.slice(0, 240)
    : 'Please check the school notice board for upcoming updates and schedules.';

  const expiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  expiry.setUTCHours(23, 59, 0, 0);

  return {
    title,
    content,
    audience,
    expiresAt: expiry.toISOString(),
  };
}

async function runAttendance(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const [summaryRes, recentRes] = await database.batch([
    database
      .prepare('SELECT status, COUNT(*) AS cnt FROM attendance WHERE school_id = ? GROUP BY status LIMIT 50')
      .bind(schoolId),
    database
      .prepare(
        `SELECT
           a.calendar_date AS calendarDate,
           a.session AS session,
           COALESCE(cl.name || ' - ' || se.name, a.section_id) AS className,
           SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS presentCount,
           SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absentCount,
           COUNT(*) AS totalCount
         FROM attendance a
         LEFT JOIN classes cl ON cl.id = a.class_id AND cl.school_id = a.school_id
         LEFT JOIN sections se ON se.id = a.section_id AND se.school_id = a.school_id
         WHERE a.school_id = ?
         GROUP BY a.calendar_date, a.session, a.section_id
         ORDER BY a.calendar_date DESC
         LIMIT 50`,
      )
      .bind(schoolId),
  ]);

  let present = 0;
  let absent = 0;
  let late = 0;
  let total = 0;
  const chartBuckets = new Map<string, number>();
  for (const row of (summaryRes.results || []) as Array<{ status: string; cnt: number }>) {
    const count = Number(row.cnt || 0);
    const label = row.status ? row.status.charAt(0).toUpperCase() + row.status.slice(1) : 'Other';
    total += count;
    if (row.status === 'present') present = count;
    else if (row.status === 'absent') absent = count;
    else if (row.status === 'late') late = count;
    chartBuckets.set(label, (chartBuckets.get(label) ?? 0) + count);
  }
  const chartData = capChartData(
    Array.from(chartBuckets.entries()).map(([label, value]) => ({ label, value })),
  );

  const rows = ((recentRes.results || []) as Array<Record<string, unknown>>).map((row, idx) => ({
    key: String(idx),
    date: String(row.calendarDate ?? ''),
    session: String(row.session ?? ''),
    className: String(row.className ?? ''),
    present: Number(row.presentCount ?? 0),
    absent: Number(row.absentCount ?? 0),
    total: Number(row.totalCount ?? 0),
  }));

  const surface = makeSurface('attendance-summary', 'root', [
    {
      id: 'root',
      type: 'Column',
      props: { gap: 12, children: ['metrics', 'chart-card', 'table-card', 'link'] },
    },
    { id: 'metrics', type: 'Row', props: { gap: 12, wrap: true, children: ['m-present', 'm-absent', 'm-late', 'm-total'] } },
    { id: 'm-present', type: 'Metric', props: { label: 'Present Records', value: present } },
    { id: 'm-absent', type: 'Metric', props: { label: 'Absent Records', value: absent } },
    { id: 'm-late', type: 'Metric', props: { label: 'Late Records', value: late } },
    { id: 'm-total', type: 'Metric', props: { label: 'Total Marked', value: total } },
    { id: 'chart-card', type: 'Card', props: { title: 'Attendance Breakdown', children: ['chart'] } },
    {
      id: 'chart',
      type: 'Chart',
      props: {
        chartType: 'pie',
        title: 'Status Distribution',
        data: chartData,
      },
    },
    { id: 'table-card', type: 'Card', props: { title: 'Recent Attendance Sessions', children: ['table'] } },
    {
      id: 'table',
      type: 'DataTable',
      props: {
        columns: [
          { key: 'date', title: 'Date' },
          { key: 'session', title: 'Session' },
          { key: 'className', title: 'Class' },
          { key: 'present', title: 'Present' },
          { key: 'absent', title: 'Absent' },
          { key: 'total', title: 'Total' },
        ],
        rows,
        emptyText: 'No attendance records found for this school yet.',
      },
    },
    { id: 'link', type: 'ActionLink', props: { label: 'Open Attendance', to: '/attendance' } },
  ]);

  const message =
    total === 0
      ? 'No attendance records have been marked for your school yet.'
      : `Attendance summary: ${present} present, ${absent} absent across ${total} recorded entries.`;

  return {
    intent: 'attendance',
    toolName: 'query_attendance_summary',
    stepName: 'Read attendance records',
    toolArgs: { limit: 50 },
    toolResult: { present, absent, total, sessions: rows.length },
    message,
    surface,
  };
}

async function runFees(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const [config, year, policy, heads, plans, gateway, sender, consent] = await database.batch([
    database.prepare(READINESS_SQL.config).bind(schoolId),
    database.prepare(READINESS_SQL.year).bind(schoolId),
    database.prepare(READINESS_SQL.policy).bind(schoolId),
    database.prepare(READINESS_SQL.heads).bind(schoolId),
    database.prepare(READINESS_SQL.plans).bind(schoolId, schoolId),
    database.prepare(READINESS_SQL.gateway).bind(schoolId),
    database.prepare(READINESS_SQL.sender).bind(schoolId),
    database.prepare(READINESS_SQL.consent).bind(schoolId),
  ]);
  const one = (res: D1Result) => (res.results?.[0] ?? undefined) as Record<string, unknown> | undefined;
  const readiness = buildReadiness({
    config: one(config),
    year: one(year),
    policy: one(policy),
    heads: Number(one(heads)?.n ?? 0),
    plans: Number(one(plans)?.n ?? 0),
    gateway: one(gateway),
    sender: one(sender),
    consent: Number(one(consent)?.n ?? 0),
  });

  const allDone = readiness.steps.every((s) => s.status === 'done');
  const blockedSteps = readiness.steps.filter((s) => s.status !== 'done').map((s) => s.key);

  const kvItems = [
    { key: 'year', label: 'Academic Year', value: readiness.academicYear?.label ?? 'Not configured' },
    { key: 'currency', label: 'Currency', value: readiness.currency ?? 'Not configured' },
    { key: 'policyLocked', label: 'Numbering Policy Locked', value: readiness.policyLocked ? 'Yes' : 'No' },
    ...readiness.steps.map((step) => ({
      key: `step-${step.key}`,
      label: `Step: ${step.key}`,
      value: step.count !== null ? `${step.status} (${step.count})` : step.status,
    })),
    { key: 'gateway', label: 'Payment Gateway', value: readiness.optional.gateway },
  ];

  const surface = makeSurface('fee-readiness', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['alert', 'kv-card', 'link'] } },
    {
      id: 'alert',
      type: 'Alert',
      props: {
        type: allDone ? 'success' : 'warning',
        title: allDone ? 'Fee billing is ready' : 'Fee billing setup incomplete',
        description: allDone
          ? 'All required currency, academic year, numbering, fee head, and plan steps are complete.'
          : `Pending steps: ${blockedSteps.join(', ')}.`,
      },
    },
    { id: 'kv-card', type: 'Card', props: { title: 'Fee Readiness Checklist', children: ['kv'] } },
    { id: 'kv', type: 'KeyValueList', props: { items: kvItems } },
    { id: 'link', type: 'ActionLink', props: { label: 'Open Fee Ledger', to: '/fees' } },
  ]);

  const message = allDone
    ? 'Your school fee ledger is fully configured and ready for billing.'
    : `Fee setup is incomplete. Pending steps: ${blockedSteps.join(', ')}.`;

  return {
    intent: 'fees',
    toolName: 'query_fee_readiness',
    stepName: 'Check fee readiness',
    toolArgs: {},
    toolResult: {
      ready: allDone,
      currency: readiness.currency,
      pendingSteps: blockedSteps,
    },
    message,
    surface,
  };
}

async function runIdCards(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const res = await database
    .prepare(
      `SELECT
         s.id,
         u.full_name AS fullName,
         COALESCE(cl.name || ' - ' || sec.name, 'Unassigned') AS className,
         s.roll_no AS rollNumber,
         s.admission_no AS registrationNumber,
         p.blood_group AS bloodGroup,
         p.dob AS dateOfBirth
       FROM students s
       JOIN users u ON u.id = s.user_id AND u.school_id = s.school_id
       LEFT JOIN classes cl ON cl.id = s.class_id AND cl.school_id = s.school_id
       LEFT JOIN sections sec ON sec.id = s.section_id AND sec.school_id = s.school_id
       LEFT JOIN user_profiles p ON p.user_id = u.id AND p.school_id = u.school_id
       WHERE s.school_id = ?
         AND u.status = 'active'
         AND s.status = 'active'
         AND (
           s.roll_no IS NULL OR s.roll_no = ''
           OR s.admission_no IS NULL OR s.admission_no = ''
           OR p.blood_group IS NULL OR p.blood_group = ''
           OR p.dob IS NULL OR p.dob = ''
         )
       ORDER BY cl.name, s.roll_no, u.full_name
       LIMIT 50`,
    )
    .bind(schoolId)
    .all<Record<string, unknown>>();

  const rows = (res.results || []).map((row) => {
    const missing: string[] = [];
    if (!row.rollNumber) missing.push('Roll Number');
    if (!row.registrationNumber) missing.push('Admission No');
    if (!row.bloodGroup) missing.push('Blood Group');
    if (!row.dateOfBirth) missing.push('Date of Birth');
    return {
      key: String(row.id ?? ''),
      student: String(row.fullName ?? ''),
      className: String(row.className ?? ''),
      missingFields: missing.join(', '),
    };
  });

  const surface = makeSurface('id-card-completeness', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['table-card', 'link'] } },
    { id: 'table-card', type: 'Card', props: { title: 'Students Missing ID Card Fields', children: ['table'] } },
    {
      id: 'table',
      type: 'DataTable',
      props: {
        columns: [
          { key: 'student', title: 'Student' },
          { key: 'className', title: 'Class' },
          { key: 'missingFields', title: 'Missing Fields' },
        ],
        rows,
        emptyText: 'All active students have complete ID card details (or no active students exist yet).',
      },
    },
    { id: 'link', type: 'ActionLink', props: { label: 'Open ID Cards', to: '/id-cards' } },
  ]);

  const message =
    rows.length === 0
      ? 'No active students are missing required ID card fields.'
      : `Found ${rows.length} active student record(s) missing required ID card fields (showing up to 50).`;

  return {
    intent: 'id_cards',
    toolName: 'query_id_card_completeness',
    stepName: 'Check ID card completeness',
    toolArgs: { limit: 50 },
    toolResult: { incompleteCount: rows.length },
    message,
    surface,
  };
}

async function runExams(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const [examsCountRes, marksCountRes, examsRes, marksDistRes] = await database.batch([
    database
      .prepare('SELECT COUNT(*) AS cnt FROM exams WHERE school_id = ? AND archived_at IS NULL')
      .bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM exam_marks WHERE school_id = ?').bind(schoolId),
    database
      .prepare(
        `SELECT
           e.id,
           e.name,
           COALESCE(e.term, '-') AS term,
           e.starts_on AS startsOn,
           e.status,
           CASE WHEN e.results_published_at IS NOT NULL THEN 'Published' ELSE 'Draft' END AS resultStatus,
           (SELECT COUNT(*) FROM exam_schedules sc WHERE sc.school_id = e.school_id AND sc.exam_id = e.id AND sc.archived_at IS NULL) AS schedules
         FROM exams e
         WHERE e.school_id = ? AND e.archived_at IS NULL
         ORDER BY e.starts_on DESC, e.id
         LIMIT 50`,
      )
      .bind(schoolId),
    database
      .prepare(
        `SELECT
           CASE
             WHEN m.is_absent = 1 THEN 'Absent'
             WHEN m.obtained_units IS NULL OR sc.max_units <= 0 THEN 'Pending'
             WHEN (m.obtained_units * 100.0 / sc.max_units) >= 85 THEN '85-100%'
             WHEN (m.obtained_units * 100.0 / sc.max_units) >= 70 THEN '70-84%'
             WHEN (m.obtained_units * 100.0 / sc.max_units) >= 50 THEN '50-69%'
             WHEN (m.obtained_units * 100.0 / sc.max_units) >= 35 THEN '35-49%'
             ELSE '<35%'
           END AS bucket,
           COUNT(*) AS cnt
         FROM exam_marks m
         JOIN exam_schedules sc ON sc.id = m.schedule_id AND sc.school_id = m.school_id
         WHERE m.school_id = ?
         GROUP BY bucket
         LIMIT 50`,
      )
      .bind(schoolId),
  ]);

  const examCount = Number((examsCountRes.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
  const marksCount = Number((marksCountRes.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);
  const rows = ((examsRes.results || []) as Array<Record<string, unknown>>).map((row) => ({
    key: String(row.id ?? ''),
    name: String(row.name ?? ''),
    term: String(row.term ?? '-'),
    startsOn: String(row.startsOn ?? ''),
    schedules: Number(row.schedules ?? 0),
    resultStatus: String(row.resultStatus ?? 'Draft'),
  }));

  const markDist = ((marksDistRes.results || []) as Array<{ bucket: string; cnt: number }>).map((r) => ({
    label: String(r.bucket ?? 'Other'),
    value: Number(r.cnt ?? 0),
  }));
  const statusFallback = [
    { label: 'Published', value: rows.filter((r) => r.resultStatus === 'Published').length },
    { label: 'Draft', value: rows.filter((r) => r.resultStatus === 'Draft').length },
  ].filter((d) => d.value > 0);
  const chartData = capChartData(markDist.length > 0 ? markDist : statusFallback);

  const surface = makeSurface('exams-overview', 'root', [
    {
      id: 'root',
      type: 'Column',
      props: { gap: 12, children: ['metrics', 'chart-card', 'table-card', 'link'] },
    },
    { id: 'metrics', type: 'Row', props: { gap: 12, wrap: true, children: ['m-exams', 'm-marks'] } },
    { id: 'm-exams', type: 'Metric', props: { label: 'Active Exams', value: examCount } },
    { id: 'm-marks', type: 'Metric', props: { label: 'Marks Recorded', value: marksCount } },
    { id: 'chart-card', type: 'Card', props: { title: markDist.length > 0 ? 'Score Distribution' : 'Exam Status', children: ['chart'] } },
    {
      id: 'chart',
      type: 'Chart',
      props: {
        chartType: 'column',
        title: markDist.length > 0 ? 'Score Bands' : 'Result Status',
        data: chartData,
        xLabel: markDist.length > 0 ? 'Score Band' : 'Status',
        yLabel: markDist.length > 0 ? 'Entries' : 'Exams',
      },
    },
    { id: 'table-card', type: 'Card', props: { title: 'Exams', children: ['table'] } },
    {
      id: 'table',
      type: 'DataTable',
      props: {
        columns: [
          { key: 'name', title: 'Exam' },
          { key: 'term', title: 'Term' },
          { key: 'startsOn', title: 'Start Date' },
          { key: 'schedules', title: 'Schedules' },
          { key: 'resultStatus', title: 'Results' },
        ],
        rows,
        emptyText: 'No exams configured for this school yet.',
      },
    },
    { id: 'link', type: 'ActionLink', props: { label: 'Open Exams', to: '/exams' } },
  ]);

  const message =
    examCount === 0
      ? 'No exams have been created for your school yet.'
      : `Found ${examCount} active exam(s) with ${marksCount} marks entry row(s).`;

  return {
    intent: 'exams',
    toolName: 'query_exams_overview',
    stepName: 'Read exam records',
    toolArgs: { limit: 50 },
    toolResult: { examCount, marksCount },
    message,
    surface,
  };
}

function runDraftNotice(prompt: string): AgentRouteResult {
  const draft = deriveDraftNotice(prompt);
  const surface = makeSurface('draft-notice', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['notice-alert', 'form'] } },
    {
      id: 'notice-alert',
      type: 'Alert',
      props: {
        type: 'info',
        title: 'Review before publishing',
        description: 'No notice has been saved yet. Edit any field below and click Publish Notice to submit.',
      },
    },
    {
      id: 'form',
      type: 'ActionConfirmForm',
      props: {
        title: 'Draft Notice',
        description: 'Submits directly to POST /api/admin/notices only when you confirm.',
        submitLabel: 'Publish Notice',
        method: 'POST',
        endpoint: '/api/admin/notices',
        fields: [
          { name: 'title', label: 'Title', type: 'text', required: true, maxLength: 100 },
          { name: 'content', label: 'Message', type: 'textarea', required: true, maxLength: 255 },
          {
            name: 'audience',
            label: 'Audience',
            type: 'select',
            required: true,
            options: [
              { label: 'All', value: 'all' },
              { label: 'Teachers', value: 'teachers' },
              { label: 'Parents', value: 'parents' },
              { label: 'Students', value: 'students' },
            ],
          },
          { name: 'expiresAt', label: 'Expires At (ISO-8601)', type: 'datetime', required: true },
        ],
        initialValues: draft,
      },
    },
  ]);

  return {
    intent: 'draft_notice',
    toolName: 'prepare_notice_draft',
    stepName: 'Prepare notice draft',
    toolArgs: { audience: draft.audience },
    toolResult: { persisted: false, draft },
    message: 'I drafted a notice for your review. No changes were saved to the database yet.',
    surface,
  };
}

async function runPendingLeaves(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const [countsRes, pendingRes] = await database.batch([
    database
      .prepare('SELECT status, COUNT(*) AS cnt FROM staff_leaves WHERE school_id = ? GROUP BY status LIMIT 50')
      .bind(schoolId),
    database
      .prepare(
        `SELECT
           l.id,
           u.full_name AS employee,
           t.name AS leaveType,
           l.starts_on AS startsOn,
           l.ends_on AS endsOn,
           l.session,
           l.reason
         FROM staff_leaves l
         JOIN users u ON u.id = l.user_id AND u.school_id = l.school_id
         JOIN leave_types t ON t.id = l.leave_type_id AND t.school_id = l.school_id
         WHERE l.school_id = ? AND l.status = 'pending'
         ORDER BY l.starts_on ASC, l.id
         LIMIT 50`,
      )
      .bind(schoolId),
  ]);

  let pending = 0;
  let approved = 0;
  let rejected = 0;
  for (const row of (countsRes.results || []) as Array<{ status: string; cnt: number }>) {
    const cnt = Number(row.cnt ?? 0);
    if (row.status === 'pending') pending = cnt;
    else if (row.status === 'approved') approved = cnt;
    else if (row.status === 'rejected') rejected = cnt;
  }

  const rows = ((pendingRes.results || []) as Array<Record<string, unknown>>).map((row) => ({
    key: String(row.id ?? ''),
    employee: String(row.employee ?? ''),
    leaveType: String(row.leaveType ?? ''),
    dates: `${String(row.startsOn ?? '')} → ${String(row.endsOn ?? '')}`,
    session: String(row.session ?? ''),
    reason: String(row.reason ?? ''),
  }));

  const surface = makeSurface('pending-leaves', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['metrics', 'table-card', 'link'] } },
    { id: 'metrics', type: 'Row', props: { gap: 12, wrap: true, children: ['m-pending', 'm-approved', 'm-rejected'] } },
    { id: 'm-pending', type: 'Metric', props: { label: 'Pending Leaves', value: pending } },
    { id: 'm-approved', type: 'Metric', props: { label: 'Approved', value: approved } },
    { id: 'm-rejected', type: 'Metric', props: { label: 'Rejected', value: rejected } },
    { id: 'table-card', type: 'Card', props: { title: 'Pending Leave Requests', children: ['table'] } },
    {
      id: 'table',
      type: 'DataTable',
      props: {
        columns: [
          { key: 'employee', title: 'Staff Member' },
          { key: 'leaveType', title: 'Type' },
          { key: 'dates', title: 'Dates' },
          { key: 'session', title: 'Session' },
          { key: 'reason', title: 'Reason' },
        ],
        rows,
        emptyText: 'No pending leave requests right now.',
      },
    },
    { id: 'link', type: 'ActionLink', props: { label: 'Review Leaves', to: '/leaves' } },
  ]);

  const message =
    pending === 0
      ? 'There are no pending staff leave requests to review.'
      : `There are ${pending} pending leave request(s) awaiting administrator review (showing up to 50).`;

  return {
    intent: 'pending_leaves',
    toolName: 'query_pending_leaves',
    stepName: 'Read staff leave requests',
    toolArgs: { status: 'pending', limit: 50 },
    toolResult: { pending, approved, rejected, returned: rows.length },
    message,
    surface,
  };
}

async function runDraftHomework(database: D1Database, schoolId: string, prompt: string): Promise<AgentRouteResult> {
  const assignmentsRes = await database
    .prepare(
      `SELECT
         a.id AS value,
         cl.name || ' - ' || se.name || ' · ' || a.subject_name AS label
       FROM teacher_assignments a
       JOIN academic_years y ON y.id = a.academic_year_id AND y.school_id = a.school_id AND y.is_current = 1
       JOIN classes cl ON cl.id = a.class_id AND cl.school_id = a.school_id
       JOIN sections se ON se.id = a.section_id AND se.school_id = a.school_id
       WHERE a.school_id = ?
       ORDER BY cl.name, se.name, a.subject_name
       LIMIT 50`,
    )
    .bind(schoolId)
    .all<{ value: string; label: string }>();

  const assignments = assignmentsRes.results || [];
  const cleaned = prompt
    .replace(/^(please\s+)?(draft|create|write|assign|new)\s+(a\s+)?homework\s*(about|for|on|:|-)?\s*/i, '')
    .trim();
  const title = cleaned
    ? cleaned.slice(0, 90).replace(/^[a-z]/, (ch) => ch.toUpperCase())
    : 'Homework Assignment';
  const description = cleaned
    ? cleaned.slice(0, 500)
    : 'Complete the assigned exercises and submit by the due date.';
  const today = new Date();
  const due = new Date(today.getTime() + 2 * 24 * 60 * 60 * 1000);
  const assignedDate = today.toISOString().slice(0, 10);
  const submissionDate = due.toISOString().slice(0, 10);

  const initialValues = {
    assignmentId: assignments[0]?.value ?? '',
    title,
    description,
    assignedDate,
    submissionDate,
    publicationStatus: 'draft',
  };

  const fields = [
    assignments.length > 0
      ? {
          name: 'assignmentId',
          label: 'Class & Subject',
          type: 'select' as const,
          required: true,
          options: assignments.map((a) => ({ label: a.label, value: a.value })),
        }
      : {
          name: 'assignmentId',
          label: 'Assignment ID',
          type: 'text' as const,
          required: true,
          maxLength: 100,
        },
    { name: 'title', label: 'Title', type: 'text' as const, required: true, maxLength: 100 },
    { name: 'description', label: 'Description', type: 'textarea' as const, required: false, maxLength: 2000 },
    { name: 'assignedDate', label: 'Assigned Date (YYYY-MM-DD)', type: 'text' as const, required: false, maxLength: 10 },
    { name: 'submissionDate', label: 'Submission Date (YYYY-MM-DD)', type: 'text' as const, required: false, maxLength: 10 },
    {
      name: 'publicationStatus',
      label: 'Status',
      type: 'select' as const,
      required: true,
      options: [
        { label: 'Draft', value: 'draft' },
        { label: 'Publish', value: 'publish' },
      ],
    },
  ];

  const surface = makeSurface('draft-homework', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['hw-alert', 'form'] } },
    {
      id: 'hw-alert',
      type: 'Alert',
      props: {
        type: 'info',
        title: 'Review before saving homework',
        description:
          assignments.length > 0
            ? 'No homework has been saved yet. Review the fields below and click Save Homework to submit.'
            : 'No homework has been saved yet. Create a teacher assignment first or enter a valid Assignment ID before submitting.',
      },
    },
    {
      id: 'form',
      type: 'ActionConfirmForm',
      props: {
        title: 'Draft Homework',
        description: 'Submits directly to POST /api/admin/homework only when you confirm.',
        submitLabel: 'Save Homework',
        method: 'POST',
        endpoint: '/api/admin/homework',
        fields,
        initialValues,
      },
    },
  ]);

  return {
    intent: 'draft_homework',
    toolName: 'prepare_homework_draft',
    stepName: 'Prepare homework draft',
    toolArgs: { assignmentOptions: assignments.length },
    toolResult: { persisted: false, draft: initialValues },
    message: 'I drafted a homework assignment for your review. No changes were saved to the database yet.',
    surface,
  };
}

async function runLibraryLoans(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [countsRes, loansRes] = await database.batch([
    database
      .prepare(
        `SELECT
           SUM(CASE WHEN status = 'issued' THEN 1 ELSE 0 END) AS activeLoans,
           SUM(CASE WHEN status = 'issued' AND due_date < ? THEN 1 ELSE 0 END) AS overdueLoans,
           SUM(CASE WHEN status = 'returned' THEN 1 ELSE 0 END) AS returnedLoans
         FROM library_loans
         WHERE school_id = ?`,
      )
      .bind(todayIso, schoolId),
    database
      .prepare(
        `SELECT
           l.id,
           b.title AS bookTitle,
           cp.accession_no AS accessionNo,
           u.full_name AS borrowerName,
           l.issue_date AS issueDate,
           l.due_date AS dueDate,
           CASE WHEN l.status = 'issued' AND l.due_date < ? THEN 'Overdue' ELSE l.status END AS status
         FROM library_loans l
         JOIN library_copies cp ON cp.id = l.copy_id AND cp.school_id = l.school_id
         JOIN library_books b ON b.id = cp.book_id AND b.school_id = cp.school_id
         JOIN library_cards ca ON ca.id = l.card_id AND ca.school_id = l.school_id
         JOIN users u ON u.id = ca.user_id AND u.school_id = ca.school_id
         WHERE l.school_id = ? AND l.status = 'issued'
         ORDER BY l.due_date ASC, l.id
         LIMIT 50`,
      )
      .bind(todayIso, schoolId),
  ]);

  const counts = (countsRes.results?.[0] ?? {}) as {
    activeLoans?: number;
    overdueLoans?: number;
    returnedLoans?: number;
  };
  const activeLoans = Number(counts.activeLoans ?? 0);
  const overdueLoans = Number(counts.overdueLoans ?? 0);
  const returnedLoans = Number(counts.returnedLoans ?? 0);

  const rows = ((loansRes.results || []) as Array<Record<string, unknown>>).map((row) => ({
    key: String(row.id ?? ''),
    bookTitle: String(row.bookTitle ?? ''),
    accessionNo: String(row.accessionNo ?? ''),
    borrowerName: String(row.borrowerName ?? ''),
    dueDate: String(row.dueDate ?? ''),
    status: String(row.status ?? 'issued'),
  }));

  const surface = makeSurface('library-loans', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['metrics', 'table-card', 'link'] } },
    { id: 'metrics', type: 'Row', props: { gap: 12, wrap: true, children: ['m-active', 'm-overdue', 'm-returned'] } },
    { id: 'm-active', type: 'Metric', props: { label: 'Active Loans', value: activeLoans } },
    { id: 'm-overdue', type: 'Metric', props: { label: 'Overdue', value: overdueLoans } },
    { id: 'm-returned', type: 'Metric', props: { label: 'Returned', value: returnedLoans } },
    { id: 'table-card', type: 'Card', props: { title: 'Active & Overdue Loans', children: ['table'] } },
    {
      id: 'table',
      type: 'DataTable',
      props: {
        columns: [
          { key: 'bookTitle', title: 'Book' },
          { key: 'accessionNo', title: 'Accession #' },
          { key: 'borrowerName', title: 'Borrower' },
          { key: 'dueDate', title: 'Due Date' },
          { key: 'status', title: 'Status' },
        ],
        rows,
        emptyText: 'No active library loans right now.',
      },
    },
    { id: 'link', type: 'ActionLink', props: { label: 'Open Library', to: '/library' } },
  ]);

  const message =
    activeLoans === 0
      ? 'There are currently no active library loans.'
      : `Library summary: ${activeLoans} active loan(s), ${overdueLoans} overdue, ${returnedLoans} returned.`;

  return {
    intent: 'library_loans',
    toolName: 'query_library_loans',
    stepName: 'Read library loans',
    toolArgs: { limit: 50 },
    toolResult: { activeLoans, overdueLoans, returnedLoans, returned: rows.length },
    message,
    surface,
  };
}

async function runOverview(database: D1Database, schoolId: string): Promise<AgentRouteResult> {
  const [students, teachers, classes, attendance, invoices, exams, notices] = await database.batch([
    database.prepare('SELECT COUNT(*) AS cnt FROM students WHERE school_id = ?').bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM teachers WHERE school_id = ?').bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM classes WHERE school_id = ?').bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM attendance WHERE school_id = ?').bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM fee_invoices WHERE school_id = ?').bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM exams WHERE school_id = ? AND archived_at IS NULL').bind(schoolId),
    database.prepare('SELECT COUNT(*) AS cnt FROM notices WHERE school_id = ?').bind(schoolId),
  ]);

  const countOf = (res: D1Result) => Number((res.results?.[0] as { cnt?: number } | undefined)?.cnt ?? 0);

  const rows = [
    { key: 'students', module: 'Students', count: countOf(students), status: countOf(students) > 0 ? 'Active' : 'Empty' },
    { key: 'teachers', module: 'Teachers', count: countOf(teachers), status: countOf(teachers) > 0 ? 'Active' : 'Empty' },
    { key: 'classes', module: 'Classes', count: countOf(classes), status: countOf(classes) > 0 ? 'Active' : 'Empty' },
    { key: 'attendance', module: 'Attendance', count: countOf(attendance), status: countOf(attendance) > 0 ? 'Active' : 'Empty' },
    { key: 'fee_invoices', module: 'Fee Invoices', count: countOf(invoices), status: countOf(invoices) > 0 ? 'Active' : 'Empty' },
    { key: 'exams', module: 'Exams', count: countOf(exams), status: countOf(exams) > 0 ? 'Active' : 'Empty' },
    { key: 'notices', module: 'Notices', count: countOf(notices), status: countOf(notices) > 0 ? 'Active' : 'Empty' },
  ];

  const totalRecords = rows.reduce((sum, r) => sum + r.count, 0);
  const populatedModules = rows.filter((r) => r.count > 0).length;

  const chartData = capChartData(rows.map((r) => ({ label: r.module, value: r.count })));

  const surface = makeSurface('module-overview', 'root', [
    { id: 'root', type: 'Column', props: { gap: 12, children: ['metrics', 'chart-card', 'table-card'] } },
    { id: 'metrics', type: 'Row', props: { gap: 12, wrap: true, children: ['m-modules', 'm-records'] } },
    { id: 'm-modules', type: 'Metric', props: { label: 'Populated Modules', value: populatedModules, suffix: `/ ${rows.length}` } },
    { id: 'm-records', type: 'Metric', props: { label: 'Total Core Records', value: totalRecords } },
    { id: 'chart-card', type: 'Card', props: { title: 'Records by Module', children: ['chart'] } },
    {
      id: 'chart',
      type: 'Chart',
      props: {
        chartType: 'bar',
        title: 'Module Record Counts',
        data: chartData,
        xLabel: 'Records',
        yLabel: 'Module',
      },
    },
    { id: 'table-card', type: 'Card', props: { title: 'Module Record Counts', children: ['table'] } },
    {
      id: 'table',
      type: 'DataTable',
      props: {
        columns: [
          { key: 'module', title: 'Module' },
          { key: 'count', title: 'Records' },
          { key: 'status', title: 'Status' },
        ],
        rows,
        emptyText: 'No modules found.',
      },
    },
  ]);

  const message =
    totalRecords === 0
      ? 'All core modules currently have 0 records. Try checking fee readiness or drafting a notice to get started.'
      : `Overview ready: ${populatedModules}/${rows.length} modules have data (${totalRecords} total core records).`;

  return {
    intent: 'overview',
    toolName: 'query_module_overview',
    stepName: 'Read module counts',
    toolArgs: {},
    toolResult: { populatedModules, totalModules: rows.length, totalRecords },
    message,
    surface,
  };
}

export async function routeAgentPrompt(
  database: D1Database,
  schoolId: string,
  prompt: string,
): Promise<AgentRouteResult> {
  const intent = classifyIntent(prompt);
  switch (intent) {
    case 'attendance':
      return runAttendance(database, schoolId);
    case 'fees':
      return runFees(database, schoolId);
    case 'id_cards':
      return runIdCards(database, schoolId);
    case 'exams':
      return runExams(database, schoolId);
    case 'draft_notice':
      return runDraftNotice(prompt);
    case 'pending_leaves':
      return runPendingLeaves(database, schoolId);
    case 'draft_homework':
      return runDraftHomework(database, schoolId, prompt);
    case 'library_loans':
      return runLibraryLoans(database, schoolId);
    case 'overview':
    default:
      return runOverview(database, schoolId);
  }
}
