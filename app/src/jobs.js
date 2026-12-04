'use strict';

// Pure helpers for print jobs. Kept free of Express and Redis so they are
// easy to unit test.

const JOB_ID = /^P-\d{3,6}$/;
const LIMITS = { pages: 300, copies: 10 };

function formatJobId(number) {
  return `P-${String(number).padStart(3, '0')}`;
}

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

// Checks a job sent by the submit page. Returns { job } or { error }.
function parseJob(body = {}) {
  const pages = Number(body.pages);
  const copies = body.copies === undefined ? 1 : Number(body.copies);
  const title = cleanText(body.title, 60);
  if (!title) return { error: 'Please enter the document name' };
  if (!Number.isInteger(pages) || pages < 1 || pages > LIMITS.pages) {
    return { error: `Pages must be between 1 and ${LIMITS.pages}` };
  }
  if (!Number.isInteger(copies) || copies < 1 || copies > LIMITS.copies) {
    return { error: `Copies must be between 1 and ${LIMITS.copies}` };
  }
  return {
    job: {
      name: cleanText(body.name, 40),
      title,
      pages,
      copies,
      color: body.color === true,
      duplex: body.duplex === true,
    },
  };
}

// Printed pages (sides) for the job: what the printer actually has to print.
function printPages(job) {
  return job.pages * job.copies;
}

// Sheets of paper used. Double-sided printing puts two pages on each sheet;
// an odd page count still needs a whole sheet for the last page.
function sheetsNeeded(job) {
  if (!job.duplex) return job.pages * job.copies;
  return Math.floor(job.pages / 2) * job.copies;
}

// Price in rupees: every printed side costs the black-and-white or colour rate.
function jobCost(job, prices) {
  return printPages(job) * (job.color ? prices.color : prices.bw);
}

// Rough wait: the pages queued ahead are shared between the printers.
function estimateWaitMinutes(pagesAhead, printers, pagesPerMinute) {
  if (pagesAhead <= 0) return 0;
  return Math.ceil(pagesAhead / (printers * pagesPerMinute));
}

module.exports = {
  JOB_ID, LIMITS, formatJobId, cleanText, parseJob, printPages, sheetsNeeded, jobCost, estimateWaitMinutes,
};
