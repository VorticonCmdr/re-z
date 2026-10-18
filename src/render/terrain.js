// Terrain renderer: 16x16 8-bit tiles from <TILESET>.BLK (512 tiles, 256 bytes each).
// Draws the map window at pixel scroll (sx, sy) into a framebuffer rectangle.
import { tileIndex } from '../formats/map.js';

export const TILE = 16;

export function drawTerrain(fb, map, blk, sx, sy, vx = 0, vy = 0, vw = 544, vh = 368) {
  const px = fb.pixels;
  const W = fb.width;
  const mapW = map.width * TILE;
  const mapH = map.height * TILE;
  for (let y = 0; y < vh; y++) {
    const my = sy + y;
    const row = (vy + y) * W + vx;
    if (my < 0 || my >= mapH) {
      px.fill(0, row, row + vw);
      continue;
    }
    const ty = my >> 4;
    const fy = (my & 15) << 4;
    for (let x = 0; x < vw; x++) {
      const mx = sx + x;
      if (mx < 0 || mx >= mapW) {
        px[row + x] = 0;
        continue;
      }
      const t = tileIndex(map.plane0, map.plane1, mx >> 4, ty);
      px[row + x] = blk[(t << 8) | fy | (mx & 15)];
    }
  }
}
