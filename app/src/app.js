'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const { createMetrics } = require('./metrics');
const { StoreDownError } = require('./store/errors');
const {
  JOB_ID, formatJobId, parseJob, printPages, sheetsNeeded, jobCost, estimateWaitMinutes,
} = require('./jobs');

function pinMatches(given, expected) {
  if (!expected || typeof given !== 'string') return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function createApp({ store, config, logger = console }) {
  const app = express();
  const metrics = createMetrics({ store, config });
  const eta = (pagesAhead) => estimateWaitMinutes(pagesAhead, config.printers, config.pagesPerMinute);

  app.disable('x-powered-by');
  app.use(express.json({ limit: '10kb' }));
  // Every answer says which pod, node and version produced it.
  app.use((req, res, next) => {
    res.set('X-Served-By', config.podName);
    res.set('X-Served-Node', config.nodeName);
    res.set('X-App-Version', `${config.version}+${config.gitSha}`);
    next();
  });
  app.use(metrics.middleware);

  // Used by the liveness and readiness probes. It stays "ok" when Redis is
  // down on purpose: restarting the app pods would not fix Redis.
  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      redis: store.isUp() ? 'up' : 'down',
      pod: config.podName,
      version: config.version,
    });
  });

  app.get('/metrics', async (req, res) => {
    res.set('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  app.get('/api/info', (req, res) => {
    res.json({
      shopName: config.shopName,
      shopTagline: config.shopTagline,
      printers: config.printers,
      pagesPerMinute: config.pagesPerMinute,
      prices: config.prices,
      version: config.version,
      gitSha: config.gitSha,
      pod: config.podName,
      node: config.nodeName,
    });
  });

  // A student sends a print job.
  app.post('/api/jobs', async (req, res) => {
    const { job, error } = parseJob(req.body);
    if (error) return res.status(400).json({ error });
    const now = Date.now();
    const before = await store.queueTotals();
    const id = formatJobId(await store.nextNumber());
    const record = {
      ...job,
      id,
      printPages: printPages(job),
      sheets: sheetsNeeded(job),
      cost: jobCost(job, config.prices),
      submittedAt: now,
    };
    await store.addJob(record, now);
    metrics.jobsSubmitted.inc({ mode: job.color ? 'color' : 'bw' });
    metrics.sheetsUsed.inc({ sides: job.duplex ? 'double' : 'single' }, record.sheets);
    return res.status(201).json({
      job: id,
      ahead: before.jobs,
      pagesAhead: before.pages,
      estimatedWaitMinutes: eta(before.pages),
      printPages: record.printPages,
      sheets: record.sheets,
      duplex: job.duplex,
      cost: record.cost,
      submittedAt: now,
    });
  });

  // Status of one job: queued, printing or ready for collection.
  app.get('/api/jobs/:id', async (req, res) => {
    const id = String(req.params.id).toUpperCase();
    if (!JOB_ID.test(id)) return res.status(400).json({ error: 'Invalid job number' });
    const job = await store.getJob(id);
    if (!job) return res.status(404).json({ error: 'Job not found' });
    if (job.status !== 'queued') {
      return res.json({ job: id, status: job.status, printer: job.printer, cost: job.cost });
    }
    const pos = (await store.position(id)) ?? { ahead: 0, pagesAhead: 0 };
    return res.json({
      job: id,
      status: 'queued',
      ahead: pos.ahead,
      pagesAhead: pos.pagesAhead,
      estimatedWaitMinutes: eta(pos.pagesAhead),
      cost: job.cost,
    });
  });

  // Data for the shop display screen.
  app.get('/api/board', async (req, res) => {
    const b = await store.board(config.printers, 8);
    res.json({
      printers: b.printers,
      next: b.next,
      ready: b.ready,
      waitingJobs: b.waitingJobs,
      waitingPages: b.waitingPages,
      printedJobs: b.printedJobs,
      printedPages: b.printedPages,
      avgWaitMinutes: b.printedJobs ? Math.round(b.waitSumSeconds / b.printedJobs / 60) : 0,
    });
  });

  // Operator routes need the PIN that Kubernetes injects from a Secret.
  function requireOperator(req, res, next) {
    if (!pinMatches(req.get('x-operator-pin'), config.operatorPin)) {
      return res.status(401).json({ error: 'Wrong operator PIN' });
    }
    return next();
  }

  app.post('/api/operator/login', requireOperator, (req, res) => {
    res.json({ ok: true, printers: config.printers });
  });

  // The printer finishes its current job and starts the next one.
  app.post('/api/operator/next', requireOperator, async (req, res) => {
    const printer = Number.parseInt(req.body?.printer, 10);
    if (!(printer >= 1 && printer <= config.printers)) {
      return res.status(400).json({ error: `Printer must be between 1 and ${config.printers}` });
    }
    const { job, finished, waitedSeconds } = await store.startNext(printer, Date.now());
    if (!job) return res.json({ job: null, finished, message: 'No jobs waiting' });
    metrics.jobsStarted.inc({ printer: String(printer) });
    metrics.pagesPrinted.inc({ mode: job.color ? 'color' : 'bw' }, job.printPages);
    metrics.waitTime.observe(waitedSeconds);
    return res.json({
      job: job.id,
      title: job.title,
      name: job.name,
      printPages: job.printPages,
      color: job.color,
      duplex: job.duplex,
      printer,
      finished,
      waitedSeconds: Math.round(waitedSeconds),
    });
  });

  app.get('/api/operator/queue', requireOperator, async (req, res) => {
    const jobs = await store.listQueue(50);
    res.json({
      jobs: jobs.map((j) => ({
        job: j.id, name: j.name, title: j.title, pages: j.pages, copies: j.copies,
        color: j.color, duplex: j.duplex, printPages: j.printPages, sheets: j.sheets,
        cost: j.cost, submittedAt: j.submittedAt,
      })),
    });
  });

  // Called by the nightly-cleanup CronJob when the shop closes.
  app.post('/api/admin/cleanup', requireOperator, async (req, res) => {
    const deleted = await store.cleanup();
    logger.log(`[cleanup] queue cleared, ${deleted} keys removed`);
    res.json({ ok: true, deleted });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof StoreDownError) {
      return res.status(503).json({
        error: 'The print queue is offline right now. Please hand your file to the counter staff.',
      });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    logger.error(err);
    return res.status(500).json({ error: 'Something went wrong' });
  });

  return app;
}

module.exports = { createApp };
