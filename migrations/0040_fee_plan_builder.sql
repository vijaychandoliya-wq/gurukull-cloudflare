-- Multi-head plans extend existing structures without rewriting issued invoices.
CREATE TABLE fee_plans (
 id TEXT PRIMARY KEY,
 school_id TEXT NOT NULL REFERENCES schools(id),
 academic_year_id TEXT NOT NULL REFERENCES academic_years(id),
 name TEXT NOT NULL,
 term TEXT,
 currency TEXT NOT NULL,
 starts_on TEXT NOT NULL,
 due_on TEXT NOT NULL CHECK(due_on>=starts_on),
 status TEXT NOT NULL CHECK(status IN ('active','inactive')),
 created_by TEXT NOT NULL REFERENCES users(id),
 created_at INTEGER NOT NULL,
 version INTEGER NOT NULL DEFAULT 1 CHECK(version>0),
 archived_at INTEGER
);
ALTER TABLE fee_structures ADD COLUMN plan_id TEXT REFERENCES fee_plans(id);
ALTER TABLE fee_structures ADD COLUMN is_optional INTEGER NOT NULL DEFAULT 0 CHECK(is_optional IN (0,1));
CREATE INDEX fee_structures_plan ON fee_structures(school_id,plan_id);
CREATE TRIGGER fee_plan_tenant_insert BEFORE INSERT ON fee_plans
WHEN NOT EXISTS(SELECT 1 FROM academic_years WHERE id=NEW.academic_year_id AND school_id=NEW.school_id)
 OR NOT EXISTS(SELECT 1 FROM users WHERE id=NEW.created_by AND school_id=NEW.school_id AND user_type='admin')
BEGIN SELECT RAISE(ABORT,'TENANT_RELATIONSHIP'); END;
CREATE TRIGGER fee_structure_plan_insert BEFORE INSERT ON fee_structures
WHEN NEW.plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM fee_plans WHERE id=NEW.plan_id AND school_id=NEW.school_id AND academic_year_id=NEW.academic_year_id)
BEGIN SELECT RAISE(ABORT,'TENANT_RELATIONSHIP'); END;
CREATE TRIGGER fee_structure_plan_update BEFORE UPDATE ON fee_structures
WHEN NEW.plan_id IS NOT OLD.plan_id OR (NEW.plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM fee_plans WHERE id=NEW.plan_id AND school_id=NEW.school_id AND academic_year_id=NEW.academic_year_id))
BEGIN SELECT RAISE(ABORT,'TENANT_RELATIONSHIP'); END;

-- Hosted checkout URL is provided by the connected gateway, never invented.
ALTER TABLE fee_payment_intents ADD COLUMN checkout_url TEXT;
CREATE UNIQUE INDEX fee_payment_intents_provider_ref ON fee_payment_intents(provider_ref) WHERE provider_ref IS NOT NULL;

-- Recheck queued invoice versions at dispatch, so a paid/adjusted balance is not sent from old text.
ALTER TABLE fee_reminders ADD COLUMN invoice_version INTEGER;
CREATE INDEX IF NOT EXISTS fee_reminders_invoice ON fee_reminders(school_id,invoice_id,created_at);
