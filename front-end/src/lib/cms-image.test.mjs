import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
const require = createRequire(import.meta.url);
const ts = require("typescript");
function load(mediaOrigin) {
  const exports = {};
  const code = ts.transpileModule(readFileSync(new URL("./cms-image.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInNewContext(code, { exports, URL, process: { env: { NEXT_PUBLIC_MEDIA_ORIGIN: mediaOrigin } }, require: () => ({ API_ORIGIN: "https://api.example.com" }) });
  return exports;
}
test("uploads use the API when media origin is absent", () => {
  const { resolveCmsImageUrl } = load();
  assert.equal(resolveCmsImageUrl("/uploads/products/photo.jpg"), "https://api.example.com/uploads/products/photo.jpg");
});
test("old absolute upload URLs use configured storage and retain query", () => {
  const { resolveCmsImageUrl } = load("https://files.example.com");
  for (const host of ["http://localhost:3000", "https://old.example.com"]) {
    assert.equal(resolveCmsImageUrl(host + "/uploads/content/logo.png?v=2#logo"), "https://files.example.com/uploads/content/logo.png?v=2#logo");
  }
});
test("relative uploads also use storage", () => {
  assert.equal(load("https://files.example.com").resolveCmsImageUrl("uploads/products/p.png"), "https://files.example.com/uploads/products/p.png");
});
test("local design assets and external CDN images stay unchanged", () => {
  const { resolveCmsImageUrl } = load();
  for (const src of ["/images/home/cocoa.jpg", "/logo.png", "https://cdn.example.com/photo.jpg"]) assert.equal(resolveCmsImageUrl(src), src);
});
test("empty, unsafe and authenticated URLs are rejected", () => {
  const { resolveCmsImageUrl } = load();
  for (const src of [null, undefined, " ", "javascript:alert(1)", "data:image/svg+xml,test", "https://user:secret@example.com/p.png"]) assert.equal(resolveCmsImageUrl(src), null);
});
test("optimization is bypassed only for configured uploads", () => {
  const { shouldDisableCmsImageOptimization } = load("https://files.example.com");
  assert.equal(shouldDisableCmsImageOptimization("https://files.example.com/uploads/products/p.jpg"), true);
  assert.equal(shouldDisableCmsImageOptimization("https://cdn.example.com/p.jpg"), false);
  assert.equal(shouldDisableCmsImageOptimization("/images/home/cocoa.jpg"), false);
});
test("invalid media configuration fails explicitly", () => {
  assert.throws(() => load("file:///tmp/images"));
  assert.throws(() => load("https://user:secret@example.com"));
});
