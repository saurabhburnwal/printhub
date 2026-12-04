'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { MemoryStore } = require('../src/store/memory-store');

const PIN = '5678';
const quietLogger = { log() {}, error() {} };

async function startApp() {
  const store = new MemoryStore();
  const config = loadConfig({
    OPERATOR_PIN: PIN, PRINTERS: '2', PAGES_PER_MINUTE: '10', POD_NAME: 'test-pod',
  });
  const app = createApp({ store, config, logger: quietLogger });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, { body, pin } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (pin) headers['X-Operator-Pin'] = pin;
    const res = await fetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, body: json, text, headers: res.headers };
  };
  return { store, call, close: () => new Promise((resolve) => { server.close(resolve); }) };
}

test('health check answers with the pod name', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const res = await app.call('GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
  assert.equal(res.headers.get('x-served-by'), 'test-pod');
});

test('jobs get numbers in order with cost and wait estimate', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const first = await app.call('POST', '/api/jobs', { body: { title: 'Resume', pages: 2 } });
  const second = await app.call('POST', '/api/jobs', { body: { title: 'Lab record', pages: 30, copies: 2 } });
  const third = await app.call('POST', '/api/jobs', { body: { title: 'Poster', pages: 1, color: true } });
  assert.equal(first.status, 201);
  assert.equal(first.body.job, 'P-001');
  assert.equal(first.body.cost, 4);
  assert.equal(second.body.job, 'P-002');
  assert.equal(second.body.printPages, 60);
  assert.equal(third.body.ahead, 2);
  assert.equal(third.body.pagesAhead, 62);
  assert.equal(third.body.estimatedWaitMinutes, 4);
  assert.equal(third.body.cost, 10);
});

test('invalid jobs and job numbers are rejected', async (t) => {
  const app = await startApp();
  t.after(app.close);
  assert.equal((await app.call('POST', '/api/jobs', { body: { title: 'Notes', pages: 0 } })).status, 400);
  assert.equal((await app.call('POST', '/api/jobs', { body: { pages: 3 } })).status, 400);
  assert.equal((await app.call('GET', '/api/jobs/hello')).status, 400);
  assert.equal((await app.call('GET', '/api/jobs/P-999')).status, 404);
});

test('operator routes need the right PIN', async (t) => {
  const app = await startApp();
  t.after(app.close);
  assert.equal((await app.call('POST', '/api/operator/next', { body: { printer: 1 } })).status, 401);
  assert.equal((await app.call('POST', '/api/operator/next', { body: { printer: 1 }, pin: '0000' })).status, 401);
  assert.equal((await app.call('POST', '/api/operator/login', { pin: PIN })).status, 200);
  assert.equal((await app.call('POST', '/api/operator/next', { body: { printer: 7 }, pin: PIN })).status, 400);
});

test('printers take jobs in order and finished jobs become ready', async (t) => {
  const app = await startApp();
  t.after(app.close);
  await app.call('POST', '/api/jobs', { body: { title: 'Resume', pages: 2 } });
  await app.call('POST', '/api/jobs', { body: { title: 'Notes', pages: 5 } });

  const start1 = await app.call('POST', '/api/operator/next', { body: { printer: 2 }, pin: PIN });
  assert.equal(start1.body.job, 'P-001');
  assert.equal(start1.body.printer, 2);
  assert.equal((await app.call('GET', '/api/jobs/P-001')).body.status, 'printing');

  // printer 2 asks again: P-001 is finished and P-002 starts
  const start2 = await app.call('POST', '/api/operator/next', { body: { printer: 2 }, pin: PIN });
  assert.equal(start2.body.job, 'P-002');
  assert.equal(start2.body.finished, 'P-001');
  const done = await app.call('GET', '/api/jobs/P-001');
  assert.equal(done.body.status, 'ready');
  assert.equal(done.body.printer, 2);

  const empty = await app.call('POST', '/api/operator/next', { body: { printer: 1 }, pin: PIN });
  assert.equal(empty.body.job, null);

  const board = await app.call('GET', '/api/board');
  assert.deepEqual(board.body.printers, [{ printer: 1, job: null }, { printer: 2, job: 'P-002' }]);
  assert.deepEqual(board.body.ready, ['P-001']);
  assert.equal(board.body.printedJobs, 2);
  assert.equal(board.body.printedPages, 7);
});

test('job routes return 503 when Redis is down but health stays up', async (t) => {
  const app = await startApp();
  t.after(app.close);
  app.store.up = false;
  const res = await app.call('POST', '/api/jobs', { body: { title: 'Notes', pages: 3 } });
  assert.equal(res.status, 503);
  const health = await app.call('GET', '/health');
  assert.equal(health.status, 200);
  assert.equal(health.body.redis, 'down');
});

test('metrics endpoint exposes print shop metrics', async (t) => {
  const app = await startApp();
  t.after(app.close);
  await app.call('POST', '/api/jobs', { body: { title: 'Notes', pages: 3, copies: 2 } });
  const res = await app.call('GET', '/metrics');
  assert.equal(res.status, 200);
  assert.match(res.text, /printhub_jobs_submitted_total\{mode="bw"\} 1/);
  assert.match(res.text, /printhub_queue_jobs 1/);
  assert.match(res.text, /printhub_queue_pages 6/);
  assert.match(res.text, /printhub_redis_up 1/);
  assert.match(res.text, /printhub_http_requests_total/);
});

test('double-sided jobs use fewer sheets and are marked for the operator', async (t) => {
  const app = await startApp();
  t.after(app.close);
  const job = await app.call('POST', '/api/jobs', { body: { title: 'Thesis', pages: 9, copies: 2, duplex: true } });
  assert.equal(job.status, 201);
  assert.equal(job.body.printPages, 18);
  assert.equal(job.body.sheets, 10);
  assert.equal(job.body.cost, 36);
  const queue = await app.call('GET', '/api/operator/queue', { pin: PIN });
  assert.equal(queue.body.jobs[0].duplex, true);
  assert.equal(queue.body.jobs[0].sheets, 10);
});
