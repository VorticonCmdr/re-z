// Dev aid: register an oracle play fixture (tests/unit/levelplay.test.js) in
// local/captures/oracle/play: copies NN_pN.emu.bin there (and the Miles answers NN_pN.ail.json
// used for the run, tools/dev/ail_script.mjs) and records the sha256 in meta.json.
//   node tools/dev/play_fixture.mjs OUTDIR NN_pN [NN_pN ...]
// OUTDIR holds NN_pN.emu.bin and, for the runs that replayed the sound card's answers, aNN_N.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const DATA = process.env.Z_DATA_ROOT || R;
const dst = path.join(DATA, 'local/captures/oracle/play');
const [dir, ...names] = process.argv.slice(2);
const metaPath = path.join(dst, 'meta.json');
const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
meta.ailAnswers ||= 'NNp_N.ail.json: the answers of the game\'s AIL_allocate_sample_handle / AIL_sample_status calls from the port (tools/dev/ail_script.mjs), replayed with emu_m2.py --ail-returns';
for (const n of names) {
  const buf = fs.readFileSync(path.join(dir, `${n}.emu.bin`));
  fs.writeFileSync(path.join(dst, `${n}.emu.bin`), buf);
  meta.runs[`${n}.emu.bin`] = crypto.createHash('sha256').update(buf).digest('hex');
  const m = /^(\d+)_p(\d+)$/.exec(n);
  const ail = m ? path.join(dir, `a${Number(m[1])}_${m[2]}.json`) : path.join(dir, `${n}.ail.json`);
  if (fs.existsSync(ail)) fs.copyFileSync(ail, path.join(dst, `${n}.ail.json`));
  console.log(`registered ${n}`);
}
fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2) + '\n');
