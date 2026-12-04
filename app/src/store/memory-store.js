'use strict';

const { StoreDownError } = require('./errors');

// In-memory version of RedisStore with the same methods. The tests use it,
// and so does the app when REDIS_URL is not set. Setting `up = false`
// imitates a Redis outage.
class MemoryStore {
  constructor() {
    this.up = true;
    this.clear();
  }

  clear() {
    this.seq = 0;
    this.jobs = new Map();
    this.queue = [];          // [{ id, score }] sorted by score
    this.printers = {};       // printer number -> job id
    this.ready = [];          // recently finished job ids, newest first
    this.doneJobs = 0;
    this.donePages = 0;
    this.waitSum = 0;
  }

  isUp() {
    return this.up;
  }

  check() {
    if (!this.up) throw new StoreDownError(new Error('memory store is down'));
  }

  async nextNumber() {
    this.check();
    this.seq += 1;
    return this.seq;
  }

  async addJob(job, score) {
    this.check();
    this.jobs.set(job.id, { ...job, status: 'queued', printer: null, startedAt: null });
    this.queue.push({ id: job.id, score });
    this.queue.sort((a, b) => a.score - b.score);
  }

  async getJob(id) {
    this.check();
    const job = this.jobs.get(id);
    return job ? { ...job } : null;
  }

  async position(id) {
    this.check();
    const index = this.queue.findIndex((entry) => entry.id === id);
    if (index === -1) return null;
    const pagesAhead = this.queue.slice(0, index)
      .reduce((sum, entry) => sum + this.jobs.get(entry.id).printPages, 0);
    return { ahead: index, pagesAhead };
  }

  async queueTotals() {
    this.check();
    const pages = this.queue.reduce((sum, entry) => sum + this.jobs.get(entry.id).printPages, 0);
    return { jobs: this.queue.length, pages };
  }

  async printedToday() {
    this.check();
    return { jobs: this.doneJobs, pages: this.donePages };
  }

  // The printer finishes its current job (it becomes ready for collection)
  // and starts the next job in the queue, if there is one.
  async startNext(printer, now) {
    this.check();
    const finished = this.printers[printer] || null;
    if (finished) {
      Object.assign(this.jobs.get(finished), { status: 'ready' });
      this.ready.unshift(finished);
      this.ready = this.ready.slice(0, 12);
    }
    const entry = this.queue.shift();
    if (!entry) {
      delete this.printers[printer];
      return { job: null, finished };
    }
    const job = this.jobs.get(entry.id);
    const waitedSeconds = Math.max(0, (now - job.submittedAt) / 1000);
    Object.assign(job, { status: 'printing', printer, startedAt: now });
    this.printers[printer] = job.id;
    this.doneJobs += 1;
    this.donePages += job.printPages;
    this.waitSum += waitedSeconds;
    return { job: { ...job }, finished, waitedSeconds };
  }

  async listQueue(limit) {
    this.check();
    return this.queue.slice(0, limit).map((entry) => ({ ...this.jobs.get(entry.id) }));
  }

  async board(printers, nextLimit) {
    this.check();
    const totals = await this.queueTotals();
    return {
      printers: Array.from({ length: printers }, (_, i) => ({
        printer: i + 1,
        job: this.printers[i + 1] || null,
      })),
      next: this.queue.slice(0, nextLimit).map((entry) => entry.id),
      ready: this.ready.slice(0, 6),
      waitingJobs: totals.jobs,
      waitingPages: totals.pages,
      printedJobs: this.doneJobs,
      printedPages: this.donePages,
      waitSumSeconds: this.waitSum,
    };
  }

  async cleanup() {
    this.check();
    const deleted = this.jobs.size;
    this.clear();
    return deleted;
  }
}

module.exports = { MemoryStore };
