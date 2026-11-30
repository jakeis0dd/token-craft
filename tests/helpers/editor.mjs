import assert from "node:assert/strict";
import { Blob, File } from "node:buffer";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

// Exercise the actual component handlers and shared renderer without adding a
// DOM/test dependency. Canvas encoding and Owlbear host calls are mocked.
const source = readFileSync(new URL("../../src/main.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("main.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const functions = ["render", "App"].map(name => ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name).getText(ast));
// Supply the base URL that Vite normally substitutes in the browser bundle.
const componentSource = functions.join("\n").replaceAll("import.meta.env.BASE_URL", '"/token-craft/"');
const { outputText } = ts.transpileModule(componentSource + "\nglobalThis.App = App;", {
  compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020 },
});

// Keep the installed SDK's upload object construction in the regression path.
const sdkModule = { exports: {} };
vm.runInNewContext(ts.transpileModule(readFileSync(new URL("../../node_modules/@owlbear-rodeo/sdk/lib/builders/ImageUploadBuilder.js", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText, sdkModule);
const { ImageUploadBuilder } = sdkModule.exports;

function canvas() {
  const calls = [];
  const context = {
    calls,
    clearRect: () => { calls.length = 0; },
    save() {}, restore() {}, beginPath() {}, clip() {},
    arc: (...args) => calls.push({ type: "arc", args }),
    rect: (...args) => calls.push({ type: "rect", args }),
    drawImage: (_image, x, y, width, height) => calls.push({ type: "image", x, y, width, height }),
    stroke: () => calls.push({ type: "stroke", color: context.strokeStyle, width: context.lineWidth }),
    getImageData: () => ({ data: [0, 0, 0, 255] }),
  };
  return {
    context, width: 0, height: 0,
    getContext: () => context,
    addEventListener() {}, removeEventListener() {},
    toBlob: callback => callback(new Blob(["test export"], { type: "image/png" })),
  };
}
export function setup({ encode = () => new Blob(["test export"], { type: "image/png" }), ready = true } = {}) {
  const hooks = [];
  let cursor = 0, dirty = true, tree, effects = [];
  const preview = canvas(), exports = [], uploads = [], items = [], snaps = [], downloads = [], picks = [];
  const objects = new Map();
  const context = {
    SIZE: 512, PREVIEW: 320, Blob, File,
    Image: class { naturalWidth = 960; naturalHeight = 640; async decode() {} },
    URL: {
      createObjectURL: file => { const url = `blob:test/${objects.size}`; objects.set(url, file); return url; },
      revokeObjectURL: url => objects.delete(url),
    },
    setTimeout() {},
    startThemeSync: () => () => {}, startResponsiveActionHeight: () => () => {},
    useState: initial => {
      const index = cursor++;
      hooks[index] ??= { value: initial };
      return [hooks[index].value, value => {
        const next = typeof value === "function" ? value(hooks[index].value) : value;
        if (!Object.is(next, hooks[index].value)) { hooks[index].value = next; dirty = true; }
      }];
    },
    useRef: initial => {
      const index = cursor++;
      hooks[index] ??= { current: initial };
      return hooks[index];
    },
    useEffect: (callback, deps) => {
      const index = cursor++;
      const previous = hooks[index];
      if (!previous || deps.some((value, i) => !Object.is(value, previous.deps[i]))) {
        hooks[index] = { deps };
        effects.push(callback);
      }
    },
    React: { createElement: (type, props, ...children) => {
      if (type === "canvas") props.ref.current = preview;
      if (type === "input" && props.ref) props.ref.current = { click() {} };
      return { type, props: props ?? {}, children: children.flat(Infinity) };
    } },
    document: { createElement: tag => {
      if (tag === "a") return { click() { downloads.push({ file: objects.get(this.href), name: this.download }); } };
      assert.equal(tag, "canvas");
      const output = canvas();
      output.toBlob = (callback, mime, quality) => {
        exports.push({ canvas: output, mime, quality, width: output.width, height: output.height, calls: [...output.context.calls] });
        callback(encode(mime, quality));
      };
      return output;
    } },
    buildImageUpload: file => new ImageUploadBuilder(file),
    buildImage: (image, grid) => {
      const item = { image, grid };
      return {
        name(value) { item.name = value; return this; },
        layer(value) { item.layer = value; return this; },
        position(value) { item.position = value; return this; },
        build() { return item; },
      };
    },
    OBR: {
      isAvailable: ready, onReady: callback => callback(),
      assets: {
        uploadImages: async (values, type) => { assert.equal(type, "CHARACTER"); uploads.push(...values); },
        downloadImages: async (...args) => {
          picks.push(args);
          return [{ name: "Saved token", image: { width: 512, height: 512, mime: uploads.at(-1).file.type, url: "https://example.invalid/saved-token" } }];
        },
      },
      viewport: { getWidth: async () => 1200, getHeight: async () => 800, inverseTransformPoint: async p => p },
      scene: {
        isReady: async () => true,
        grid: { getType: async () => "SQUARE", snapPosition: async (point, sensitivity, corners, center) => {
          snaps.push({ sensitivity, corners, center }); return point;
        } },
        items: { addItems: async values => { items.push(...values); } },
      },
    },
  };
  vm.runInNewContext(outputText, context);
  function run() {
    let iterations = 0;
    while (dirty) {
      assert.ok(iterations++ < 10, "component should settle");
      dirty = false; cursor = 0; effects = [];
      tree = context.App();
      for (const callback of effects) callback();
    }
  }
  function nodes(node = tree) {
    return node && typeof node === "object" ? [node, ...node.children.flatMap(child => nodes(child))] : [];
  }
  function text(node) { return node.children.map(child => typeof child === "object" && child ? text(child) : child ?? "").join(""); }
  const find = predicate => { const node = nodes().find(predicate); assert.ok(node, "control must exist"); return node; };
  const button = label => find(n => n.type === "button" && (n.props["aria-label"] === label || text(n) === label));
  const range = label => find(n => n.type === "label" && text(n).startsWith(label)).children.find(n => n?.type === "input");
  run();
  return {
    preview, exports, uploads, items, snaps, downloads, picks, button, range, nodes,
    picker: () => find(n => n.props["aria-label"] === "Custom border color"),
    async click(label) { await button(label).props.onClick(); run(); },
    async changeRange(label, value) { range(label).props.onChange({ target: { value: String(value) } }); run(); },
    async customColor(value) { find(n => n.props["aria-label"] === "Custom border color").props.onChange({ target: { value } }); run(); },
    rename(value) { find(n => n.type === "input" && n.props.maxLength === 80).props.onChange({ target: { value } }); run(); },
    async load() {
      await find(n => n.type === "input" && n.props.type === "file").props.onChange({ target: { files: [new File(["image"], "art.png", { type: "image/png" })], value: "art.png" } });
      run();
    },
  };
}
