process.env.NODE_ENV = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

test('All Mongoose models load cleanly', () => {
  const models = [
    'CallSession',
    'Category',
    'Conversation',
    'Expense',
    'Friendship',
    'Habit',
    'HabitLog',
    'Meeting',
    'Message',
    'Note',
    'NoteFolder',
    'Notification',
    'PaymentTransaction',
    'Plan',
    'Subscription',
    'Task',
    'User',
  ];

  for (const modelName of models) {
    const model = require(`../models/${modelName}`);
    assert.ok(model && model.modelName === modelName, `Model ${modelName} failed to load`);
  }
});

test('All controllers load cleanly without hard-delete handlers', () => {
  const controllers = [
    'calendarControllers',
    'callControllers',
    'categoryControllers',
    'chatControllers',
    'expenseControllers',
    'friendControllers',
    'habitControllers',
    'meetingControllers',
    'noteControllers',
    'noteFolderControllers',
    'notificationControllers',
    'paymentControllers',
    'taskControllers',
    'userControllers',
  ];

  for (const ctrlName of controllers) {
    const ctrl = require(`../controllers/${ctrlName}`);
    assert.equal(typeof ctrl, 'object', `Controller ${ctrlName} should export an object`);

    const permanentHandlers = Object.keys(ctrl).filter((key) =>
      key.toLowerCase().includes('permanentdelete')
    );
    assert.deepEqual(
      permanentHandlers,
      [],
      `Controller ${ctrlName} should not export permanent delete handlers`
    );
  }
});

test('Cache utility handles offline Redis gracefully', async () => {
  const { getCache, setCache, clearUserCache, buildListKey, buildItemKey } = require('../utils/cache');

  const keyA = buildListKey('tasks', 'user1', { status: 'TODO', page: '1' });
  const keyB = buildListKey('tasks', 'user1', { page: '1', status: 'TODO' });
  assert.equal(keyA, keyB, 'buildListKey should be deterministic regardless of key order');
  assert.equal(buildItemKey('tasks', 'abc'), 'tasks:abc');

  const cached = await getCache(keyA);
  assert.equal(cached, null);

  await assert.doesNotReject(() => setCache(keyA, { ok: true }, 30));
  await assert.doesNotReject(() => clearUserCache('tasks', 'user1'));
});

test('Socket.IO module initializes cleanly and handles unauthenticated connections', async () => {
  const { initSocket, emitToUser, emitTaskDeadlines } = require('../utils/socket');

  // Safe no-ops before initialization
  assert.doesNotThrow(() => emitToUser('user1', 'notification:new', { title: 'test' }));
  assert.doesNotThrow(() => emitTaskDeadlines('user1', { overdue: [], approaching: [] }));

  const app = require('../app');
  const server = http.createServer(app);
  const io = initSocket(server, app.get('corsOptions'));
  assert.ok(io, 'Socket.IO server should initialize');

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    // Socket.IO polling handshake endpoint should be reachable
    const res = await fetch(`http://127.0.0.1:${port}/socket.io/?EIO=4&transport=polling`);
    assert.equal(res.status, 200);
  } finally {
    await new Promise((resolve) => io.close(resolve));
  }
});

test('Express app serves /health and protects /tasks with auth middleware', async () => {
  const app = require('../app');
  const server = http.createServer(app);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = await healthRes.json();
    assert.equal(healthBody.status, 'ok');
    assert.equal(typeof healthBody.timestamp, 'string');

    const tasksRes = await fetch(`${baseUrl}/tasks`);
    assert.equal(tasksRes.status, 401);
    const tasksBody = await tasksRes.json();
    assert.equal(tasksBody.success, false);

    // CORS allowed origin (Vercel FE)
    const allowedCorsRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://lifeos-personaldashboard.vercel.app' },
    });
    assert.equal(allowedCorsRes.status, 200);
    assert.equal(
      allowedCorsRes.headers.get('access-control-allow-origin'),
      'https://lifeos-personaldashboard.vercel.app'
    );
    assert.equal(allowedCorsRes.headers.get('access-control-allow-credentials'), 'true');

    // CORS blocked origin
    const blockedCorsRes = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://unauthorized-origin.example' },
    });
    assert.equal(blockedCorsRes.status, 403);

    // Refresh token endpoint validation (missing & invalid)
    const missingRefreshRes = await fetch(`${baseUrl}/users/refresh-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(missingRefreshRes.status, 400);
    const missingRefreshBody = await missingRefreshRes.json();
    assert.equal(missingRefreshBody.code, 'REFRESH_TOKEN_REQUIRED');

    const invalidRefreshRes = await fetch(`${baseUrl}/users/refresh-token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: 'not-a-valid-jwt' }),
    });
    assert.equal(invalidRefreshRes.status, 401);
    const invalidRefreshBody = await invalidRefreshRes.json();
    assert.equal(invalidRefreshBody.code, 'REFRESH_TOKEN_INVALID');

    // Friends, Chat & Calls routes must be protected by auth middleware
    const friendsRes = await fetch(`${baseUrl}/friends`);
    assert.equal(friendsRes.status, 401);
    const chatRes = await fetch(`${baseUrl}/chat/conversations`);
    assert.equal(chatRes.status, 401);
    const callsRes = await fetch(`${baseUrl}/calls/history`);
    assert.equal(callsRes.status, 401);

    // Payments: /plans is public, /my-subscription is protected, /webhook accepts PayOS verification ping
    const plansRes = await fetch(`${baseUrl}/payments/plans`);
    assert.equal(plansRes.status, 200);
    const plansBody = await plansRes.json();
    assert.equal(plansBody.data.tiers.length, 3);
    assert.equal(plansBody.data.billingPlans.length, 4);

    const subRes = await fetch(`${baseUrl}/payments/my-subscription`);
    assert.equal(subRes.status, 401);

    const adminPlansRes = await fetch(`${baseUrl}/payments/admin/plans`);
    assert.equal(adminPlansRes.status, 401);

    const meetingsRes = await fetch(`${baseUrl}/meetings`);
    assert.equal(meetingsRes.status, 401);

    const webhookPingRes = await fetch(`${baseUrl}/payments/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: '00', data: { orderCode: 123 } }),
    });
    assert.equal(webhookPingRes.status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
