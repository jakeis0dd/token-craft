import assert from "node:assert/strict";
import { Blob, File } from "node:buffer";
import test from "node:test";
import { setup } from "./helpers/editor.mjs";

// Controlled browser encoder results; assertions inspect the File received by
// uploadImages after the real component handler and installed SDK builder run.
const png = new Blob(["original PNG bytes"], { type: "image/png" });
const webp = new Blob(["WebP bytes"], { type: "image/webp" });
const success = mime => mime === "image/webp" ? webp : png;

async function assertFile(file, expected, name) {
  assert.ok(file instanceof File);
  assert.equal(file.name, name);
  assert.equal(file.type, expected.type);
  assert.equal(file.size, expected.size);
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array(await expected.arrayBuffer()));
}

test("Save to Library uploads the smaller WebP from the same 512×512 canvas at quality 0.85", async () => {
  const h = setup({ encode: success }); await h.load();
  h.rename("  Portrait  ");
  await h.changeRange("Zoom", 1.7);
  await h.click("Save to Library");
  assert.equal(h.uploads.length, 1);
  await assertFile(h.uploads[0].file, webp, "Portrait.webp");
  assert.equal(h.uploads[0].name, "  Portrait  ");
  assert.deepEqual(h.exports.map(e => [e.mime, e.quality]), [["image/png", undefined], ["image/webp", 0.85]]);
  const [baseline, compressed] = h.exports;
  assert.equal(baseline.canvas, compressed.canvas);
  assert.equal(compressed.width, 512); assert.equal(compressed.height, 512);
  assert.deepEqual(compressed.calls, baseline.calls, "encoding must not redraw or change the crop/border");
  assert.ok(compressed.calls.some(call => call.type === "stroke"));
  assert.equal(h.button("Add to Scene").props.disabled, false);
});

for (const [label, result] of [
  ["unsupported encoder returning PNG", () => new Blob(["PNG"], { type: "image/png" })],
  ["encoder returning null", () => null],
  ["encoder throwing", () => { throw new Error("WebP encoding failed"); }],
  ["equal size", () => new Blob([new Uint8Array(png.size)], { type: "image/webp" })],
  ["larger size", () => new Blob([new Uint8Array(png.size + 1)], { type: "image/webp" })],
  ["empty WebP", () => new Blob([], { type: "image/webp" })],
  ["different MIME type", () => new Blob(["JPEG"], { type: "image/jpeg" })],
]) {
  test(`Save to Library falls back to the original PNG: ${label}`, async () => {
    const h = setup({ encode: mime => mime === "image/png" ? png : result() });
    await h.load(); h.rename("   ");
    await h.click("Save to Library");
    assert.equal(h.uploads.length, 1);
    await assertFile(h.uploads[0].file, png, "Token.png");
    assert.equal(h.exports.length, 2);
    assert.equal(h.button("Add to Scene").props.disabled, false);
  });
}

for (const ready of [true, false]) {
  test(`Download PNG preserves PNG bytes, filename and 512×512 size (${ready ? "room" : "standalone"})`, async () => {
    const h = setup({ encode: success, ready }); await h.load();
    if (ready) await h.click("Save to Library");
    const before = h.exports.length;
    await h.click("Download PNG");
    assert.equal(h.downloads.length, 1);
    await assertFile(h.downloads[0].file, png, "art.png");
    assert.equal(h.downloads[0].name, "art.png");
    assert.equal(h.exports.length, before + 1, "download must not request WebP");
    assert.equal(h.exports.at(-1).mime, "image/png");
    assert.equal(h.exports.at(-1).width, 512); assert.equal(h.exports.at(-1).height, 512);
  });
}

for (const size of [1, 2, 3, 4]) {
  test(`WebP ${size}×${size} preserves library origin, DPI, picker workflow and scene snapping`, async () => {
    const h = setup({ encode: success }); await h.load();
    await h.click(`${size}×${size}`);
    await h.click("Save to Library");
    await assertFile(h.uploads[0].file, webp, "art.webp");
    assert.equal(h.uploads[0].grid.dpi, 512 / size);
    assert.equal(h.uploads[0].grid.offset.x, 256); assert.equal(h.uploads[0].grid.offset.y, 256);
    await h.click("Add to Scene");
    assert.deepEqual(h.picks, [[false, "art", "CHARACTER"]]);
    assert.equal(h.items.length, 1);
    assert.equal(h.items[0].image.mime, "image/webp");
    assert.equal(h.items[0].image.url, "https://example.invalid/saved-token");
    assert.equal(h.items[0].layer, "CHARACTER");
    assert.equal(h.items[0].grid.dpi, 512 / size);
    assert.equal(h.items[0].grid.offset.x, 256); assert.equal(h.items[0].grid.offset.y, 256);
    assert.equal(h.snaps[0].corners, size % 2 === 0);
    assert.equal(h.snaps[0].center, size % 2 !== 0);
    await h.click("No Border");
    assert.equal(h.button("Add to Scene").props.disabled, true, "edits still require re-saving");
  });
}

test("a failed PNG baseline blocks upload and does not mark the token saved", async () => {
  const h = setup({ encode: () => null }); await h.load();
  await h.click("Save to Library");
  assert.equal(h.uploads.length, 0);
  assert.equal(h.exports.length, 1);
  assert.equal(h.button("Add to Scene").props.disabled, true);
  assert.equal(h.button("Save to Library").props.disabled, false);
});
