process.env.NODE_ENV = 'test';
process.env.TZ = 'Asia/Ho_Chi_Minh';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { planMigration } = require('../scripts/migrateHabitLogDates');

const loadJwtConfig = (env) => spawnSync(
  process.execPath,
  ['-e', "require('./config/jwt').getJwtSecret()"],
  { cwd: path.join(__dirname, '..'), env: { ...process.env, ...env }, encoding: 'utf8' }
);

test('JWT secret: refuses to run when missing or set to the old public default', () => {
  const missing = loadJwtConfig({ NODE_ENV: 'production', JWT_SECRET: '' });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /JWT_SECRET environment variable is required/);

  const leaked = loadJwtConfig({ NODE_ENV: 'production', JWT_SECRET: 'super_secret_key_lifeos_2026' });
  assert.notEqual(leaked.status, 0);
  assert.match(leaked.stderr, /old public default/);

  assert.equal(loadJwtConfig({ NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(48) }).status, 0);
});

test('Habit log migration plan: moves, merges and reports rows correctly', () => {
  const row = (id, habitId, checkinDate, extra = {}) => ({
    _id: id, habitId, checkinDate: new Date(checkinDate), count: 1, ...extra
  });
  const plan = planMigration([
    row('move', 'h1', '2026-07-10T00:00:00Z', { createdAt: new Date('2026-07-10T05:00:00Z') }),
    row('ok', 'h1', '2026-07-10T17:00:00Z'),
    row('dup', 'h1', '2026-07-11T00:00:00Z', { count: 2 }),
    row('odd', 'h1', '2026-07-12T03:30:00Z'),
    row('late', 'h2', '2026-07-10T00:00:00Z', { createdAt: new Date('2026-07-10T18:00:00Z') })
  ], new Map([['h1', { frequency: 'DAILY', targetCount: 2 }]]));

  assert.deepEqual(plan.moves.map((m) => [m.log._id, m.newDate.toISOString()]), [
    ['move', '2026-07-09T17:00:00.000Z'],
    ['late', '2026-07-09T17:00:00.000Z']
  ]);
  assert.deepEqual(plan.merges.map((m) => [m.log._id, m.existing._id, m.count]), [['dup', 'ok', 2]]);
  assert.deepEqual(plan.unknown.map((l) => l._id), ['odd']);
  assert.deepEqual(plan.ambiguous.map((l) => l._id), ['late']);
});
