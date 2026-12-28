/**
 * Convert old HabitLog.checkinDate values stored at 00:00 UTC (server used to run in UTC)
 * to midnight Vietnam time of the same calendar date.
 *
 *   node scripts/migrateHabitLogDates.js            Dry run: only reads and reports
 *   node scripts/migrateHabitLogDates.js --apply    Back up to logs/, then write changes
 */
process.env.TZ = 'Asia/Ho_Chi_Minh';

const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const DAY_MS = 24 * 60 * 60 * 1000;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const isUtcMidnight = (date) => date.getTime() % DAY_MS === 0;
const isVnMidnight = (date) => (date.getTime() + VN_OFFSET_MS) % DAY_MS === 0;
const toVnMidnight = (date) => new Date(date.getTime() - VN_OFFSET_MS);

/** Work out what to do with each log. Pure function: never touches the database. */
const planMigration = (logs, habitsById = new Map()) => {
  const correctRows = new Map();
  for (const log of logs) {
    if (isVnMidnight(log.checkinDate)) correctRows.set(`${log.habitId}|${log.checkinDate.getTime()}`, log);
  }

  const plan = { moves: [], merges: [], alreadyCorrect: correctRows.size, unknown: [], ambiguous: [] };
  for (const log of logs) {
    if (isVnMidnight(log.checkinDate)) continue;
    if (!isUtcMidnight(log.checkinDate)) {
      plan.unknown.push(log);
      continue;
    }

    const newDate = toVnMidnight(log.checkinDate);

    // Created 00:00-07:00 Vietnam time for "today" in UTC: may really belong to the next day
    if (log.createdAt) {
      const sinceUtcMidnight = log.createdAt.getTime() - log.checkinDate.getTime();
      if (sinceUtcMidnight >= DAY_MS - VN_OFFSET_MS && sinceUtcMidnight < DAY_MS) plan.ambiguous.push(log);
    }

    const existing = correctRows.get(`${log.habitId}|${newDate.getTime()}`);
    if (!existing) {
      plan.moves.push({ log, newDate });
      continue;
    }

    const habit = habitsById.get(String(log.habitId));
    const a = log.count || 1;
    const b = existing.count || 1;
    const count = habit?.frequency === 'WEEKLY'
      ? Math.max(a, b)
      : Math.min(a + b, Math.max(habit?.targetCount || 1, a, b));
    const times = [log.completedAt, existing.completedAt].filter(Boolean).map((d) => d.getTime());
    plan.merges.push({ log, existing, count, completedAt: times.length ? new Date(Math.max(...times)) : null });
  }
  return plan;
};

const run = async ({ apply = false, backupDir = path.join(__dirname, '..', 'logs') } = {}) => {
  const HabitLog = require('../models/HabitLog');
  const Habit = require('../models/Habit');

  const logs = await HabitLog.collection.find({}).toArray();
  const habits = await Habit.collection.find({}, { projection: { frequency: 1, targetCount: 1 } }).toArray();
  const plan = planMigration(logs, new Map(habits.map((h) => [String(h._id), h])));
  const affectedHabitIds = [...new Set([...plan.moves, ...plan.merges].map(({ log }) => String(log.habitId)))];

  console.log(`Total habit logs:                    ${logs.length}`);
  console.log(`Already at Vietnam midnight:         ${plan.alreadyCorrect}`);
  console.log(`To move (00:00 UTC -> 00:00 VN):     ${plan.moves.length}`);
  console.log(`To merge into an existing log:       ${plan.merges.length}`);
  console.log(`Ambiguous day (date kept as is):     ${plan.ambiguous.length}`);
  console.log(`Unexpected time (left untouched):    ${plan.unknown.length}`);
  console.log(`Habits whose streak is recalculated: ${affectedHabitIds.length}`);

  if (!apply) {
    console.log('\nDRY RUN: nothing was written. Run again with --apply to save the changes.');
    return { plan, affectedHabitIds };
  }
  if (affectedHabitIds.length === 0) {
    console.log('\nNothing to do.');
    return { plan, affectedHabitIds };
  }

  fs.mkdirSync(backupDir, { recursive: true });
  const backupFile = path.join(backupDir, `habitlogs-backup-${Date.now()}.json`);
  const backupIds = affectedHabitIds.map((id) => new mongoose.Types.ObjectId(id));
  const { EJSON } = mongoose.mongo.BSON;
  fs.writeFileSync(backupFile, EJSON.stringify({
    habitLogs: logs.filter((log) => affectedHabitIds.includes(String(log.habitId))),
    habits: await Habit.collection.find({ _id: { $in: backupIds } }).toArray()
  }, null, 2));
  console.log(`\nBackup written to ${backupFile}`);

  for (const { log, newDate } of plan.moves) {
    await HabitLog.collection.updateOne(
      { _id: log._id, checkinDate: log.checkinDate },
      { $set: { checkinDate: newDate } }
    );
  }
  for (const { log, existing, count, completedAt } of plan.merges) {
    await HabitLog.collection.updateOne(
      { _id: existing._id },
      { $set: completedAt ? { count, completedAt } : { count } }
    );
    await HabitLog.collection.deleteOne({ _id: log._id });
  }

  const { recalculateStreak } = require('../controllers/habitControllers');
  for (const habitId of affectedHabitIds) await recalculateStreak(habitId);

  console.log('Done.');
  return { plan, affectedHabitIds, backupFile };
};

if (require.main === module) {
  require('dotenv').config({ quiet: true });
  (async () => {
    if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured.');
    // Never create collections or indexes, so that a dry run writes nothing at all
    mongoose.set('autoIndex', false);
    mongoose.set('autoCreate', false);
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
    await run({ apply: process.argv.includes('--apply') });
  })()
    .catch((err) => {
      console.error('Migration failed:', err.message);
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}

module.exports = { planMigration, run };
