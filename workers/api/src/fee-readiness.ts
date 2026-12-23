import type { Hono } from 'hono';
import { db, requireAuth, requireRole, type AppEnv } from './context.js';

export const READINESS_SQL = {
  config: 'SELECT currency,timezone,address,configuration_verified_at AS verifiedAt FROM school_configuration WHERE school_id=?',
  year: 'SELECT id,name FROM academic_years WHERE school_id=? AND is_current=1',
  policy: 'SELECT p.currency,EXISTS(SELECT 1 FROM fee_invoices i WHERE i.school_id=p.school_id AND i.academic_year_id=p.academic_year_id) AS locked FROM finance_policy p JOIN academic_years y ON y.id=p.academic_year_id AND y.school_id=p.school_id AND y.is_current=1 WHERE p.school_id=?',
  heads: 'SELECT COUNT(*) AS n FROM fee_groups WHERE school_id=? AND archived_at IS NULL',
  plans: `SELECT (SELECT COUNT(*) FROM fee_plans p JOIN academic_years y ON y.id=p.academic_year_id AND y.school_id=p.school_id AND y.is_current=1 WHERE p.school_id=? AND p.archived_at IS NULL AND p.status='active')
  +(SELECT COUNT(*) FROM fee_structures f JOIN fee_groups g ON g.id=f.fee_group_id AND g.school_id=f.school_id JOIN academic_years y ON y.id=f.academic_year_id AND y.school_id=f.school_id AND y.is_current=1 WHERE f.school_id=? AND f.plan_id IS NULL AND f.archived_at IS NULL AND f.status='active' AND g.name<>'Migration & Arrears') AS n`,
  gateway: 'SELECT enabled FROM fee_payment_gateways WHERE school_id=? AND provider=\'razorpay\'',
  sender: 'SELECT 1 AS present FROM school_whatsapp_drafts WHERE school_id=?',
  consent: "SELECT COUNT(*) AS n FROM whatsapp_consent_records WHERE school_id=? AND purpose='fee_reminder' AND state='granted'",
} as const;

type Step = { key: string; status: 'done' | 'todo' | 'blocked'; blockedBy: string[]; count: number | null };

export function buildReadiness(r: { config?: any; year?: any; policy?: any; heads: number; plans: number; gateway?: any; sender?: any; consent: number }) {
  const currencyDone = !!r.config?.currency && !!r.config?.verifiedAt;
  const yearDone = !!r.year;
  const policyDone = !!r.policy && r.policy.currency === r.config?.currency;
  const step = (key: string, done: boolean, needs: [string, boolean][], count: number | null = null): Step => {
    const blockedBy = needs.filter(([, ok]) => !ok).map(([name]) => name);
    return { key, status: done ? 'done' : blockedBy.length ? 'blocked' : 'todo', blockedBy: done ? [] : blockedBy, count };
  };
  return {
    academicYear: r.year ? { id: r.year.id, label: r.year.name } : null,
    currency: r.config?.currency ?? null,
    policyLocked: !!r.policy?.locked,
    steps: [
      step('currency', currencyDone, []),
      step('year', yearDone, []),
      step('numbering', policyDone, [['currency', currencyDone], ['year', yearDone]]),
      step('heads', r.heads > 0, [['currency', currencyDone]], r.heads),
      step('plan', r.plans > 0, [['numbering', policyDone], ['heads', r.heads > 0]], r.plans),
    ],
    optional: {
      gateway: !r.gateway ? 'not_connected' : r.gateway.enabled ? 'connected' : 'test_required',
      whatsappSender: !!r.sender,
      consentGrants: r.consent,
    },
  };
}

export function registerFeeReadiness(app: Hono<AppEnv>) {
  app.get('/api/admin/fees/readiness', requireAuth, async c => {
    const u = requireRole(c, 'admin'); const s = u.school_id; const d = db(c);
    const [config, year, policy, heads, plans, gateway, sender, consent] = await d.batch([
      d.prepare(READINESS_SQL.config).bind(s), d.prepare(READINESS_SQL.year).bind(s), d.prepare(READINESS_SQL.policy).bind(s),
      d.prepare(READINESS_SQL.heads).bind(s), d.prepare(READINESS_SQL.plans).bind(s, s), d.prepare(READINESS_SQL.gateway).bind(s),
      d.prepare(READINESS_SQL.sender).bind(s), d.prepare(READINESS_SQL.consent).bind(s),
    ]);
    const one = (r: any) => r.results?.[0];
    c.header('Cache-Control', 'no-store');
    return c.json({ data: buildReadiness({ config: one(config), year: one(year), policy: one(policy), heads: one(heads)?.n ?? 0, plans: one(plans)?.n ?? 0, gateway: one(gateway), sender: one(sender), consent: one(consent)?.n ?? 0 }) });
  });
}
