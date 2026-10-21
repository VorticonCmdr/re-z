// Prints the manifest of the ignored video fixtures (local/captures/oracle/frames_long, vga_long) as markdown for
// docs/evidence/video-long.md: per level the passes compared, the number of sampled loop heads, whether the memory at the stop is
// stored, the sha256 of the start state and of the per-pass frame hash list (no pixel data). Usage: node tools/dev/video_manifest.mjs
import fs from 'node:fs';
import path from 'node:path';
const R = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const root = process.env.Z_DATA_ROOT || R;
for (const [dir, title] of [['frames_long', 'SVGA (640x400)'], ['vga_long', 'VGA (SVGA Off, 320x200)']]) {
  const meta = JSON.parse(fs.readFileSync(path.join(root, 'local/captures/oracle', dir, 'meta.json'), 'utf8'));
  console.log(`\n### ${title}: local/captures/oracle/${dir}\n`);
  console.log('| level | passes | sampled heads | memory at the stop | start state sha256 | per-pass hash list sha256 |');
  console.log('|---|---|---|---|---|---|');
  for (const L of Object.keys(meta.levels).map(Number).sort((a, b) => a - b)) {
    const l = meta.levels[L];
    console.log(`| ${L} | ${l.passes} | ${l.heads.length} | ${l.mem ? 'yes' : 'no'} | ${l.start.slice(0, 16)}.. | ${l.hash ? meta.files[l.hash].slice(0, 16) + '..' : '-'} |`);
  }
  for (const key of ['extras', 'dialogs', 'switches', 'scenarios']) {
    if (!meta[key]) continue;
    console.log(`\n${key}: ${Object.entries(meta[key]).map(([k, v]) => `${k} (level ${v.level}${v.frames ? ', ' + v.frames.length + ' pictures' : ''})`).join(', ')}`);
  }
}
