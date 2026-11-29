/**
 * Minimal in-memory stand-in for the Prisma client, covering only the models
 * and operations used by the password-reset flow and the login flows it must
 * interoperate with. Test-only.
 *
 * Interactive transactions are serialized (like row locks would) and rolled
 * back on error.
 */

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

const RELATIONS: Record<string, Record<string, [table: string, foreignKey: string]>> = {
  passwordResetToken: { user: ['user', 'userId'], b2bCustomer: ['b2bCustomer', 'b2bCustomerId'] },
  b2bSession: { customer: ['b2bCustomer', 'customerId'] },
};

const DEFAULTS: Record<string, () => Row> = {
  user: () => ({ passwordHash: null, passwordChangedAt: null, fullName: null, role: 'USER', image: null }),
  b2bCustomer: () => ({ passwordHash: null, status: 'PENDING' }),
  passwordResetToken: () => ({ userId: null, b2bCustomerId: null, usedAt: null, revokedAt: null }),
  passwordResetAttempt: () => ({ emailHash: null, ipAddress: null, success: true }),
  session: () => ({}),
  b2bSession: () => ({ lastSeenAt: new Date() }),
  b2bLoginAudit: () => ({ customerId: null }),
};

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function compare(a: unknown, b: unknown): number {
  const x = a instanceof Date ? a.getTime() : (a as number);
  const y = b instanceof Date ? b.getTime() : (b as number);
  return x - y;
}

function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    const value = row[key];
    if (condition === null) return value === null || value === undefined;
    if (condition instanceof Date || typeof condition !== 'object') return same(value, condition);
    return Object.entries(condition as Record<string, unknown>).every(([op, operand]) => {
      switch (op) {
        case 'equals': return same(value, operand);
        case 'not': return operand === null ? value != null : !same(value, operand);
        case 'gt': return value != null && compare(value, operand) > 0;
        case 'gte': return value != null && compare(value, operand) >= 0;
        case 'lt': return value != null && compare(value, operand) < 0;
        case 'in': return (operand as unknown[]).some((o) => same(value, o));
        default: throw new Error(`fake-db: unsupported operator ${op}`);
      }
    });
  });
}

function emptyTables(): Record<string, Row[]> {
  return Object.fromEntries(Object.keys(DEFAULTS).map((t) => [t, [] as Row[]]));
}

let tables = emptyTables();
let lock: Promise<unknown> = Promise.resolve();
let idCounter = 0;

function withRelations(table: string, row: Row, include?: Record<string, unknown>): Row {
  const out: Row = { ...row };
  for (const name of Object.keys(include ?? {})) {
    const relation = RELATIONS[table]?.[name];
    if (!relation) throw new Error(`fake-db: unknown relation ${table}.${name}`);
    const [target, fk] = relation;
    const found = tables[target].find((r) => r.id === row[fk]);
    out[name] = found ? { ...found } : null;
  }
  return out;
}

function model(table: string) {
  return {
    async findUnique({ where, include }: { where: Where; include?: Record<string, unknown> }) {
      const row = tables[table].find((r) => matches(r, where));
      return row ? withRelations(table, row, include) : null;
    },
    async findMany({ where }: { where?: Where } = {}) {
      return tables[table].filter((r) => matches(r, where)).map((r) => ({ ...r }));
    },
    async create({ data }: { data: Row }) {
      const row: Row = {
        id: `${table}_${++idCounter}`,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...DEFAULTS[table](),
        ...data,
      };
      tables[table].push(row);
      return { ...row };
    },
    async update({ where, data }: { where: Where; data: Row }) {
      const row = tables[table].find((r) => matches(r, where));
      if (!row) throw new Error(`fake-db: ${table} record to update not found`);
      Object.assign(row, data, { updatedAt: new Date() });
      return { ...row };
    },
    async updateMany({ where, data }: { where: Where; data: Row }) {
      const rows = tables[table].filter((r) => matches(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    async delete({ where }: { where: Where }) {
      const index = tables[table].findIndex((r) => matches(r, where));
      if (index < 0) throw new Error(`fake-db: ${table} record to delete not found`);
      return tables[table].splice(index, 1)[0];
    },
    async deleteMany({ where }: { where?: Where } = {}) {
      const before = tables[table].length;
      tables[table] = tables[table].filter((r) => !matches(r, where));
      return { count: before - tables[table].length };
    },
    async count({ where }: { where?: Where } = {}) {
      return tables[table].filter((r) => matches(r, where)).length;
    },
  };
}

const models = Object.fromEntries(Object.keys(DEFAULTS).map((t) => [t, model(t)]));

async function $transaction(arg: unknown): Promise<unknown> {
  if (Array.isArray(arg)) return Promise.all(arg);
  const run = async () => {
    const saved = Object.fromEntries(
      Object.entries(tables).map(([name, rows]) => [name, rows.map((r) => ({ ...r }))]),
    );
    try {
      return await (arg as (tx: typeof models) => Promise<unknown>)(models);
    } catch (error) {
      tables = saved;
      throw error;
    }
  };
  const result = lock.then(run, run);
  lock = result.catch(() => undefined);
  return result;
}

export const fakeDb = { ...models, $transaction };

/** Direct table access for arranging and asserting test state. */
export function fakeTables(): Record<string, Row[]> {
  return tables;
}

export function resetFakeDb(): void {
  tables = emptyTables();
  lock = Promise.resolve();
}
