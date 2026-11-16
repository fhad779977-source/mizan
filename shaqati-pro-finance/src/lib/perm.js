// الصلاحيات. نفس الجدول يُستخدم في الخادم (منع فعلي) وفي الواجهة (إخفاء الشاشات).

export const ROLES = {
  ceo: 'المدير التنفيذي',
  partner: 'شريك',
  accountant: 'المحاسب',
  pr_cs: 'العلاقات العامة وخدمة العملاء',
  data_entry: 'مدخل البيانات'
};

const ALL = ['ceo', 'partner', 'accountant', 'pr_cs', 'data_entry'];
const FIN = ['ceo', 'partner', 'accountant'];
const ADMIN = ['ceo', 'partner'];

export const CAPS = {
  'dashboard': ['ceo', 'partner', 'accountant', 'pr_cs'],
  'dashboard.amounts': FIN,
  'subscribers.read': ALL,
  'subscribers.write': ALL,
  'subscriptions.read': FIN,
  'subscriptions.write': FIN,
  'extra.read': FIN,
  'extra.write': FIN,
  'expenses.read': FIN,
  'expenses.write': FIN,
  'salaries.read': FIN,            // الرواتب ومخصص رعد: المدير والمحاسب فقط
  'gateway.read': FIN,
  'gateway.write': FIN,
  'plan.read': FIN,
  'plan.import': FIN,
  'reports': FIN,
  'audit': FIN,
  'users': ADMIN,
  'settings': ADMIN,
  'backup': ADMIN
};

export const can = (role, cap) => (CAPS[cap] || []).includes(role);

export function capsFor(role) {
  return Object.keys(CAPS).filter(c => can(role, c));
}
