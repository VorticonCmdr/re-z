import { Jmp2 } from '../formats/jmp2.js';
import { SpriteFile } from '../formats/rsc.js';
import { parseLevels } from '../formats/levels.js';
import { parseMap, tileIndex } from '../formats/map.js';
import { decodeLbm, soundList } from './formats.js';

export const categories = [
  ['sprites', 'Sprites', '▧'], ['images', 'Images', '▣'], ['tiles', 'Tile sets', '▦'],
  ['maps', 'Maps', '◇'], ['palettes', 'Palettes', '◒'], ['sounds', 'Sounds', '≋'],
  ['music', 'Music', '♫'], ['video', 'Video', '▷'], ['files', 'Other files', '⊞'],
];
const types = { LBM: 'images', BLK: 'tiles', MAP: 'maps', PAL: 'palettes', RAW: 'sounds', XMI: 'music', JV: 'video' };
export const readableSize = n => n == null ? 'On demand' : n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;

export async function buildCatalog(provider, status) {
  const assets = [], palettes = new Map(), warnings = [];
  let spriteFile;
  const add = (id, name, source, size, read, extra = {}) => {
    const ext = name.split('.').at(-1).toUpperCase();
    const a = { id, name, source, size, read, ext, kind: types[ext] || 'files', ...extra };
    assets.push(a); return a;
  };
  for (const root of ['hd', 'cd']) {
    for (const path of provider.roots[root]?.keys() || []) {
      const name = path.split('/').at(-1), read = () => provider.read(root, path);
      const source = `${root === 'hd' ? 'Install' : 'CD'} / ${path}`;
      if (path === 'SPRITES.RSC' && root === 'hd') {
        status('Decoding the sprite library…');
        spriteFile = new SpriteFile(await read());
        for (let i = 0; i < spriteFile.count - 1; i++) {
          const raw = spriteFile.raw(i);
          add(`sprite:${i}`, `Sprite ${String(i).padStart(4, '0')}`, 'SPRITES.RSC', raw.length,
            async () => spriteFile.raw(i), { kind: 'sprites', ext: 'RSC', index: i, width: raw[1] * 8, height: raw[0] });
        }
      } else if (/\.PAC$/i.test(name)) {
        status(`Opening ${name}…`);
        try {
          const pac = new Jmp2(await read());
          for (const entry of pac.entries) add(`${root}:${path}:${entry.name}`, entry.name, `${source} / ${entry.name}`, entry.size, async () => pac.get(entry.name));
        } catch (e) {
          if (e.message === 'not a JMP2 archive') add(`${root}:${path}`, name, source, null, read, { note: 'This archive uses a different format. It is available as an original file download.' });
          else warnings.push(`${name}: ${e.message}`);
        }
      } else {
        const size = provider.roots[root].size?.(path);
        const a = add(`${root}:${path}`, name, source, size >= 0 ? size : null, read, { path, root });
        if (a.kind === 'video' && provider.roots[root].readPrefix) a.prefix = n => provider.roots[root].readPrefix(path, n);
      }
    }
  }
  for (const a of assets.filter(a => a.kind === 'palettes')) {
    try { palettes.set(a.name.toUpperCase(), await a.read()); } catch (e) { warnings.push(`${a.name}: ${e.message}`); }
  }
  try {
    const levels = parseLevels(await provider.read('cd', 'Z/LEVELS.DAT'));
    for (const a of assets.filter(a => a.kind === 'maps')) {
      const rec = levels.find(l => l.map.toUpperCase() === a.name.toUpperCase());
      if (rec) a.subtitle = rec.name;
    }
  } catch { /* Maps remain inspectable without the optional level-name index. */ }
  const soundSettings = new Map();
  for (const a of assets.filter(a => a.ext === 'LST' && a.path?.startsWith('AUDIO/'))) {
    for (const setting of soundList(await a.read())) {
      if (!soundSettings.has(setting.name)) soundSettings.set(setting.name, { ...setting, list: a.name, rates: [] });
      const rates = soundSettings.get(setting.name).rates;
      if (!rates.includes(setting.rate)) rates.push(setting.rate);
    }
  }
  for (const a of assets.filter(a => a.kind === 'sounds')) a.sound = soundSettings.get(a.name.toUpperCase());
  return { assets, palettes, spriteFile, warnings, provider };
}

function rgbPalette(pal) {
  if (!pal || pal.length < 768) throw new Error('A 256-colour palette is required');
  return Uint8Array.from(pal.subarray(0, 768), n => Math.round((n & 63) * 255 / 63));
}
export function toRgba(image) {
  const rgba = new Uint8ClampedArray(image.width * image.height * 4);
  for (let i = 0; i < image.pixels.length; i++) {
    const c = image.pixels[i];
    rgba[i * 4] = image.palette[c * 3]; rgba[i * 4 + 1] = image.palette[c * 3 + 1]; rgba[i * 4 + 2] = image.palette[c * 3 + 2];
    rgba[i * 4 + 3] = image.alpha ? image.alpha[i] : 255;
  }
  return rgba;
}
export async function assetImage(catalog, asset, paletteName = 'DESERT.PAL', team = 0) {
  const palette = () => rgbPalette(catalog.palettes.get(paletteName));
  if (asset.kind === 'sprites') {
    const sprite = catalog.spriteFile.get(asset.index), pal = palette(), alpha = new Uint8Array(sprite.pixels.length).fill(255);
    const pixels = sprite.pixels.slice();
    for (let y = 0; y < sprite.height; y++) for (let x = 0; x < sprite.width; x++) {
      const i = y * sprite.width + x, c = pixels[i], mode = sprite.rows[y];
      if ((mode === 2 || mode === 6) && c === 0) alpha[i] = 0;
      if (team && (mode === 4 || mode === 6) && c >= 16 && c < 32) pixels[i] = c - 16 + team * 16;
    }
    return { width: sprite.width, height: sprite.height, pixels, palette: pal, alpha };
  }
  if (asset.kind === 'images') return decodeLbm(await asset.read());
  if (asset.kind === 'palettes') {
    const pal = rgbPalette(await asset.read()), pixels = new Uint8Array(256 * 256);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) pixels[y * 256 + x] = (y >> 4) * 16 + (x >> 4);
    return { width: 256, height: 256, pixels, palette: pal };
  }
  if (asset.kind === 'tiles' || asset.kind === 'maps') {
    let map, tiles, pal;
    if (asset.kind === 'maps') {
      map = parseMap(await asset.read());
      const base = map.tileset.replace(/\.LBM$/i, '').toUpperCase();
      const tileAsset = catalog.assets.find(a => a.name.toUpperCase() === base + '.BLK');
      if (!tileAsset) throw new Error(`Missing ${base}.BLK`);
      tiles = await tileAsset.read(); pal = rgbPalette(catalog.palettes.get(base + '.PAL'));
    } else { tiles = await asset.read(); pal = rgbPalette(catalog.palettes.get(asset.name.replace(/\.BLK$/i, '.PAL').toUpperCase())); }
    const columns = map ? map.width : 32, rows = map ? map.height : Math.ceil(tiles.length / 256 / columns);
    const width = columns * 16, height = rows * 16, pixels = new Uint8Array(width * height);
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const index = map ? tileIndex(map.plane0, map.plane1, x, y) : y * columns + x;
      for (let yy = 0; yy < 16; yy++) pixels.set(tiles.subarray(index * 256 + yy * 16, index * 256 + yy * 16 + 16), (y * 16 + yy) * width + x * 16);
    }
    return { width, height, pixels, palette: pal, map };
  }
  return null;
}
