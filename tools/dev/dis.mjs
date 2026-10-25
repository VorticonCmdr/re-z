// EXPLORATORY: dump the fresh memory image's bytes at static code addresses as hex (feed to capstone: `| python3 tools/dev/dis.py`). node tools/dev/dis.mjs ADDR LEN
import fs from 'node:fs';
import { buildMemory } from '../../src/game/image.js';
import { S } from '../../src/game/memory.js';
const { mem } = buildMemory(new Uint8Array(fs.readFileSync('game/Z/ZED.EXE')));
const a = parseInt(process.argv[2], 16), n = Number(process.argv[3] || 64);
console.log(a.toString(16), Buffer.from(mem.u8a.subarray(S(a), S(a) + n)).toString('hex'));
