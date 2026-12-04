'use strict';

const { StoreDownError } = require('./errors');

// Redis keys (all start with "ph:" so the nightly cleanup can find them)
const SEQ = 'ph:seq';                 // last job number handed out
const QUEUE = 'ph:queue';             // sorted set of waiting job ids
const READY = 'ph:ready';             // list of finished job ids, newest first
const PAGES_WAITING = 'ph:pages_waiting';
const DONE_JOBS = 'ph:done_jobs';     // jobs started today
const DONE_PAGES = 'ph:done_pages';   // pages started today
const WAIT_SUM = 'ph:waitsum';        // seconds waited by those jobs
const TTL = 60 * 60 * 24;             // job records expire after a day
const jobKey = (id) => `ph:job:${id}`;
const printerKey = (n) => `ph:printer:${n}`;

function toJob(hash) {
  if (!hash || !hash.id) return null;
  return {
    id: hash.id,
    name: hash.name || '',
    title: hash.title || '',
    pages: Number(hash.pages),
    copies: Number(hash.copies),
    color: hash.color === 'true',
    duplex: hash.duplex === 'true',
    printPages: Number(hash.printPages),
    sheets: Number(hash.sheets) || Number(hash.printPages),
    cost: Number(hash.cost),
    submittedAt: Number(hash.submittedAt),
    status: hash.status,
    printer: hash.printer ? Number(hash.printer) : null,
    startedAt: hash.startedAt ? Number(hash.startedAt) : null,
  };
}

// MULTI and pipeline results come back as [err, value] pairs.
function unwrap(results) {
  for (const [err] of results) if (err) throw err;
  return results.map(([, value]) => value);
}

class RedisStore {
  constructor(client) {
    this.client = client;
  }

  isUp() {
    return this.client.status === 'ready';
  }

  async run(fn) {
    try {
      return await fn(this.client);
    } catch (err) {
      throw new StoreDownError(err);
    }
  }

  // INCR is atomic, so two pods never give out the same job number.
  nextNumber() {
    return this.run((c) => c.incr(SEQ));
  }

  addJob(job, score) {
    const record = { ...job, color: String(job.color), duplex: String(job.duplex === true), status: 'queued' };
    return this.run(async (c) => {
      unwrap(await c.multi()
        .hset(jobKey(job.id), record)
        .expire(jobKey(job.id), TTL)
        .zadd(QUEUE, score, job.id)
        .incrby(PAGES_WAITING, job.printPages)
        .exec());
    });
  }

  getJob(id) {
    return this.run(async (c) => toJob(await c.hgetall(jobKey(id))));
  }

  position(id) {
    return this.run(async (c) => {
      const rank = await c.zrank(QUEUE, id);
      if (rank === null) return null;
      if (rank === 0) return { ahead: 0, pagesAhead: 0 };
      const ids = await c.zrange(QUEUE, 0, rank - 1);
      const pipe = c.pipeline();
      ids.forEach((jobId) => pipe.hget(jobKey(jobId), 'printPages'));
      const pages = unwrap(await pipe.exec()).reduce((sum, p) => sum + (Number(p) || 0), 0);
      return { ahead: rank, pagesAhead: pages };
    });
  }

  queueTotals() {
    return this.run(async (c) => {
      const [jobs, pages] = unwrap(await c.pipeline().zcard(QUEUE).get(PAGES_WAITING).exec());
      return { jobs, pages: Math.max(0, Number(pages) || 0) };
    });
  }

  printedToday() {
    return this.run(async (c) => {
      const [jobs, pages] = await c.mget(DONE_JOBS, DONE_PAGES);
      return { jobs: Number(jobs) || 0, pages: Number(pages) || 0 };
    });
  }

  // ZPOPMIN takes the first job and removes it in one step, so two printers
  // asking at the same moment always get different jobs.
  startNext(printer, now) {
    return this.run(async (c) => {
      const [id] = await c.zpopmin(QUEUE);
      const job = id ? toJob(await c.hgetall(jobKey(id))) : null;
      // SET ... GET swaps the printer's job and returns the one it had before
      const finished = job
        ? await c.set(printerKey(printer), job.id, 'EX', TTL, 'GET')
        : await c.getdel(printerKey(printer));
      const tx = c.multi();
      if (finished) {
        tx.hset(jobKey(finished), { status: 'ready' }).lpush(READY, finished).ltrim(READY, 0, 11);
      }
      let waitedSeconds = 0;
      if (job) {
        waitedSeconds = Math.max(0, (now - job.submittedAt) / 1000);
        Object.assign(job, { status: 'printing', printer, startedAt: now });
        tx.hset(jobKey(job.id), { status: 'printing', printer, startedAt: now })
          .decrby(PAGES_WAITING, job.printPages)
          .incr(DONE_JOBS)
          .incrby(DONE_PAGES, job.printPages)
          .incrbyfloat(WAIT_SUM, waitedSeconds);
      }
      unwrap(await tx.exec());
      return { job, finished, waitedSeconds };
    });
  }

  listQueue(limit) {
    return this.run(async (c) => {
      const ids = await c.zrange(QUEUE, 0, limit - 1);
      if (ids.length === 0) return [];
      const pipe = c.pipeline();
      ids.forEach((id) => pipe.hgetall(jobKey(id)));
      return unwrap(await pipe.exec()).map(toJob).filter(Boolean);
    });
  }

  board(printers, nextLimit) {
    return this.run(async (c) => {
      const keys = Array.from({ length: printers }, (_, i) => printerKey(i + 1));
      const [current, next, ready, jobs, pages, doneJobs, donePages, waitSum] = unwrap(await c.pipeline()
        .mget(keys)
        .zrange(QUEUE, 0, nextLimit - 1)
        .lrange(READY, 0, 5)
        .zcard(QUEUE)
        .get(PAGES_WAITING)
        .get(DONE_JOBS)
        .get(DONE_PAGES)
        .get(WAIT_SUM)
        .exec());
      return {
        printers: current.map((id, i) => ({ printer: i + 1, job: id })),
        next,
        ready,
        waitingJobs: jobs,
        waitingPages: Math.max(0, Number(pages) || 0),
        printedJobs: Number(doneJobs) || 0,
        printedPages: Number(donePages) || 0,
        waitSumSeconds: Number(waitSum) || 0,
      };
    });
  }

  // Nightly cleanup: delete every PrintHub key so numbering starts at P-001.
  cleanup() {
    return this.run(async (c) => {
      let cursor = '0';
      let deleted = 0;
      do {
        const [nextCursor, keys] = await c.scan(cursor, 'MATCH', 'ph:*', 'COUNT', 200);
        cursor = nextCursor;
        if (keys.length) deleted += await c.del(...keys);
      } while (cursor !== '0');
      return deleted;
    });
  }
}

module.exports = { RedisStore };
