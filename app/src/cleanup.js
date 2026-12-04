'use strict';

// Run by the nightly-cleanup CronJob when the print shop closes: clears the
// queue so job numbers start again from P-001 the next morning.

const { request } = require('./http-client');

const BASE = process.env.TARGET_URL || 'http://printhub';

request(BASE, 'POST', '/api/admin/cleanup', { pin: process.env.OPERATOR_PIN || '' })
  .then((res) => {
    console.log(`Cleanup returned ${res.status}: ${JSON.stringify(res.body)}`);
    process.exit(res.status === 200 ? 0 : 1);
  })
  .catch((err) => {
    console.error(`Cleanup failed: ${err.message}`);
    process.exit(1);
  });
