'use strict';

const client = require('prom-client');

// Each app instance has its own registry, so the tests can start many apps.
function createMetrics({ store, config }) {
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });
  const registers = [registry];

  const httpRequests = new client.Counter({
    name: 'printhub_http_requests_total',
    help: 'HTTP requests answered, by route and status code',
    labelNames: ['method', 'route', 'status'],
    registers,
  });

  const httpDuration = new client.Histogram({
    name: 'printhub_http_request_duration_seconds',
    help: 'Time taken to answer HTTP requests',
    labelNames: ['method', 'route'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
    registers,
  });

  const jobsSubmitted = new client.Counter({
    name: 'printhub_jobs_submitted_total',
    help: 'Print jobs sent by students, by colour mode',
    labelNames: ['mode'],
    registers,
  });

  const jobsStarted = new client.Counter({
    name: 'printhub_jobs_started_total',
    help: 'Print jobs started, by printer',
    labelNames: ['printer'],
    registers,
  });

  const pagesPrinted = new client.Counter({
    name: 'printhub_pages_printed_total',
    help: 'Printed pages (sides) sent to the printers',
    labelNames: ['mode'],
    registers,
  });

  const sheetsUsed = new client.Counter({
    name: 'printhub_sheets_used_total',
    help: 'Sheets of paper needed by submitted jobs, single or double-sided',
    labelNames: ['sides'],
    registers,
  });

  const waitTime = new client.Histogram({
    name: 'printhub_wait_seconds',
    help: 'Time between submitting a job and a printer starting it',
    buckets: [10, 30, 60, 120, 300, 600, 900, 1800, 3600],
    registers,
  });

  // These gauges read Redis when Prometheus scrapes. Every pod reports the
  // same value, so the dashboard uses max() for them.
  new client.Gauge({
    name: 'printhub_queue_jobs',
    help: 'Jobs waiting for a printer',
    registers,
    async collect() {
      try { this.set((await store.queueTotals()).jobs); } catch { /* Redis down: keep last value */ }
    },
  });

  new client.Gauge({
    name: 'printhub_queue_pages',
    help: 'Pages waiting to be printed',
    registers,
    async collect() {
      try { this.set((await store.queueTotals()).pages); } catch { /* Redis down: keep last value */ }
    },
  });

  new client.Gauge({
    name: 'printhub_printed_jobs_today',
    help: 'Jobs started since the last nightly cleanup',
    registers,
    async collect() {
      try { this.set((await store.printedToday()).jobs); } catch { /* Redis down: keep last value */ }
    },
  });

  new client.Gauge({
    name: 'printhub_redis_up',
    help: '1 when this pod is connected to Redis, 0 when not',
    registers,
    collect() {
      this.set(store.isUp() ? 1 : 0);
    },
  });

  const appInfo = new client.Gauge({
    name: 'printhub_app_info',
    help: 'Running version of PrintHub',
    labelNames: ['version', 'git_sha'],
    registers,
  });
  appInfo.set({ version: config.version, git_sha: config.gitSha }, 1);

  function middleware(req, res, next) {
    const end = httpDuration.startTimer();
    res.on('finish', () => {
      let route = 'static';
      if (req.route) route = req.baseUrl + req.route.path;
      else if (res.statusCode === 404) route = 'not_found';
      httpRequests.inc({ method: req.method, route, status: res.statusCode });
      end({ method: req.method, route });
    });
    next();
  }

  return { registry, middleware, jobsSubmitted, jobsStarted, pagesPrinted, sheetsUsed, waitTime };
}

module.exports = { createMetrics };
