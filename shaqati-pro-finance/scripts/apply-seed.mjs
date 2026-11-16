// ينفّذ seed/seed.sql على قاعدة D1 المحلية على دفعات (wrangler يفشل مع الملفات الكبيرة).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const SEED = process.env.SEED_OUT || path.join(root, 'seed');
const lines = fs.readFileSync(path.join(SEED, 'seed.sql'), 'utf8').split('\n').filter(Boolean);
const dir = path.join(SEED, 'chunks');
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const persist = process.env.PERSIST_TO ? ['--persist-to', process.env.PERSIST_TO] : [];
const size = 1500;
for (let i = 0, n = 0; i < lines.length; i += size, n++) {
  const f = path.join(dir, `chunk-${String(n).padStart(3, '0')}.sql`);
  fs.writeFileSync(f, lines.slice(i, i + size).join('\n') + '\n');
  execFileSync('npx', ['wrangler', 'd1', 'execute', 'shaqati_finance', '--local', ...persist, `--file=${f}`], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
  process.stdout.write(`دفعة ${n + 1}/${Math.ceil(lines.length / size)}\n`);
}
const r2 = ['wrangler', 'r2', 'object', 'put', 'shaqati-finance-files/receipts/demo/sample-receipt.png', `--file=${path.join(SEED, 'sample-receipt.png')}`, '--content-type=image/png', '--local', ...persist];
execFileSync('npx', r2, { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
console.log('تم تحميل البيانات.');
