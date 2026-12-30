import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, sep } from 'node:path';
import { test } from 'node:test';

const edition = 'community';
const dist = new URL('../dist/', import.meta.url);
const html = readFileSync(new URL('index.html', dist), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
const manifest = JSON.parse(readFileSync(new URL('.vite/manifest.json', dist), 'utf8'));
const files = readdirSync(dist, { recursive: true });

function checkFile(relative) {
  assert.equal(typeof relative, 'string');
  assert.ok(relative && !relative.includes('..') && !/[:\\%?#]/.test(relative), relative);
  const file = new URL(relative, dist);
  assert.ok(file.href.startsWith(dist.href), relative);
  const stat = statSync(file);
  assert.ok(stat.isFile() && stat.size > 0, relative);
}

// 只核对 Vite 输出的外链标签，预加载不等于执行入口或应用样式。
const icons = [];
const modules = [];
const styles = [];
for (const [, tag, attrs] of html.matchAll(/<(link|script)\b([^>]*)>/gi)) {
  const attr = Object.fromEntries(
    [...attrs.matchAll(/\s([\w-]+)=["']([^"']*)["']/g)].map(([, key, value]) => [key, value]),
  );
  const ref = tag === 'script' ? attr.src : attr.href;
  if (!ref) continue;
  assert.match(ref, /^\.\/[^/]/, '首页资源必须使用相对路径: ' + ref);
  const file = ref.slice(2).split(/[?#]/)[0];
  checkFile(file);
  if (tag === 'script' && attr.type === 'module') modules.push(file);
  if (tag === 'link' && attr.rel === 'stylesheet') styles.push(file);
  if (tag === 'link' && attr.rel?.split(/\s+/).includes('icon')) icons.push(file);
}

test('社区版首页保留 Lite 名称与 Apache 许可声明', () => {
  assert.match(html, /<title>RegisterHub Lite\b[^<]*<\/title>/);
  assert.match(html, /<meta name="license" content="Apache License 2\.0"\s*\/?>/);
});

test('首页只引用本版本图标，输出与源文件一致', () => {
  const expected = ['favicon.ico', 'favicon-' + edition + '.png', 'logo-' + edition + '.svg'].sort();
  const shipped = files.filter(path => /^(favicon[.-]|logo-)/i.test(basename(path)));
  assert.deepEqual(shipped.sort(), expected);
  assert.deepEqual(icons.sort(), expected);
  for (const name of expected) {
    const source = readFileSync(new URL('../public/' + name, dist));
    assert.ok(source.equals(readFileSync(new URL(name, dist))), name);
  }
});

test('首页实际加载清单入口脚本与样式', () => {
  const entry = manifest['index.html'];
  assert.equal(entry?.isEntry, true);
  assert.deepEqual(modules, [entry.file]);
  assert.ok(entry.css?.length > 0);
  for (const css of entry.css) assert.ok(styles.includes(css), css);
});

test('分片引用完整，产物目录不混入旧分片', () => {
  const listed = new Set();
  for (const chunk of Object.values(manifest)) {
    for (const key of [...(chunk.imports ?? []), ...(chunk.dynamicImports ?? [])]) {
      assert.ok(Object.hasOwn(manifest, key), key);
    }
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) {
      checkFile(file);
      listed.add(file);
    }
  }
  for (const path of files) {
    const file = path.split(sep).join('/');
    if (/^assets\/.*\.(js|css)$/.test(file)) assert.ok(listed.has(file), file);
  }
});
