-- Persistent school-owned certificate designs and built-in template overrides.
CREATE TABLE certificate_designs (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id),
  key TEXT NOT NULL,           -- built-in id (e.g. 'pdfme-certificate-blue') when overriding, or custom slug/uuid
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL CHECK(category IN ('Official pdfme','Academic','Award','Formal','Custom')),
  orientation TEXT NOT NULL CHECK(orientation IN ('landscape','portrait')),
  accent_color TEXT NOT NULL DEFAULT '#1e3a8a',
  background_color TEXT NOT NULL DEFAULT '#ffffff',
  template_json TEXT NOT NULL, -- JSON string of pdfme Template (validated, <= 500 KB)
  is_override INTEGER NOT NULL DEFAULT 0 CHECK(is_override IN (0,1)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(school_id, key)
);
CREATE INDEX certificate_designs_school ON certificate_designs(school_id, updated_at DESC);
