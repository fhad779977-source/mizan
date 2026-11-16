-- نظام شقتي برو المالي الداخلي — المخطط الأساسي
-- كل المبالغ بالهللة (INTEGER) لتفادي أخطاء الكسور. 1 ريال = 100 هللة.
-- الحذف ممنوع على الجداول المالية وسجل التدقيق بقوادح (triggers). الغلط يُلغى بقيد عكسي.

PRAGMA foreign_keys = ON;

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE users (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  name             TEXT NOT NULL,
  email            TEXT UNIQUE,
  phone            TEXT UNIQUE,
  role             TEXT NOT NULL CHECK (role IN ('ceo','partner','accountant','pr_cs','data_entry')),
  password_hash    TEXT NOT NULL,
  password_salt    TEXT NOT NULL,
  password_iter    INTEGER NOT NULL,
  must_change_pw   INTEGER NOT NULL DEFAULT 1,
  active           INTEGER NOT NULL DEFAULT 1,
  failed_attempts  INTEGER NOT NULL DEFAULT 0,
  locked_until     TEXT,
  staff_id         INTEGER REFERENCES staff(id),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  csrf        TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  last_seen   TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  ip          TEXT,
  user_agent  TEXT,
  revoked     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- أعضاء الفريق (من خطة الربع الأول: فريق التشغيل)
CREATE TABLE staff (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  title      TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1,
  sort       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE subscribers (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL,
  category     TEXT NOT NULL CHECK (category IN ('وسيط','مكتب','شركة','مالك','مقدم خدمة')),
  phone        TEXT,
  fal_license  TEXT,
  staff_id     INTEGER REFERENCES staff(id),
  stage        TEXT NOT NULL DEFAULT 'تواصل' CHECK (stage IN ('تواصل','تحقق','مفعّل','مدفوع')),
  district     TEXT,
  notes        TEXT,
  activated_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  created_by   INTEGER REFERENCES users(id)
);
CREATE INDEX idx_subscribers_stage ON subscribers(stage);
CREATE INDEX idx_subscribers_staff ON subscribers(staff_id);
CREATE INDEX idx_subscribers_category ON subscribers(category);

CREATE TABLE stage_history (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id),
  from_stage    TEXT,
  to_stage      TEXT NOT NULL,
  at            TEXT NOT NULL,
  by_user       INTEGER REFERENCES users(id)
);
CREATE INDEX idx_stage_history_sub ON stage_history(subscriber_id);
CREATE INDEX idx_stage_history_at ON stage_history(at);

CREATE TABLE contact_log (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id INTEGER NOT NULL REFERENCES subscribers(id),
  at            TEXT NOT NULL,
  channel       TEXT NOT NULL,
  note          TEXT NOT NULL,
  by_user       INTEGER REFERENCES users(id)
);
CREATE INDEX idx_contact_log_sub ON contact_log(subscriber_id);

-- جدول الباقات (من «خطة الربع الأول 2027» القسم ج + «المدخلات»)
CREATE TABLE packages (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL UNIQUE,
  category_group  TEXT NOT NULL CHECK (category_group IN ('وسطاء','مكاتب','شركات ومطورون','ملاك')),
  tier            TEXT NOT NULL,
  duration_months INTEGER NOT NULL CHECK (duration_months > 0),
  price           INTEGER,               -- بالهللة قبل الضريبة. NULL = بانتظار التسعير
  price_status    TEXT NOT NULL DEFAULT 'معتمد',
  active          INTEGER NOT NULL DEFAULT 1,
  sort            INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE subscriptions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  subscriber_id    INTEGER NOT NULL REFERENCES subscribers(id),
  package_id       INTEGER NOT NULL REFERENCES packages(id),
  package_name     TEXT NOT NULL,
  category_group   TEXT NOT NULL,
  duration_months  INTEGER NOT NULL,
  list_price       INTEGER NOT NULL,
  discount_pct     REAL NOT NULL DEFAULT 0,
  discount_amount  INTEGER NOT NULL DEFAULT 0,
  net_amount       INTEGER NOT NULL,      -- قبل الضريبة بعد الخصم
  vat_amount       INTEGER NOT NULL,
  total_amount     INTEGER NOT NULL,
  payment_date     TEXT NOT NULL,         -- YYYY-MM-DD
  payment_method   TEXT NOT NULL CHECK (payment_method IN ('بوابة الدفع','تحويل بنكي','نقدًا')),
  payment_ref      TEXT,
  start_date       TEXT NOT NULL,
  end_date         TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'قائم' CHECK (status IN ('قائم','ملغى','قيد عكسي')),
  reverses_id      INTEGER REFERENCES subscriptions(id),
  reversal_reason  TEXT,
  notes            TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL
);
CREATE INDEX idx_subscriptions_date ON subscriptions(payment_date);
CREATE INDEX idx_subscriptions_sub ON subscriptions(subscriber_id);
CREATE INDEX idx_subscriptions_end ON subscriptions(end_date);

-- الدخل الإضافي: كل مصدر بحسابه
CREATE TABLE extra_income (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  source           TEXT NOT NULL CHECK (source IN ('شقتي كلين','شقتي صيانة','شقتي نقل','شقتي تأثيث','شقتي مزايا','الطلبات الخاصة','شركاء النجاح','ترند الرياض')),
  subscriber_id    INTEGER REFERENCES subscribers(id),
  description      TEXT,
  deal_value       INTEGER,               -- الطلبات الخاصة: قيمة البيع
  commission       INTEGER,               -- الطلبات الخاصة: العمولة المحصلة
  share_pct        REAL,                  -- الطلبات الخاصة: نسبة حصة المنصة
  net_amount       INTEGER NOT NULL,
  vat_amount       INTEGER NOT NULL,
  total_amount     INTEGER NOT NULL,
  service_months   INTEGER NOT NULL DEFAULT 0, -- 12 لشقتي خدمات ومزايا، 0 = يتحقق عند التحصيل
  income_date      TEXT NOT NULL,
  payment_method   TEXT NOT NULL CHECK (payment_method IN ('بوابة الدفع','تحويل بنكي','نقدًا')),
  payment_ref      TEXT,
  status           TEXT NOT NULL DEFAULT 'قائم' CHECK (status IN ('قائم','ملغى','قيد عكسي')),
  reverses_id      INTEGER REFERENCES extra_income(id),
  reversal_reason  TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL
);
CREATE INDEX idx_extra_income_date ON extra_income(income_date);

-- بنود المصاريف بنفس بنود ورقة «التدفق النقدي»
CREATE TABLE expense_categories (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  name            TEXT NOT NULL UNIQUE,
  plan_metric     TEXT,                  -- مفتاح الميزانية الشهرية في plan_monthly
  monthly_budget  INTEGER NOT NULL DEFAULT 0,
  is_fixed        INTEGER NOT NULL DEFAULT 0,
  fixed_amount    INTEGER NOT NULL DEFAULT 0,
  fixed_start     TEXT,                  -- YYYY-MM أول شهر للإضافة التلقائية
  is_salary       INTEGER NOT NULL DEFAULT 0,
  in_pl           INTEGER NOT NULL DEFAULT 1,  -- سداد الضريبة لا يدخل قائمة الدخل
  active          INTEGER NOT NULL DEFAULT 1,
  sort            INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE expenses (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id      INTEGER NOT NULL REFERENCES expense_categories(id),
  amount           INTEGER NOT NULL,
  expense_date     TEXT NOT NULL,
  period           TEXT NOT NULL,          -- YYYY-MM
  vendor           TEXT,
  description      TEXT,
  payment_method   TEXT,
  receipt_key      TEXT,
  receipt_name     TEXT,
  receipt_type     TEXT,
  is_recurring     INTEGER NOT NULL DEFAULT 0,
  status           TEXT NOT NULL DEFAULT 'قائم' CHECK (status IN ('قائم','ملغى','قيد عكسي')),
  reverses_id      INTEGER REFERENCES expenses(id),
  reversal_reason  TEXT,
  created_by       INTEGER REFERENCES users(id),
  created_at       TEXT NOT NULL
);
CREATE INDEX idx_expenses_period ON expenses(period);
CREATE UNIQUE INDEX idx_expenses_recurring_once ON expenses(category_id, period) WHERE is_recurring = 1 AND reverses_id IS NULL;

-- بوابة الدفع والبنك (بديل ورقة «المتابعة الشهرية»)
CREATE TABLE gateway_months (
  period          TEXT PRIMARY KEY,       -- YYYY-MM
  invoices_count  INTEGER,
  invoices_net    INTEGER,
  gateway_total   INTEGER,
  gateway_fees    INTEGER,
  bank_deposit    INTEGER,
  bank_balance    INTEGER,
  unique_listings INTEGER,
  notes           TEXT,
  updated_by      INTEGER REFERENCES users(id),
  updated_at      TEXT NOT NULL
);

-- المستهدف الشهري المستورد من ملف الخطة
CREATE TABLE plan_monthly (
  year    INTEGER NOT NULL,
  month   INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  metric  TEXT NOT NULL,
  value   REAL NOT NULL,
  PRIMARY KEY (year, month, metric)
);

CREATE TABLE plan_imports (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  file_name   TEXT,
  sha256      TEXT,
  summary     TEXT,
  imported_by INTEGER REFERENCES users(id),
  imported_at TEXT NOT NULL
);

-- أهداف التفعيل لكل موظف (من «خطة الربع الأول 2027»)
CREATE TABLE staff_targets (
  staff_id  INTEGER NOT NULL REFERENCES staff(id),
  category  TEXT NOT NULL,
  year      INTEGER NOT NULL,
  month     INTEGER NOT NULL,
  target    INTEGER NOT NULL,
  PRIMARY KEY (staff_id, category, year, month)
);

CREATE TABLE audit_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  user_id     INTEGER,
  user_name   TEXT,
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   TEXT,
  before_json TEXT,
  after_json  TEXT,
  ip          TEXT
);
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE INDEX idx_audit_entity ON audit_log(entity, entity_id);

CREATE TABLE backups (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL,
  bytes      INTEGER NOT NULL,
  tables     TEXT NOT NULL,
  kind       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- منع الحذف: الغلط يُلغى بقيد عكسي
CREATE TRIGGER no_delete_subscriptions BEFORE DELETE ON subscriptions BEGIN SELECT RAISE(ABORT, 'الحذف ممنوع: استخدم القيد العكسي'); END;
CREATE TRIGGER no_delete_extra_income BEFORE DELETE ON extra_income BEGIN SELECT RAISE(ABORT, 'الحذف ممنوع: استخدم القيد العكسي'); END;
CREATE TRIGGER no_delete_expenses BEFORE DELETE ON expenses BEGIN SELECT RAISE(ABORT, 'الحذف ممنوع: استخدم القيد العكسي'); END;
CREATE TRIGGER no_delete_subscribers BEFORE DELETE ON subscribers BEGIN SELECT RAISE(ABORT, 'الحذف ممنوع'); END;
CREATE TRIGGER no_delete_gateway BEFORE DELETE ON gateway_months BEGIN SELECT RAISE(ABORT, 'الحذف ممنوع'); END;
CREATE TRIGGER no_delete_audit BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'سجل التدقيق لا يُحذف'); END;
CREATE TRIGGER no_update_audit BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'سجل التدقيق لا يُعدّل'); END;
CREATE TRIGGER no_delete_users BEFORE DELETE ON users BEGIN SELECT RAISE(ABORT, 'الحذف ممنوع: عطّل المستخدم'); END;
-- المبالغ في القيود المالية لا تتغير بعد التسجيل
CREATE TRIGGER lock_subscription_amounts BEFORE UPDATE OF net_amount, vat_amount, total_amount, list_price, discount_amount, payment_date, package_id, subscriber_id ON subscriptions BEGIN SELECT RAISE(ABORT, 'المبالغ لا تُعدّل: ألغِ بقيد عكسي وسجّل من جديد'); END;
CREATE TRIGGER lock_extra_amounts BEFORE UPDATE OF net_amount, vat_amount, total_amount, income_date, source ON extra_income BEGIN SELECT RAISE(ABORT, 'المبالغ لا تُعدّل: ألغِ بقيد عكسي وسجّل من جديد'); END;
CREATE TRIGGER lock_expense_amounts BEFORE UPDATE OF amount, expense_date, category_id ON expenses BEGIN SELECT RAISE(ABORT, 'المبالغ لا تُعدّل: ألغِ بقيد عكسي وسجّل من جديد'); END;
