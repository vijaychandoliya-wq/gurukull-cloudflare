import type {Hono} from 'hono';
import {db,requireAuth,requireRole,type AppEnv,type ApiContext} from './context.js';
import {fail} from './security.js';
import {audit} from './management-common.js';

const EXPORT_ROW_CAP = 10000;

interface Dataset {
  title: string;
  sql: string;
  order: string;
}

const DATASETS: Record<string, Dataset> = {
  students: {
    title: 'Students',
    sql: `SELECT u.id,u.full_name AS fullName,u.email,u.mobile,u.status,e.admission_no AS admissionNo,e.roll_no AS rollNo,cl.name||' - '||se.name AS className,p.gender,p.dob AS dateOfBirth,p.blood_group AS bloodGroup,p.city FROM students e JOIN users u ON u.id=e.user_id AND u.school_id=e.school_id LEFT JOIN user_profiles p ON p.user_id=u.id AND p.school_id=u.school_id LEFT JOIN classes cl ON cl.id=e.class_id AND cl.school_id=e.school_id LEFT JOIN sections se ON se.id=e.section_id AND se.class_id=e.class_id AND se.school_id=e.school_id WHERE e.school_id=?`,
    order: 'ORDER BY u.full_name,u.id',
  },
  teachers: {
    title: 'Teachers',
    sql: `SELECT u.id,u.full_name AS fullName,u.email,u.mobile,u.status,e.employee_code AS employeeId,e.designation,e.job_type AS jobType,e.qualification,e.joining_date AS joiningDate,p.gender,p.dob AS dateOfBirth,p.blood_group AS bloodGroup,p.city FROM teachers e JOIN users u ON u.id=e.user_id AND u.school_id=e.school_id LEFT JOIN user_profiles p ON p.user_id=u.id AND p.school_id=u.school_id WHERE e.school_id=?`,
    order: 'ORDER BY u.full_name,u.id',
  },
  staff: {
    title: 'Staff',
    sql: `SELECT u.id,u.full_name AS fullName,u.email,u.mobile,u.status,s.employee_code AS employeeId,s.designation,s.joining_date AS joiningDate FROM staff_profiles s JOIN users u ON u.id=s.user_id AND u.school_id=u.school_id WHERE s.school_id=?`,
    order: 'ORDER BY u.full_name,u.id',
  },
  parents: {
    title: 'Parents',
    sql: `SELECT u.id,u.full_name AS fullName,u.email,COALESCE(pp.contact_mobile,u.mobile) AS mobile,u.status,(SELECT COUNT(*) FROM parent_student_links l WHERE l.school_id=u.school_id AND l.parent_user_id=u.id) AS childrenCount FROM users u LEFT JOIN parent_profiles pp ON pp.school_id=u.school_id AND pp.user_id=u.id WHERE u.school_id=? AND u.user_type='parent'`,
    order: 'ORDER BY u.full_name,u.id',
  },
  notices: {
    title: 'Notices',
    sql: `SELECT n.id,n.title,n.message,n.audience_scope AS audience,cl.name||' - '||se.name AS className,strftime('%Y-%m-%d %H:%M',n.publish_date) AS publishedAt,strftime('%Y-%m-%d %H:%M',n.expires_at) AS expiresAt,n.version,CASE WHEN n.archived_at IS NOT NULL THEN 'archived' ELSE 'active' END AS lifecycle FROM notices n LEFT JOIN sections se ON se.id=n.section_id AND se.school_id=n.school_id LEFT JOIN classes cl ON cl.id=se.class_id AND cl.school_id=n.school_id WHERE n.school_id=?`,
    order: 'ORDER BY n.publish_date DESC,n.id',
  },
  exams: {
    title: 'Exams',
    sql: `SELECT e.id,e.name,e.term,e.starts_on AS startsOn,e.ends_on AS endsOn,e.status,e.version,CASE WHEN e.archived_at IS NOT NULL THEN 'archived' ELSE 'active' END AS lifecycle FROM exams e WHERE e.school_id=?`,
    order: 'ORDER BY e.starts_on,e.id',
  },
  fee_invoices: {
    title: 'Fee invoices',
    sql: `SELECT fi.invoice_no AS invoiceNo,u.full_name AS studentName,s.admission_no AS admissionNo,s.roll_no AS rollNo,cl.name||' - '||sec.name AS className,fg.name AS feeName,fi.amount_paise AS billedMinor,fi.paid_minor AS paidMinor,fi.concession_minor AS concessionMinor,fi.amount_paise-fi.paid_minor-fi.concession_minor AS balanceMinor,fi.currency,fi.due_on AS dueOn,fi.status FROM fee_invoice_balances fi JOIN students s ON s.id=fi.student_id AND s.school_id=fi.school_id JOIN users u ON u.id=s.user_id AND u.school_id=fi.school_id JOIN fee_groups fg ON fg.id=fi.fee_group_id AND fg.school_id=fi.school_id LEFT JOIN classes cl ON cl.id=s.class_id AND cl.school_id=fi.school_id LEFT JOIN sections sec ON sec.id=s.section_id AND sec.school_id=fi.school_id WHERE fi.school_id=?`,
    order: 'ORDER BY fi.due_on,fi.invoice_no',
  },
  fee_receipts: {
    title: 'Fee receipts',
    sql: `SELECT l.receipt_no AS receiptNo,i.invoice_no AS invoiceNo,l.entry_type AS entryType,u.full_name AS studentName,s.admission_no AS admissionNo,g.name AS feeName,l.amount_minor AS amountMinor,l.concession_minor AS concessionMinor,l.currency,l.payment_mode AS paymentMode,l.transaction_ref AS transactionRef,l.paid_on AS paidOn,l.remarks,a.full_name AS recordedBy FROM fee_ledger_entries l JOIN fee_invoices i ON i.id=l.invoice_id AND i.school_id=l.school_id JOIN students s ON s.id=l.student_id AND s.school_id=l.school_id JOIN users u ON u.id=s.user_id AND u.school_id=l.school_id JOIN fee_groups g ON g.id=i.fee_group_id AND g.school_id=l.school_id JOIN users a ON a.id=l.created_by AND a.school_id=l.school_id WHERE l.school_id=?`,
    order: 'ORDER BY l.created_at DESC,l.id',
  },
  staff_leaves: {
    title: 'Staff leave',
    sql: `SELECT l.starts_on AS startsOn,l.ends_on AS endsOn,l.session,lt.name AS leaveType,u.full_name AS employeeName,l.reason,l.status,COALESCE(rv.full_name,'') AS reviewedBy,l.created_at AS createdAt FROM staff_leaves l JOIN users u ON u.id=l.user_id AND u.school_id=l.school_id JOIN leave_types lt ON lt.id=l.leave_type_id AND lt.school_id=l.school_id LEFT JOIN users rv ON rv.id=l.reviewed_by AND rv.school_id=l.school_id WHERE l.school_id=?`,
    order: 'ORDER BY l.starts_on DESC,l.id',
  },
  attendance: {
    title: 'Attendance',
    sql: `SELECT a.calendar_date AS date,a.session,a.status,u.full_name AS studentName,s.admission_no AS admissionNo,cl.name||' - '||se.name AS className,a.recorded_by,a.updated_at AS updatedAt FROM attendance a JOIN students s ON s.id=a.student_id AND s.school_id=a.school_id JOIN users u ON u.id=s.user_id AND u.school_id=a.school_id LEFT JOIN classes cl ON cl.id=a.class_id AND cl.school_id=a.school_id LEFT JOIN sections se ON se.id=a.section_id AND se.class_id=a.class_id AND se.school_id=a.school_id WHERE a.school_id=?`,
    order: 'ORDER BY a.calendar_date DESC,a.session,u.full_name',
  },
  library_loans: {
    title: 'Library loans',
    sql: `SELECT l.issue_date AS issuedOn,l.due_date AS dueOn,l.status,b.title AS bookTitle,b.author,cp.accession_no AS accessionNo,ca.card_no AS cardNo,u.full_name AS borrowerName,l.closure_reason AS closureReason FROM library_loans l JOIN users u ON u.id=l.card_id AND u.school_id=l.school_id JOIN library_cards ca ON ca.id=l.card_id AND ca.school_id=l.school_id JOIN library_copies cp ON cp.id=l.copy_id AND cp.school_id=l.school_id JOIN library_books b ON b.id=cp.book_id AND b.school_id=cp.school_id WHERE l.school_id=?`,
    order: 'ORDER BY l.issue_date DESC,l.id',
  },
  inventory_items: {
    title: 'Inventory',
    sql: `SELECT i.name,i.quantity,i.reorder_level,i.unit,i.currency,CASE WHEN i.quantity=0 THEN 'out_of_stock' WHEN i.quantity<=i.reorder_level THEN 'low_stock' ELSE 'in_stock' END AS stockState,i.updated_at AS updatedAt FROM inventory_items i WHERE i.school_id=?`,
    order: 'ORDER BY i.name,i.id',
  },
  transport_assignments: {
    title: 'Transport assignments',
    sql: `SELECT u.full_name AS studentName,s.admission_no AS admissionNo,r.name AS routeName,v.vehicle_number AS vehicleNumber,v.driver_name AS driverName,st.name AS stopName,st.pickup_time AS pickupTime,st.drop_time AS dropTime,st.fare_minor AS fareMinor,r.currency,a.archived_at IS NULL AS active FROM transport_assignments a JOIN students s ON s.id=a.student_id AND s.school_id=a.school_id JOIN users u ON u.id=s.user_id AND u.school_id=u.school_id JOIN transport_routes r ON r.id=a.route_id AND r.school_id=a.school_id JOIN transport_vehicles v ON v.id=r.vehicle_id AND v.school_id=r.school_id JOIN transport_stops st ON st.id=a.stop_id AND st.school_id=a.school_id AND st.route_id=r.id WHERE a.school_id=?`,
    order: 'ORDER BY u.full_name,a.id',
  },
  visitors: {
    title: 'Reception visitors',
    sql: `SELECT v.visit_date AS date,v.entry_time AS entryTime,v.exit_time AS exitTime,v.name,v.contact_number,v.purpose,v.relation,v.student_relation AS studentRelation,v.relation_name AS relationName,e.full_name AS employeeName,cl.name||' - '||se.name AS studentClass FROM visitor_logs v JOIN users e ON e.id=v.employee_id AND e.school_id=v.school_id LEFT JOIN students st ON st.id=v.student_id AND st.school_id=v.school_id LEFT JOIN users su ON su.id=st.user_id AND su.school_id=v.school_id LEFT JOIN classes cl ON cl.id=st.class_id AND cl.school_id=v.school_id LEFT JOIN sections se ON se.id=st.section_id AND se.school_id=v.school_id WHERE v.school_id=?`,
    order: 'ORDER BY v.visit_date DESC,v.entry_time DESC,v.id',
  },
  discipline: {
    title: 'Student conduct',
    sql: `SELECT d.incident_date AS incidentDate,d.incident_time AS incidentTime,d.type,d.incident_detail,d.response,d.action_taken AS actionTaken,CASE WHEN d.visible_to_parents=1 THEN 'visible' ELSE 'internal' END AS parentVisibility,u.full_name AS studentName,s.admission_no AS admissionNo,tu.full_name AS reportedBy,COALESCE(d.archived_at IS NULL,'') AS active FROM student_conduct d JOIN students s ON s.id=d.student_id AND s.school_id=d.school_id JOIN users u ON u.id=s.user_id AND u.school_id=u.school_id JOIN users tu ON tu.id=d.teacher_user_id AND tu.school_id=d.school_id WHERE d.school_id=?`,
    order: 'ORDER BY d.incident_date DESC,d.incident_time DESC,d.id',
  },
  users: {
    title: 'Accounts',
    sql: `SELECT u.id,u.full_name AS name,u.email,COALESCE(pp.contact_mobile,u.mobile) AS mobile,u.user_type AS type,u.status FROM users u LEFT JOIN parent_profiles pp ON pp.user_id=u.id AND pp.school_id=u.school_id WHERE u.school_id=? ORDER BY u.user_type,u.full_name`,
    order: '',
  },
};

