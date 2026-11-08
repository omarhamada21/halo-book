// Org-scoped query helper. Table and column names are only ever taken from these allowlists,
// so callers can pass request-derived objects without opening identifier injection or mass assignment.
const TABLES = {
  classes: ['teacher_id', 'name', 'subject', 'join_code', 'requires_approval', 'archived_at'],
  enrollments: ['class_id', 'student_id', 'status'],
  mark_schemes: ['created_by', 'title', 'version', 'max_score', 'criteria', 'scheme_text', 'scheme_files_json', 'source_file'],
  assignments: ['class_id', 'mark_scheme_id', 'created_by', 'code', 'bundle_code', 'group_title', 'title',
    'instructions', 'due_at', 'max_attempts', 'release_mode'],
  usage_events: ['kind', 'quantity', 'cost_usd']
};

// Foreign keys that must point at a row in the same org (FKs alone can't enforce tenancy)
const PARENTS = {
  enrollments: { class_id: 'classes' },
  assignments: { class_id: 'classes', mark_scheme_id: 'mark_schemes' }
};

function columnsFor(table) {
  const cols = TABLES[table];
  if (!cols) throw new Error(`scopedDb: table "${table}" is not org-scoped.`);
  return cols;
}

function pickColumns(table, data) {
  const allowed = columnsFor(table);
  const unknown = Object.keys(data).filter((k) => !allowed.includes(k) && k !== 'id' && k !== 'org_id');
  if (unknown.length) throw new Error(`scopedDb: unknown column(s) for ${table}: ${unknown.join(', ')}`);
  return Object.fromEntries(Object.entries(data).filter(([k]) => allowed.includes(k)));
}

export function scopedDb(db, orgId) {
  async function assertParentsInOrg(table, row) {
    for (const [col, parentTable] of Object.entries(PARENTS[table] || {})) {
      if (row[col] === undefined || row[col] === null) continue;
      const hit = await db.execute({
        sql: `SELECT 1 FROM ${parentTable} WHERE id = ? AND org_id = ?`,
        args: [row[col], orgId]
      });
      if (!hit.rows.length) {
        const err = new Error(`${col} does not belong to this organization.`);
        err.status = 404;
        throw err;
      }
    }
  }

  return {
    orgId,

    async getById(table, id) {
      columnsFor(table);
      const res = await db.execute({ sql: `SELECT * FROM ${table} WHERE id = ? AND org_id = ?`, args: [id, orgId] });
      return res.rows[0] || null;
    },

    // `where` must be a literal SQL fragment written in code with `?` placeholders, never built from input.
    async list(table, where = '1=1', args = []) {
      columnsFor(table);
      const res = await db.execute({ sql: `SELECT * FROM ${table} WHERE org_id = ? AND (${where})`, args: [orgId, ...args] });
      return res.rows;
    },

    async insert(table, data) {
      const row = { ...pickColumns(table, data), org_id: orgId };
      await assertParentsInOrg(table, row);
      const cols = Object.keys(row);
      const res = await db.execute({
        sql: `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
        args: cols.map((c) => row[c])
      });
      return Number(res.lastInsertRowid);
    },

    async update(table, id, data) {
      const row = pickColumns(table, data);
      const cols = Object.keys(row);
      if (!cols.length) return 0;
      await assertParentsInOrg(table, row);
      const res = await db.execute({
        sql: `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ? AND org_id = ?`,
        args: [...cols.map((c) => row[c]), id, orgId]
      });
      return res.rowsAffected;
    },

    async remove(table, id) {
      columnsFor(table);
      const res = await db.execute({ sql: `DELETE FROM ${table} WHERE id = ? AND org_id = ?`, args: [id, orgId] });
      return res.rowsAffected;
    }
  };
}
