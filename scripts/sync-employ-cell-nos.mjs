import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const serverRequire = createRequire(path.join(rootDir, 'apps/server/package.json'));
const dotenv = serverRequire('dotenv');
const pg = serverRequire('pg');
const { PGlite } = serverRequire('@electric-sql/pglite');

dotenv.config({ path: path.join(rootDir, 'apps/server/.env') });

const jsonPath = process.argv[2];
if (!jsonPath || !fs.existsSync(jsonPath)) {
  console.error('Usage: node scripts/sync-employ-cell-nos.mjs <path-to-json>');
  process.exit(1);
}

const rows = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
console.log(`Loaded ${rows.length} active employees from Excel JSON.`);

async function syncTarget(db, label) {
  console.log(`\n--- Syncing to ${label} ---`);

  // Ensure OTHERS department exists
  await db.query(`INSERT INTO departments (code, name, is_active) VALUES ('OTHERS', 'Others', TRUE) ON CONFLICT (code) DO NOTHING`);
  const deptRes = await db.query(`SELECT id FROM departments WHERE code = 'OTHERS' LIMIT 1`);
  const othersDeptId = deptRes.rows[0].id;

  // Cache designations
  const desigRes = await db.query(`SELECT id, title FROM designations`);
  const desigMap = new Map();
  for (const d of desigRes.rows) {
    desigMap.set((d.title || '').trim().toLowerCase(), d.id);
  }

  async function getDesignationId(title) {
    const clean = (title || '').trim();
    if (!clean) return null;
    const key = clean.toLowerCase();
    if (desigMap.has(key)) return desigMap.get(key);
    const ins = await db.query(
      `INSERT INTO designations (department_id, title, is_active) VALUES ($1, $2, TRUE) RETURNING id`,
      [othersDeptId, clean]
    );
    desigMap.set(key, ins.rows[0].id);
    return ins.rows[0].id;
  }

  const existingRes = await db.query(`SELECT id, employee_code, category FROM employees`);
  const existingMap = new Map();
  for (const e of existingRes.rows) {
    existingMap.set(String(e.employee_code).trim(), e);
  }

  let updated = 0;
  let inserted = 0;
  let fixedCat = 0;

  for (const r of rows) {
    const empCode = String(r.empId || '').trim();
    if (!empCode) continue;

    const desigId = await getDesignationId(r.designation);
    const grade = r.category === 'MS' ? 'M' : r.category === 'NMS' ? 'NM' : null;
    const targetCat = r.category === 'MS' ? 'STAFF' : r.category === 'NMS' ? 'WORKER' : 'WORKER';
    const gender = r.gender ? r.gender.toUpperCase() : null;
    const dob = r.dob || null;
    const doj = r.doj || null;
    const mobile = (r.mobile || '').trim() || null;

    const existing = existingMap.get(empCode);
    if (existing) {
      const fixCatSql = existing.category === 'INSTITUTIONAL' && r.category === 'MS';
      if (fixCatSql) fixedCat++;

      await db.query(
        `UPDATE employees SET
          mobile = COALESCE($1, mobile),
          gender = COALESCE($2, gender),
          date_of_birth = COALESCE($3::date, date_of_birth),
          joining_date = COALESCE($4::date, joining_date),
          designation_id = COALESCE($5, designation_id),
          grade = COALESCE($6, grade),
          category = CASE WHEN category = 'INSTITUTIONAL' AND $7 = 'STAFF' THEN 'STAFF' ELSE category END,
          updated_at = NOW()
        WHERE id = $8`,
        [mobile, gender, dob, doj, desigId, grade, targetCat, existing.id]
      );
      updated++;
    } else {
      const parts = (r.name || '').trim().split(/\s+/);
      const firstName = parts.length > 1 ? parts.slice(0, -1).join(' ') : (parts[0] || empCode);
      const lastName = parts.length > 1 ? parts[parts.length - 1] : '.';

      await db.query(
        `INSERT INTO employees (
          employee_code, cs_no, first_name, last_name, category, grade,
          department_id, designation_id, gender, date_of_birth, joining_date,
          mobile, employment_status, credit_enabled, credit_limit, current_outstanding, available_credit,
          created_at, updated_at
        ) VALUES (
          $1, '0', $2, $3, $4, $5,
          $6, $7, $8, $9::date, $10::date,
          $11, 'ACTIVE', FALSE, 0.00, 0.00, 0.00,
          NOW(), NOW()
        )`,
        [empCode, firstName, lastName, targetCat, grade, othersDeptId, desigId, gender, dob, doj, mobile]
      );
      inserted++;
    }
  }

  console.log(`✓ ${label}: Updated ${updated} existing members (${fixedCat} category fixes), Inserted ${inserted} new employees.`);
}

async function main() {
  // 1. Embedded PGlite (if directory exists)
  const pgliteDir = path.join(rootDir, 'apps/server/data/pglite');
  if (fs.existsSync(pgliteDir)) {
    const pglite = new PGlite(pgliteDir);
    await pglite.waitReady;
    try {
      await syncTarget(pglite, 'Embedded PGlite');
    } finally {
      await pglite.close();
    }
  }

  // 2. Remote PostgreSQL
  const dbUrl = process.env.DATABASE_URL;
  if (dbUrl && dbUrl.trim() !== '' && process.env.USE_PGLITE !== 'true') {
    const isSupabase = dbUrl.includes('supabase.co') || dbUrl.includes('pooler.supabase.com');
    const pool = new pg.Pool({
      connectionString: dbUrl,
      ssl: isSupabase ? { rejectUnauthorized: false } : undefined,
      connectionTimeoutMillis: 10000,
    });
    try {
      await syncTarget(pool, 'Remote PostgreSQL');
    } finally {
      await pool.end();
    }
  }
}

main().catch((err) => {
  console.error('❌ Sync failed:', err);
  process.exit(1);
});