export function buildCsv(rows: Record<string, unknown>[]): string {
  const keys = rows.length ? Object.keys(rows[0]) : [];
  const quote = (value: unknown) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const lines = [keys.join(',')];
  for (const row of rows) lines.push(keys.map((k) => quote(row[k])).join(','));
  return lines.join('\n');
}

export function exportDatasets() {
  return Object.entries(DATASETS).map(([id, dataset]) => ({id, title: dataset.title}));
}

async function runExport(c: ApiContext, datasetId: string) {
  const dataset = DATASETS[datasetId];
  if (!dataset) fail(404, 'EXPORT_DATASET_NOT_FOUND');
  const u = requireRole(c, 'admin');
  const result = await db(c).prepare(dataset.sql + ' ' + dataset.order + ` LIMIT ${EXPORT_ROW_CAP}`).bind(u.school_id).all<Record<string, unknown>>();
  if (!result.success) fail(503, 'EXPORT_READ_FAILED');
  const rows = result.results;
  const body = rows.length ? ("\uFEFF" + buildCsv(rows)) : "";
  await audit(c, 'export_csv', 'data', datasetId);
  c.header('content-type', 'text/csv; charset=utf-8');
  c.header('content-disposition', `attachment; filename="${c.get('school').slug}-${datasetId}.csv"`);
  c.header('x-export-rows', String(rows.length));
  c.header('x-export-capped', String(rows.length >= EXPORT_ROW_CAP));
  return c.body(body || '"(no records)"');
}

export function registerExportManagement(app: Hono<AppEnv>) {
  app.get('/api/admin/export', requireAuth, c => {
    requireRole(c, 'admin');
    return c.json({data: {datasets: exportDatasets(), rowCap: EXPORT_ROW_CAP}});
  });
  app.get('/api/admin/export/:dataset', requireAuth, c => runExport(c, c.req.param('dataset')));
}


