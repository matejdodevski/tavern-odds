import test from 'node:test';
import assert from 'node:assert/strict';
import { decodePng, encodePng } from '../src/png.js';
import { MIN_SCORE, PORTRAIT, gridSignature, identify, renderSignature, similarity } from '../src/cardmatch.js';
import { pack, unpack } from '../src/arenadata.js';
import { captureBox, expectedInCapture, portraitBox } from '../src/arenaview.js';

/** A made-up card render: colour blobs placed differently for each seed. Real card art differs more than this. */
function fakeRender(seed, width = 128, height = 194) {
  const data = new Uint8Array(width * height * 4);
  const rand = n => Math.abs(Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453) % 1;
  const blobs = Array.from({ length: 16 }, (_, i) => ({ x: rand(i) * width, y: rand(i + 100) * height, r: 4 + rand(i + 200) * 12, c: [rand(i + 300) * 255, rand(i + 400) * 255, rand(i + 500) * 255] }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      let [r, g, b] = [40, 40, 40];
      for (const blob of blobs) {
        const w = Math.exp(-((x - blob.x) ** 2 + (y - blob.y) ** 2) / (2 * blob.r ** 2));
        r += w * blob.c[0];
        g += w * blob.c[1];
        b += w * blob.c[2];
      }
      data[o] = Math.min(255, r);
      data[o + 1] = Math.min(255, g);
      data[o + 2] = Math.min(255, b);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

/** Draws the render's portrait into a capture the way the screen shows it: shifted, rescaled and a little darker. */
function screenCapture(render, { scale, dx, dy, width, height, expected }) {
  const data = new Uint8Array(width * height * 4);
  const s = render.width / 256;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rx = Math.round(((x - expected.x - dx) / expected.width) * PORTRAIT.width * s / scale + PORTRAIT.x * s);
      const ry = Math.round(((y - expected.y - dy) / expected.height) * PORTRAIT.height * s / scale + PORTRAIT.y * s);
      const o = (y * width + x) * 4;
      if (rx >= 0 && ry >= 0 && rx < render.width && ry < render.height) {
        const i = (ry * render.width + rx) * 4;
        data[o] = render.data[i] * 0.85;
        data[o + 1] = render.data[i + 1] * 0.85;
        data[o + 2] = render.data[i + 2] * 0.85;
      }
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

test('PNG images survive a write and a read', () => {
  const image = fakeRender(3, 17, 9);
  const back = decodePng(encodePng(image));
  assert.equal(back.width, 17);
  assert.equal(back.height, 9);
  assert.deepEqual([...back.data], [...image.data]);
});

test('finds the right card in a capture that is off by a few pixels and a few percent', () => {
  const renders = Array.from({ length: 60 }, (_, i) => fakeRender(i + 1));
  const candidates = new Map(renders.map((r, i) => [`CARD_${i}`, renderSignature(r)]));
  const box = captureBox(1);
  const width = Math.round(box.width * 0.5);
  const height = Math.round(box.height * 0.5);
  const expected = expectedInCapture(width, height);
  for (const [index, scale, dx, dy] of [[7, 1, 0, 0], [21, 1.05, 4, -3], [44, 0.96, -5, 5]]) {
    const capture = screenCapture(renders[index], { scale, dx, dy, width, height, expected });
    const result = identify(capture, expected, candidates);
    assert.equal(result.id, `CARD_${index}`);
    assert.ok(result.score >= MIN_SCORE);
  }
});

test('names nothing when the capture holds no card it knows', () => {
  const candidates = new Map(Array.from({ length: 30 }, (_, i) => [`CARD_${i}`, renderSignature(fakeRender(i + 1))]));
  const box = captureBox(0);
  const width = Math.round(box.width * 0.5);
  const height = Math.round(box.height * 0.5);
  const stranger = screenCapture(fakeRender(999), { scale: 1, dx: 0, dy: 0, width, height, expected: expectedInCapture(width, height) });
  assert.equal(identify(stranger, expectedInCapture(width, height), candidates).id, null);
});

test('stored fingerprints keep their likeness', () => {
  const a = renderSignature(fakeRender(5));
  const back = unpack(pack(a));
  assert.equal(back.length, a.length);
  assert.ok(similarity(a, back) > 0.99);
  assert.ok(Math.abs(similarity(gridSignature(fakeRender(5), { x: 0, y: 0, width: 128, height: 194 }), a)) <= 1);
});

test('the capture boxes sit on the draft cards and inside a 16:9 window', () => {
  for (let slot = 0; slot < 3; slot++) {
    const box = captureBox(slot);
    const portrait = portraitBox(slot);
    assert.ok(box.x < portrait.x && box.x + box.width > portrait.x + portrait.width);
    assert.ok(box.y > 0 && box.y + box.height < 1080);
    assert.ok(Math.abs(box.x) < 960 && Math.abs(box.x + box.width) < 960);
  }
  assert.ok(portraitBox(1).x - portraitBox(0).x > 250);
});
