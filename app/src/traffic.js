'use strict';

// Student traffic generator. Runs as its own Deployment so the dashboard
// always has live data. Students send jobs quickly in "rush" periods (just
// before classes) and slowly in "quiet" periods; each printer starts the next
// job, "prints" it for a time that depends on its size, and repeats.

const { request } = require('./http-client');

const BASE = process.env.TARGET_URL || 'http://printhub';
const PIN = process.env.OPERATOR_PIN || '';
const PRINTERS = Number(process.env.PRINTERS) || 3;
const PHASE_MS = (Number(process.env.PHASE_MINUTES) || 5) * 60 * 1000;
const NAMES = [
  'Aditi', 'Rahul', 'Sneha', 'Karthik', 'Megha', 'Arnav', 'Pooja', 'Imran', 'Divya',
  'Rohit', 'Ayesha', 'Varun', 'Nandini', 'Siddharth', 'Tanvi', 'Harsh', 'Riya', 'Joel',
];
const DOCUMENTS = [
  'DBMS assignment', 'Lab record', 'Resume', 'Project report', 'Hall ticket',
  'Research paper', 'Internship letter', 'Seminar slides', 'Question bank',
  'Mini project synopsis', 'Fee receipt', 'Cloud computing notes',
];

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const between = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];
const isRush = () => Math.floor(Date.now() / PHASE_MS) % 2 === 0;

function randomJob() {
  const big = Math.random() < 0.15;
  return {
    name: pick(NAMES),
    title: pick(DOCUMENTS),
    pages: big ? Math.round(between(30, 80)) : Math.round(between(1, 18)),
    copies: Math.random() < 0.2 ? 2 : 1,
    color: Math.random() < 0.15,
    duplex: Math.random() < 0.4,  // ignored by versions without duplex printing
  };
}

async function students() {
  for (;;) {
    await sleep(isRush() ? between(2000, 4000) : between(8000, 15000));
    try {
      const res = await request(BASE, 'POST', '/api/jobs', { body: randomJob() });
      console.log(`[student] ${res.status} ${res.body?.job ?? res.body?.error ?? ''} via ${res.servedBy}`);
    } catch (err) {
      console.log(`[student] failed: ${err.message}`);
    }
  }
}

async function printer(n) {
  await sleep(between(0, 5000));
  for (;;) {
    let wait = 6000;
    try {
      const res = await request(BASE, 'POST', '/api/operator/next', { body: { printer: n }, pin: PIN });
      console.log(`[printer ${n}] ${res.status} ${res.body?.job ?? res.body?.message ?? res.body?.error ?? ''}`);
      // ~0.35 s per printed page, between 8 and 25 seconds per job
      if (res.body?.job) wait = Math.min(25000, Math.max(8000, res.body.printPages * 350));
    } catch (err) {
      console.log(`[printer ${n}] failed: ${err.message}`);
    }
    await sleep(wait + between(0, 3000));
  }
}

async function displayScreen() {
  for (;;) {
    await sleep(3000);
    try { await request(BASE, 'GET', '/api/board'); } catch { /* ignore */ }
  }
}

console.log(`Sending student traffic to ${BASE} with ${PRINTERS} printers`);
students();
for (let i = 1; i <= PRINTERS; i += 1) printer(i);
displayScreen();
