// Tight loops of the card reading, run by the browser itself instead of by numpy. They read and write the reader's own memory: arguments named *At are addresses.
// The same steps as in card_pose.py and card_digit.py, which are used where this file is not loaded.
const readerKernels = mod => {
  const near = v => { const r = Math.round(v); return r - v === .5 && r % 2 !== 0 ? r - 1 : r; }, f = Math.fround;     // numpy rounds halves to the even number
  // How well an edge lies along points (x, y) + s * (ux, uy), s = a, a + .1, ... below b (in cells of S pixels), across direction (nx, ny)
  const edge = (m, x, y, ux, uy, s, nx, ny, blind) => {
    let ok = 0, sum = 0; const n = s.length, { G, I, W, H } = m;
    for (let k = 0; k < n; k++) {
      const px = near(f(x + s[k] * ux)), py = near(f(y + s[k] * uy)); if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const at = py * W + px; if (!I[at]) continue;
      ok++; let q = at * 6, v = 0; for (let c = 0; c < 3; c++, q++) { const d = G[q] * nx + G[q + 3] * ny; v += d * d; }
      v = Math.sqrt(v) / 3; sum += v < 1 ? v : 1;
    }
    const share = ok / n; return share > .34 ? sum / ok * (.85 + .15 * share) : blind ? .8 : 0;
  };
  const steps = (a, b, S) => { const n = Math.ceil((b - a) / .1), o = new Float64Array(n); for (let k = 0; k < n; k++) o[k] = (a + k * .1) * S; return o; };
  const spot = (m, x, y) => { const px = Math.min(Math.max(near(x), 0), m.W - 1), py = Math.min(Math.max(near(y), 0), m.H - 1), at = py * m.W + px; return x < 0 || y < 0 || x >= m.W || y >= m.H || !m.I[at] ? .5 : Math.min(Math.max(m.E[at], 0), 1); };
  const lines = (CW, CH, S) => ({ top: steps(.15, CW - .1, S), side: steps(.15, 1.6, S), low: steps(1.6, CH - .1, S), out: steps(.12, .35, S) });
  const map = (gAt, iAt, eAt, W, H) => { const b = mod().HEAPU8.buffer; return { G: new Float32Array(b, gAt, W * H * 6), I: new Uint8Array(b, iAt, W * H), E: new Float32Array(b, eAt, W * H), W, H }; };
  return {
    // From every place P that may be a spot: all corners a card could have at one angle, tried once each -> rows of 10: value, x, y, top, r1, r2, l1, over, high, e; the 300 best first. Returns how many
    seek(gAt, iAt, eAt, W, H, pAt, n, outAt, t, DX, DY, CW, CH, S, PITCH, first, low) {
      const m = map(gAt, iAt, eAt, W, H), P = new Float64Array(m.G.buffer, pAt, n * 2), o = new Float64Array(m.G.buffer, outAt, 3000), a = t * Math.PI / 180, rx = Math.cos(a), ry = Math.sin(a), dx = -ry, dy = rx, L = lines(CW, CH, S), few = L.top.filter((_, k) => k % first === 0), rows = [], seen = new Set();
      for (let k = 0; k < n * 125; k++) {
        const p = Math.floor(k / 125) * 2, i = Math.floor(k / 25) % 5, ox = (k % 5 - 2) * .075 * S, oy = (Math.floor(k / 5) % 5 - 2) * .075 * S;
        const x = near(P[p] - i * PITCH * S * dx + DX * S * rx - DY * S * dx + ox * rx + oy * dx), y = near(P[p + 1] - i * PITCH * S * dy + DX * S * ry - DY * S * dy + ox * ry + oy * dy);
        const key = (x + 9000) * 100000 + y + 9000; if (seen.has(key)) continue; seen.add(key);
        const qx = x - DX * S * rx + DY * S * dx, qy = y - DX * S * ry + DY * S * dy;
        const e0 = spot(m, qx, qy); if (!(e0 > .45)) continue; const e1 = spot(m, qx + PITCH * S * dx, qy + PITCH * S * dy); if (!(e1 > .45 && e0 + e1 > 1)) continue;
        if (!(edge(m, x, y, -rx, -ry, few, dx, dy, true) > low)) continue;
        const top = edge(m, x, y, -rx, -ry, L.top, dx, dy, true); if (!(top > .6)) continue;
        const r1 = edge(m, x, y, dx, dy, L.side, rx, ry, true); if (!(r1 > .7)) continue;
        const r2 = edge(m, x, y, dx, dy, L.low, rx, ry, false), over = edge(m, x, y, rx, ry, L.out, dx, dy, false), high = edge(m, x, y, -dx, -dy, L.out, rx, ry, false), l1 = edge(m, x - CW * S * rx, y - CW * S * ry, dx, dy, L.side, rx, ry, true);
        rows.push([top + r1 + .4 * r2 + .3 * l1 - .1 * over - .1 * high - .002 * Math.abs(t) + .4 * (e0 + e1), x, y, top, r1, r2, l1, over, high, e0 + e1]);
      }
      rows.sort((p, q) => q[0] - p[0]); const c = Math.min(rows.length, 300); for (let k = 0; k < c; k++) o.set(rows[k], k * 10); return c;
    },
    // The corner moved by up to 3 pixels and the angle by up to 2 degrees: the best outline -> value, x, y, angle
    settle(gAt, iAt, eAt, W, H, outAt, x0, y0, t0, DX, DY, CW, CH, S, PITCH) {
      const m = map(gAt, iAt, eAt, W, H), o = new Float64Array(m.G.buffer, outAt, 4), L = lines(CW, CH, S); let best = -1e9;
      for (let j = 0; j < 9; j++) {
        const t = t0 - 2 + j * .5, a = t * Math.PI / 180, rx = Math.cos(a), ry = Math.sin(a), dx = -ry, dy = rx;
        for (let gx = -3; gx < 4; gx++) for (let gy = -3; gy < 4; gy++) {
          const x = x0 + gx, y = y0 + gy, qx = x - DX * S * rx + DY * S * dx, qy = y - DX * S * ry + DY * S * dy;
          const v = edge(m, x, y, -rx, -ry, L.top, dx, dy, true) + edge(m, x, y, dx, dy, L.side, rx, ry, true) + .4 * edge(m, x, y, dx, dy, L.low, rx, ry, false) + .3 * edge(m, x - CW * S * rx, y - CW * S * ry, dx, dy, L.side, rx, ry, true)
            + .4 * (spot(m, qx, qy) + spot(m, qx + PITCH * S * dx, qy + PITCH * S * dy)) - .1 * edge(m, x, y, rx, ry, L.out, dx, dy, false) - .1 * edge(m, x, y, -dx, -dy, L.out, rx, ry, false);
          if (v > best + 1e-9) { best = v; o[0] = v; o[1] = x; o[2] = y; o[3] = t; }
        }
      }
    },
    // Drawings laid on the ink l (lh x lw) at their best places: the faintest and the middle stroke, and the most ink beside the strokes.
    // aside: per drawing h x w, 1 where no stroke is near; seg: per drawing up to 24 strokes of 6 points (x, y)
    figures(lAt, lh, lw, whichAt, placeAt, n, asideAt, h, w, segAt, segsAt, outAt) {
      const b = mod().HEAPU8.buffer, l = new Float32Array(b, lAt, lh * lw), which = new Int32Array(b, whichAt, n), place = new Int32Array(b, placeAt, n), out = new Float64Array(b, outAt, n * 3), segs = new Int32Array(b, segsAt), aside = new Float32Array(b, asideAt), seg = new Float64Array(b, segAt);
      const at = (x, y) => x < 0 || y < 0 || x >= lw || y >= lh ? 0 : l[y * lw + x], K = [], z = new Float32Array(h * w), v = new Float32Array(h * w); let sum = 0;
      for (let k = -4; k <= 4; k++) sum += K[k + 4] = Math.exp(-.5 * k * k); for (let k = 0; k < 9; k++) K[k] /= sum;
      const back = (i, n) => i < 0 ? -i : i >= n ? 2 * n - 2 - i : i;
      for (let j = 0; j < n; j++) {
        const d = which[j], row = Math.floor(place[j] / (lw - w + 1)), col = place[j] % (lw - w + 1), m = [];
        for (let k = 0; k < segs[d]; k++) {
          let q = (d * 24 + k) * 12, t = 0;
          for (let e = 0; e < 6; e++, q += 2) { const X = near(f(seg[q] + col) * 32), Y = near(f(seg[q + 1] + row) * 32), x = X >> 5, y = Y >> 5, a = (X & 31) / 32, c = (Y & 31) / 32; t += (at(x, y) * (1 - a) + at(x + 1, y) * a) * (1 - c) + (at(x, y + 1) * (1 - a) + at(x + 1, y + 1) * a) * c; }
          m.push(t / 6);
        }
        m.sort((p, q) => p - q); const mid = m.length % 2 ? m[m.length >> 1] : (m[m.length / 2 - 1] + m[m.length / 2]) / 2, by = Math.max(mid, 1e-3); let most = -1e9;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) z[y * w + x] = l[(y + row) * lw + x + col] / by * aside[(d * h + y) * w + x];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0; for (let k = -4; k <= 4; k++) t += K[k + 4] * z[y * w + back(x + k, w)]; v[y * w + x] = t; }
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let t = 0; for (let k = -4; k <= 4; k++) t += K[k + 4] * v[back(y + k, h) * w + x]; if (t > most) most = t; }
        out[3 * j] = m[0]; out[3 * j + 1] = mid; out[3 * j + 2] = most;
      }
    },
  };
};
if (typeof module !== 'undefined') module.exports = readerKernels;
