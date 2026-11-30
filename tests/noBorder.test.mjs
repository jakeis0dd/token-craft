import assert from "node:assert/strict";
import test from "node:test";
import { setup } from "./helpers/editor.mjs";

function assertFullCrop(calls, shape, size) {
  assert.equal(calls.filter(c => c.type === "stroke").length, 0);
  const path = calls.find(c => c.type === (shape === "circle" ? "arc" : "rect"));
  assert.ok(path);
  if (shape === "circle") assert.deepEqual(path.args.slice(0, 3), [size / 2, size / 2, size / 2]);
  else assert.deepEqual(path.args, [0, 0, size, size]);
  const image = calls.find(c => c.type === "image");
  assert.ok(image.x <= 0 && image.y <= 0);
  assert.ok(image.x + image.width >= size && image.y + image.height >= size);
}

test("No Border replaces only the black preset and keeps the native custom picker", () => {
  const h = setup();
  const presets = h.nodes().filter(n => n.type === "button" && /^#/.test(n.props["aria-label"] ?? ""));
  assert.deepEqual(presets.map(n => n.props["aria-label"]), ["#e45c5c", "#48b878", "#4c95ef", "#f5c84b"]);
  assert.equal(h.button("No Border").props["aria-pressed"], false);
  assert.equal(h.picker().props.type, "color");
  assert.equal(h.picker().props.value, "#f5c84b");
});

for (const shape of ["circle", "square"]) {
  test(`${shape}: borderless preview/export fills the entire crop and restores stored thickness`, async () => {
    const h = setup(); await h.load();
    if (shape === "square") await h.click("□ Square");
    await h.changeRange("Border thickness", 36);
    await h.click("No Border");
    assert.equal(h.button("No Border").props["aria-pressed"], true);
    assert.equal(h.range("Border thickness").props.value, 36);
    assertFullCrop(h.preview.context.calls, shape, 320);
    await h.click("Save to Library");
    const output = h.exports.at(-1);
    assert.equal(output.width, 512); assert.equal(output.height, 512);
    assertFullCrop(output.calls, shape, 512);
    await h.click("#e45c5c");
    assert.equal(h.range("Border thickness").props.value, 36);
    assert.equal(h.button("No Border").props["aria-pressed"], false);
    const stroke = h.preview.context.calls.find(c => c.type === "stroke");
    assert.equal(stroke.color, "#e45c5c"); assert.equal(stroke.width, 36 * 320 / 512);
  });
}

test("changing No Border invalidates the saved token even when thickness is already zero", async () => {
  const h = setup(); await h.load();
  await h.changeRange("Border thickness", 0);
  await h.click("Save to Library");
  assert.equal(h.button("Add to Scene").props.disabled, false);
  await h.click("No Border");
  assert.equal(h.button("Add to Scene").props.disabled, true);
  await h.click("Save to Library");
  assert.equal(h.button("Add to Scene").props.disabled, false);
  await h.click("#f5c84b");
  assert.equal(h.button("Add to Scene").props.disabled, true);
});

test("custom colors, including black, exit No Border without losing the previous thickness", async () => {
  const h = setup(); await h.load();
  await h.changeRange("Border thickness", 29);
  await h.customColor("#247bad");
  await h.click("No Border");
  assert.equal(h.picker().props.value, "#247bad");
  await h.customColor("#15191f");
  assert.equal(h.button("No Border").props["aria-pressed"], false);
  assert.equal(h.range("Border thickness").props.value, 29);
  const stroke = h.preview.context.calls.find(c => c.type === "stroke");
  assert.equal(stroke.color, "#15191f"); assert.equal(stroke.width, 29 * 320 / 512);
});

test("adjusting remembered thickness while borderless leaves the preview full-size", async () => {
  const h = setup(); await h.load(); await h.click("No Border");
  await h.changeRange("Border thickness", 31);
  assertFullCrop(h.preview.context.calls, "circle", 320);
  await h.click("#48b878");
  assert.equal(h.preview.context.calls.find(c => c.type === "stroke").width, 31 * 320 / 512);
});

for (const shape of ["circle", "square"]) for (const size of [1, 2, 3, 4]) {
  test(`${shape} ${size}×${size}: saves a full borderless crop and retains scene grid configuration`, async () => {
    const h = setup(); await h.load();
    if (shape === "square") await h.click("□ Square");
    await h.click(`${size}×${size}`);
    await h.click("No Border");
    await h.click("Save to Library");
    assertFullCrop(h.exports.at(-1).calls, shape, 512);
    assert.equal(h.uploads[0].file.type, "image/png");
    assert.equal(h.uploads[0].grid.dpi, 512 / size);
    assert.equal(h.uploads[0].grid.offset.x, 256);
    await h.click("Add to Scene");
    assert.equal(h.items.length, 1);
    assert.equal(h.items[0].layer, "CHARACTER");
    assert.equal(h.items[0].grid.dpi, 512 / size);
    assert.equal(h.items[0].grid.offset.x, 256);
    assert.equal(h.items[0].grid.offset.y, 256);
    assert.equal(h.snaps[0].corners, size % 2 === 0);
    assert.equal(h.snaps[0].center, size % 2 !== 0);
  });
}
