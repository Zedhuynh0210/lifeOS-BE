/**
 * Tests that need a real MongoDB. Skipped unless TEST_MONGODB_URI is set, e.g.
 *   TEST_MONGODB_URI=mongodb://127.0.0.1:27017 npm test
 * Each run uses its own throwaway database and drops it afterwards.
 */
process.env.NODE_ENV = 'test';
process.env.TZ = 'Asia/Ho_Chi_Minh';
process.env.GOOGLE_CLIENT_ID = 'test-client';
// Never send real emails from tests
process.env.BREVO_API_KEY = '';
global.fetch = async () => { throw new Error('Network disabled in tests'); };

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const uri = process.env.TEST_MONGODB_URI;

test('Security behaviour against MongoDB', { skip: uri ? false : 'TEST_MONGODB_URI is not set' }, async (t) => {
  const mongoose = require('mongoose');
  const bcrypt = require('bcrypt');
  const { OAuth2Client } = require('google-auth-library');
  const User = require('../models/User');
  const Habit = require('../models/Habit');
  const HabitLog = require('../models/HabitLog');
  const Meeting = require('../models/Meeting');
  const MeetingAttendance = require('../models/MeetingAttendance');
  const Notification = require('../models/Notification');
  const Subscription = require('../models/Subscription');
  const controllers = require('../controllers/userControllers');
  const { checkOngoingMeetingAttendance } = require('../utils/scheduler');

  await mongoose.connect(uri, { dbName: `lifeos_test_${process.pid}_${Date.now()}`, serverSelectionTimeoutMS: 5000 });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Promise.all([User.init(), HabitLog.init(), MeetingAttendance.init(), Subscription.init()]);

  const call = async (handler, body, user) => {
    const res = { statusCode: 200, headers: {} };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.body = data; return res; };
    res.set = (key, value) => { res.headers[key] = value; return res; };
    res.cookie = () => res;
    res.clearCookie = () => res;
    await handler({ body, user, headers: {}, cookies: {}, get: () => undefined }, res);
    return res;
  };
  const codes = (results) => results.reduce((acc, r) => {
    const key = r.body.code || r.statusCode;
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const wrongCode = (code) => (code === '111111' ? '222222' : '111111');

  await t.test('50 parallel wrong OTPs only get 5 guesses, then the right code is refused too', async () => {
    const email = 'verify@example.com';
    const registered = await call(controllers.register, { name: 'A', email, password: 'pw123456', confirmPassword: 'pw123456' });
    assert.equal(registered.statusCode, 201);
    const { otpCode } = await User.findOne({ email });

    const results = await Promise.all(Array.from({ length: 50 }, () => call(controllers.verifyEmail, { email, otp: wrongCode(otpCode) })));
    assert.deepEqual(codes(results), { INVALID_OTP: 4, OTP_MAX_ATTEMPTS: 46 });
    assert.equal((await User.findOne({ email })).otpAttempts, 5);

    const correct = await call(controllers.verifyEmail, { email, otp: otpCode });
    assert.equal(correct.body.code, 'OTP_MAX_ATTEMPTS');
    assert.equal((await User.findOne({ email })).isVerified, false);
  });

  await t.test('resending is limited to once a minute and five times an hour', async () => {
    const email = 'verify@example.com';
    const tooSoon = await call(controllers.resendOtp, { email });
    assert.equal(tooSoon.statusCode, 429);
    assert.equal(tooSoon.body.code, 'OTP_RATE_LIMITED');
    assert.ok(tooSoon.body.retryAfterSeconds > 0 && tooSoon.body.retryAfterSeconds <= 60);

    // Registering again must not replace the password while throttled
    const oldPassword = (await User.findOne({ email })).password;
    const again = await call(controllers.register, { name: 'B', email, password: 'other123', confirmPassword: 'other123' });
    assert.equal(again.statusCode, 429);
    assert.equal((await User.findOne({ email })).password, oldPassword);

    const skipCooldown = () => User.updateOne({ email }, { otpLastSentAt: new Date(Date.now() - 61000) });
    for (let i = 0; i < 4; i++) {
      await skipCooldown();
      assert.equal((await call(controllers.resendOtp, { email })).statusCode, 200);
    }
    await skipCooldown();
    const overLimit = await call(controllers.resendOtp, { email });
    assert.equal(overLimit.statusCode, 429);
    assert.ok(overLimit.body.retryAfterSeconds > 60);

    // A new hour opens a new window, and the new code works
    await User.updateOne({ email }, { otpSendWindowAt: new Date(Date.now() - 3601000) });
    assert.equal((await call(controllers.resendOtp, { email })).statusCode, 200);
    const { otpCode } = await User.findOne({ email });
    assert.equal((await call(controllers.verifyEmail, { email, otp: otpCode })).statusCode, 200);
    assert.equal((await User.findOne({ email })).isVerified, true);
  });

  await t.test('password reset: parallel requests issue one code, guesses are capped, code works once', async () => {
    const email = 'reset@example.com';
    // Inserted directly, like an account created before the new fields existed
    await User.collection.insertOne({ name: 'R', email, password: await bcrypt.hash('old12345', 4), isVerified: true, status: 'ACTIVE' });

    const requests = await Promise.all(Array.from({ length: 10 }, () => call(controllers.forgotPassword, { email })));
    assert.deepEqual(codes(requests), { 200: 1, OTP_RATE_LIMITED: 9 });

    let code = (await User.findOne({ email })).resetPasswordOtpCode;
    const reset = (otp, pw = 'new12345') => call(controllers.resetPassword, { email, otp, newPassword: pw, confirmPassword: pw });
    const guesses = await Promise.all(Array.from({ length: 30 }, () => reset(wrongCode(code))));
    assert.deepEqual(codes(guesses), { INVALID_OTP: 4, OTP_MAX_ATTEMPTS: 26 });

    await User.updateOne({ email }, { resetPasswordOtpLastSentAt: new Date(Date.now() - 61000) });
    assert.equal((await call(controllers.forgotPassword, { email })).statusCode, 200);
    code = (await User.findOne({ email })).resetPasswordOtpCode;
    const uses = await Promise.all([reset(code), reset(code), reset(code)]);
    assert.equal(uses.filter((r) => r.statusCode === 200).length, 1);
    assert.ok(await bcrypt.compare('new12345', (await User.findOne({ email })).password));
  });

  await t.test('Google login drops a password planted on an unverified account, keeps a verified one', async () => {
    const google = { sub: 'g-1', email: 'victim@example.com', name: 'V', email_verified: true };
    const original = OAuth2Client.prototype.verifyIdToken;
    OAuth2Client.prototype.verifyIdToken = async () => ({ getPayload: () => google });
    try {
      await call(controllers.register, { name: 'X', email: google.email, password: 'attacker1', confirmPassword: 'attacker1' });
      const login = await call(controllers.loginGoogle, { idToken: 'stub' });
      assert.equal(login.statusCode, 200);
      const victim = await User.findOne({ email: google.email });
      assert.equal(victim.isVerified, true);
      assert.equal(victim.googleId, 'g-1');
      assert.equal(victim.password, undefined);
      assert.equal(victim.otpCode, null);

      // hasPassword tells the frontend whether to offer "Set password" or "Change password"
      assert.equal(login.body.hasPassword, false);
      const profile = async () => {
        const user = await User.findById(victim._id).select('-password');
        const { body } = await call(controllers.getProfile, {}, user);
        assert.equal('password' in body.data, false);
        return body.data.hasPassword;
      };
      assert.equal(await profile(), false);
      const attack = await call(controllers.login, { email: google.email, password: 'attacker1' });
      assert.ok(attack.statusCode >= 400 && attack.statusCode < 500, `got ${attack.statusCode}`);

      assert.equal((await call(controllers.setPassword, { password: 'mine1234', confirmPassword: 'mine1234' }, victim)).statusCode, 200);
      assert.equal(await profile(), true);
      const updated = await call(controllers.updateProfile, { name: 'V2' }, victim);
      assert.equal(updated.body.data.hasPassword, true);

      Object.assign(google, { sub: 'g-2', email: 'reset@example.com' });
      const verifiedLogin = await call(controllers.loginGoogle, { idToken: 'stub' });
      assert.equal(verifiedLogin.statusCode, 200);
      assert.equal(verifiedLogin.body.hasPassword, true);
      const verified = await User.findOne({ email: google.email });
      assert.equal(verified.googleId, 'g-2');
      assert.ok(await bcrypt.compare('new12345', verified.password));
    } finally {
      OAuth2Client.prototype.verifyIdToken = original;
    }
  });

  await t.test('passwords shorter than 6 characters are rejected everywhere, without using an OTP attempt', async () => {
    const email = 'reset@example.com';
    const user = await User.findOneAndUpdate(
      { email },
      { resetPasswordOtpCode: '123456', resetPasswordOtpExpiresAt: new Date(Date.now() + 60000), resetPasswordOtpAttempts: 0 }
    );
    const pw = '12345';
    const results = [
      await call(controllers.register, { name: 'S', email: 'short@example.com', password: pw, confirmPassword: pw }),
      await call(controllers.resetPassword, { email, otp: '123456', newPassword: pw }),
      await call(controllers.changePassword, { currentPassword: 'new12345', newPassword: pw, confirmNewPassword: pw }, user),
      await call(controllers.setPassword, { password: pw, confirmPassword: pw }, user)
    ];
    assert.deepEqual(codes(results), { PASSWORD_TOO_SHORT: 4 });
    assert.equal(await User.countDocuments({ email: 'short@example.com' }), 0);
    const after = await User.findOne({ email });
    assert.equal(after.resetPasswordOtpAttempts, 0);
    assert.ok(await bcrypt.compare('new12345', after.password));
    const changed = await call(controllers.changePassword, { currentPassword: 'new12345', newPassword: '123456', confirmNewPassword: '123456' }, user);
    assert.equal(changed.statusCode, 200);
  });

  await t.test('login: 10 failures per 15 minutes, even in parallel, lifted by time or a password reset', async () => {
    const email = 'login@example.com';
    const user = await User.create({ name: 'L', email, password: await bcrypt.hash('right123', 4), isVerified: true });
    // An account created before the counter existed
    await User.collection.updateOne({ _id: user._id }, { $unset: { loginAttempts: '', loginWindowAt: '' } });
    const login = (password) => call(controllers.login, { email, password });
    const fail = (count) => Promise.all(Array.from({ length: count }, (_, i) => login(`wrong${i}`)));

    // A successful login clears earlier failures
    assert.deepEqual(codes(await fail(9)), { 401: 9 });
    assert.equal((await login('right123')).statusCode, 200);

    assert.deepEqual(codes(await fail(30)), { 401: 10, LOGIN_RATE_LIMITED: 20 });
    const locked = await login('right123');
    assert.equal(locked.statusCode, 429);
    assert.ok(locked.body.retryAfterSeconds > 0 && locked.body.retryAfterSeconds <= 900);
    assert.equal(locked.headers['Retry-After'], String(locked.body.retryAfterSeconds));

    await User.updateOne({ email }, { loginWindowAt: new Date(Date.now() - 901000) });
    assert.equal((await login('right123')).statusCode, 200);

    await fail(10);
    assert.equal((await login('right123')).statusCode, 429);
    await User.updateOne({ email }, { resetPasswordOtpCode: '123456', resetPasswordOtpExpiresAt: new Date(Date.now() + 60000) });
    assert.equal((await call(controllers.resetPassword, { email, otp: '123456', newPassword: 'fresh123' })).statusCode, 200);
    assert.equal((await login('fresh123')).statusCode, 200);
  });

  await t.test('query operators are refused in place of an email or password', async () => {
    const operators = [{ $regex: '^l' }, { $ne: 'a' }, ['login@example.com']];
    for (const email of operators) {
      const results = [
        await call(controllers.register, { name: 'X', email, password: 'pw123456', confirmPassword: 'pw123456' }),
        await call(controllers.verifyEmail, { email, otp: '123456' }),
        await call(controllers.resendOtp, { email }),
        await call(controllers.login, { email, password: 'fresh123' }),
        await call(controllers.forgotPassword, { email }),
        await call(controllers.resetPassword, { email, otp: '123456', newPassword: 'pw123456' })
      ];
      for (const result of results) {
        assert.equal(result.statusCode, 400);
        assert.equal(result.body.code, 'INVALID_EMAIL');
      }
    }
    assert.equal((await call(controllers.login, { email: 'login@example.com', password: { $ne: 'a' } })).statusCode, 400);
  });

  await t.test('weekly habits cannot target more than 7, older ones stay editable', async () => {
    const habits = require('../controllers/habitControllers');
    const user = { _id: new mongoose.Types.ObjectId() };
    const update = async (habit, body) => {
      const res = await call((req, r) => habits.updateHabit({ ...req, params: { id: String(habit._id) } }, r), body, user);
      return res.statusCode;
    };
    const created = await call(
      (req, res) => habits.createHabit({ ...req, file: { path: 'does-not-exist' } }, res),
      { name: 'W', frequency: 'WEEKLY', targetCount: '8' },
      user
    );
    assert.equal(created.statusCode, 400);
    assert.match(created.body.message, /at most 7/);

    const old = await Habit.create({ userId: user._id, name: 'Old', frequency: 'WEEKLY', targetCount: 10 });
    assert.equal(await update(old, { name: 'Renamed', frequency: 'WEEKLY', targetCount: '10' }), 200);
    assert.equal(await update(old, { targetCount: '9' }), 400);
    assert.equal(await update(old, { targetCount: '7' }), 200);

    const daily = await Habit.create({ userId: user._id, name: 'Water', frequency: 'DAILY', targetCount: 8 });
    assert.equal(await update(daily, { targetCount: '10' }), 200);
    assert.equal(await update(daily, { frequency: 'WEEKLY' }), 400);
  });

  await t.test('attendance scan: no alert when the host plan lacks the feature, alert when it has it', async () => {
    const setup = async (tier) => {
      const hostId = new mongoose.Types.ObjectId();
      const memberId = new mongoose.Types.ObjectId();
      await User.collection.insertMany([
        { _id: hostId, name: 'Host', email: `${hostId}@example.com` },
        { _id: memberId, name: 'Member', email: `${memberId}@example.com` }
      ]);
      if (tier !== 'FREE') {
        await Subscription.collection.insertOne({
          userId: hostId, tier, planCode: `${tier}_MONTHLY`, status: 'ACTIVE', endDate: new Date(Date.now() + 86400000)
        });
      }
      const meetingId = new mongoose.Types.ObjectId();
      await Meeting.collection.insertOne({
        _id: meetingId, title: 'M', livekitRoomName: `room-${meetingId}`, hostId, status: 'ONGOING', participants: [],
        attendanceSettings: { enabled: true, absenceThresholdMinutes: 5 }
      });
      await MeetingAttendance.create({ meetingId, userId: memberId, status: 'PRESENT', lastHeartbeatAt: new Date(Date.now() - 30 * 60000) });
      return { hostId, meetingId };
    };
    const free = await setup('FREE');
    const pro = await setup('PRO');
    await checkOngoingMeetingAttendance();

    const freeRecord = await MeetingAttendance.findOne({ meetingId: free.meetingId });
    assert.equal(freeRecord.status, 'PRESENT');
    assert.equal(freeRecord.absenceAlertsCount, 0);
    assert.equal(await Notification.countDocuments({ userId: free.hostId }), 0);

    const proRecord = await MeetingAttendance.findOne({ meetingId: pro.meetingId });
    assert.equal(proRecord.status, 'ABSENT');
    assert.ok(proRecord.absenceAlertsCount >= 1);
  });

  await t.test('habit log migration: dry run writes nothing, --apply restores the streak and is repeatable', async () => {
    const { run } = require('../scripts/migrateHabitLogDates');
    const habit = await Habit.create({ userId: new mongoose.Types.ObjectId(), name: 'H' });
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const vnMidnight = (daysAgo) => new Date(today.getTime() - daysAgo * 86400000);
    const utcMidnight = (daysAgo) => new Date(vnMidnight(daysAgo).getTime() + 7 * 3600000);
    await HabitLog.insertMany([4, 3, 2, 1].map((d) => ({ userId: habit.userId, habitId: habit._id, checkinDate: utcMidnight(d) })));
    await HabitLog.create({ userId: habit.userId, habitId: habit._id, checkinDate: vnMidnight(1) });

    const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeos-migrate-'));
    const snapshot = async () => JSON.stringify([await HabitLog.find().sort('_id').lean(), await Habit.find().lean()]);
    const originalLog = console.log;
    console.log = () => {};
    try {
      const initial = await snapshot();
      await run({ backupDir });
      assert.equal(await snapshot(), initial);
      assert.equal(fs.readdirSync(backupDir).length, 0);

      const { backupFile } = await run({ apply: true, backupDir });
      const logs = await HabitLog.find({ habitId: habit._id }).sort('checkinDate');
      assert.deepEqual(logs.map((l) => l.checkinDate.getTime()), [4, 3, 2, 1].map((d) => vnMidnight(d).getTime()));
      assert.equal((await Habit.findById(habit._id)).currentStreak, 4);
      assert.equal(mongoose.mongo.BSON.EJSON.parse(fs.readFileSync(backupFile, 'utf8')).habitLogs.length, 5);

      const second = await run({ apply: true, backupDir });
      assert.equal(second.affectedHabitIds.length, 0);
    } finally {
      console.log = originalLog;
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  });
});
