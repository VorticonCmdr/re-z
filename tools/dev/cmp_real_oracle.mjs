import fs from 'node:fs';
import { classifyIngame, INGAME_CLASSES } from '../../tests/unit/levels.js';
const [a, b, c] = process.argv.slice(2); // real, oracle, (second real)
// captures start at CAP (default 0x2ce000: scenario captures); classifyIngame works on 0x21f000-based ranges
const LO = 0x21f000, CAP = parseInt(process.env.CAP || '2ce000', 16), PAD = CAP - LO;
const pad = (x) => { const o = new Uint8Array(PAD + x.length); o.set(x, PAD); return o; };
// ORACLE_FROM_LO=1: the oracle file starts at 0x21f000 (fixtures local/captures/oracle/*) instead of at CAP
const rd = (f, lo21f) => { const x = new Uint8Array(fs.readFileSync(f)); return lo21f ? x.subarray(PAD, PAD + 0x860000 - CAP) : x; };
const A = pad(rd(a)), B = pad(rd(b, process.env.ORACLE_FROM_LO));
const mem = new Uint8Array(LO + A.length); mem.set(A, LO);
const r = classifyIngame(mem, B);
let noise = new Set();
if (c) { const C = pad(new Uint8Array(fs.readFileSync(c))); for (let i = 0; i < A.length; i++) if (A[i] !== C[i]) noise.add(LO + i); }
const rest = r.rest.filter((x) => !noise.has(x));
console.log('classes', JSON.stringify(r.counts), 'unclassified', r.rest.length, 'not in real-vs-real noise', rest.length);
// group runs
const runs = []; for (const x of rest) { const l = runs[runs.length - 1]; if (l && x - l[1] <= 8) l[1] = x; else runs.push([x, x]); }
for (const [s, e] of runs.slice(0, +process.env.N || 60)) console.log((s - 0x1fe000).toString(16), '+' + (e - s + 1), 'real', Buffer.from(A.subarray(s - LO, s - LO + 4)).toString('hex'), 'oracle', Buffer.from(B.subarray(s - LO, s - LO + 4)).toString('hex'));
