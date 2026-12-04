'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  formatJobId, cleanText, parseJob, jobCost, sheetsNeeded, estimateWaitMinutes, JOB_ID,
} = require('../src/jobs');

const PRICES = { bw: 2, color: 10 };

test('job numbers are padded to three digits', () => {
  assert.equal(formatJobId(7), 'P-007');
  assert.equal(formatJobId(42), 'P-042');
  assert.equal(formatJobId(1234), 'P-1234');
  assert.ok(JOB_ID.test('P-001'));
  assert.ok(!JOB_ID.test('p-1'));
  assert.ok(!JOB_ID.test('P-001; DROP'));
});

test('wait estimate shares the pages ahead between printers', () => {
  assert.equal(estimateWaitMinutes(0, 3, 20), 0);
  assert.equal(estimateWaitMinutes(1, 3, 20), 1);
  assert.equal(estimateWaitMinutes(60, 3, 20), 1);
  assert.equal(estimateWaitMinutes(61, 3, 20), 2);
  assert.equal(estimateWaitMinutes(200, 2, 10), 10);
});

test('cost is pages x copies x the rate for the colour mode', () => {
  assert.equal(jobCost({ pages: 10, copies: 1, color: false }, PRICES), 20);
  assert.equal(jobCost({ pages: 10, copies: 3, color: false }, PRICES), 60);
  assert.equal(jobCost({ pages: 4, copies: 2, color: true }, PRICES), 80);
});

test('job input is cleaned and checked', () => {
  assert.equal(cleanText('  Lab   record ', 60), 'Lab record');
  assert.equal(cleanText(undefined, 60), '');
  assert.equal(cleanText('x'.repeat(90), 60).length, 60);
  assert.equal(parseJob({ title: 'Notes', pages: 12 }).job.copies, 1);
  assert.match(parseJob({ title: '', pages: 3 }).error, /document name/);
  assert.match(parseJob({ title: 'Notes', pages: 0 }).error, /Pages/);
  assert.match(parseJob({ title: 'Notes', pages: 2.5 }).error, /Pages/);
  assert.match(parseJob({ title: 'Notes', pages: 5, copies: 11 }).error, /Copies/);
});

test('double-sided jobs need half the sheets, rounded up', () => {
  assert.equal(sheetsNeeded({ pages: 4, copies: 1, duplex: true }), 2);
  assert.equal(sheetsNeeded({ pages: 5, copies: 2, duplex: true }), 6);
  assert.equal(sheetsNeeded({ pages: 1, copies: 3, duplex: true }), 3);
  assert.equal(sheetsNeeded({ pages: 5, copies: 2, duplex: false }), 10);
});
