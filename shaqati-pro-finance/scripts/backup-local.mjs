// نسخة احتياطية من قاعدة البيانات المحلية إلى backups/ (SQL كامل)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dir = path.join(root, 'backups');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `shaqati-finance-${new Date().toISOString().replace(/[:.]/g, '-')}.sql`);
execFileSync('npx', ['wrangler', 'd1', 'export', 'shaqati_finance', '--local', `--output=${file}`], { cwd: root, stdio: 'inherit' });
console.log('تم حفظ النسخة:', file);
