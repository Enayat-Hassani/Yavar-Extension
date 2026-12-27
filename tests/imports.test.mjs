// Which files a file uses, in each language, and which files matter
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractImports, resolveImports, isSidePath } from '../src/utils/github.js';
import { pickCoreFiles } from '../src/utils/journey.js';

const uses = (from, code, files, repo) => resolveImports(extractImports(code, from), from, new Set([from, ...files]), repo).sort();

test('Java: imports, and types of its own package', () => {
  const at = 'src/main/java/org/shop/';
  assert.deepEqual(uses(at + 'cart/Cart.java',
    'package org.shop.cart;\nimport java.util.List;\nimport org.shop.user.User;\nimport static org.shop.Money.of;\n// Ghost\nclass Cart { Item first; String s = "Ghost"; }',
    [at + 'user/User.java', at + 'Money.java', at + 'cart/Item.java', at + 'cart/Ghost.java', at + 'user/Item.java']),
  [at + 'Money.java', at + 'cart/Item.java', at + 'user/User.java']);
});

test('Go: packages of this repository only, without their tests', () => {
  const code = 'package main\nimport (\n  "fmt"\n  r "github.com/o/app/render"\n  "github.com/o/app/store"\n  "github.com/other/lib/fmt"\n)\n';
  assert.deepEqual(uses('main.go', code, ['render/render.go', 'render/json.go', 'store/a.go', 'store/a_test.go', 'fmt/fmt.go'], 'app'), ['render/render.go', 'store/a.go']);
});

test('Ruby, PHP, C#, Kotlin and Rust', () => {
  assert.deepEqual(uses('lib/app.rb', "require 'json'\nrequire 'app/router'\nrequire_relative 'app/view'\n", ['lib/app/router.rb', 'lib/app/view.rb']), ['lib/app/router.rb', 'lib/app/view.rb']);
  assert.deepEqual(uses('app/Http/Home.php', '<?php\nuse App\\Models\\User;\nuse App\\Jobs\\{Send, Clean};\n', ['app/Models/User.php', 'app/Jobs/Send.php', 'app/Jobs/Clean.php']),
    ['app/Jobs/Clean.php', 'app/Jobs/Send.php', 'app/Models/User.php']);
  assert.deepEqual(uses('Api/Home.cs', 'using Shop.Core;\nclass Home { Order o; }', ['Core/Order.cs', 'Core/Other.cs']), ['Core/Order.cs']);
  assert.deepEqual(uses('app/src/a/Main.kt', 'import a.b.Repo\nval m = Model()', ['app/src/a/b/Repo.kt', 'app/src/a/Model.kt']), ['app/src/a/Model.kt', 'app/src/a/b/Repo.kt']);
  assert.deepEqual(uses('src/net/mod.rs', 'mod conn;\nuse crate::{store::{Db, log}, util::hex};\nuse crate::store::log;\nuse super::config::Config;\nuse std::io;', ['src/net/conn.rs', 'src/store/mod.rs', 'src/store/log.rs', 'src/util/hex.rs', 'src/config.rs']),
    ['src/config.rs', 'src/net/conn.rs', 'src/store/log.rs', 'src/store/mod.rs', 'src/util/hex.rs']);
});

test('tests, examples and tool settings are not the project itself', () => {
  for (const p of ['tree_test.go', 'src/FooTests.java', 'test_x.py', 'test-d/a.ts', 'examples/a.js', 'hack/x.go', '.github/a.js']) assert.ok(isSidePath(p), p);
  for (const p of ['src/main/java/com/example/shop/Cart.java', 'src/latest.js', 'src/Contest.java', 'pkg/tools/run.go']) assert.ok(!isSidePath(p), p);
});

test('the big picture comes from the main code, not its tests or tiny files', () => {
  const at = 'src/main/java/org/shop/';
  const file = (path, size) => ({ path, type: 'blob', size });
  const picks = pickCoreFiles([file('README.md', 900), file(at + 'package-info.java', 80), file(at + 'ShopApplication.java', 900),
    file(at + 'cart/CartController.java', 6000), file(at + 'cart/package-info.java', 80), file(at + 'user/UserController.java', 5000),
    file('src/test/java/org/shop/CartTests.java', 9000), file('scripts/release.py', 9000)]);
  assert.deepEqual(picks.sort(), ['README.md', at + 'ShopApplication.java', at + 'cart/CartController.java', at + 'user/UserController.java'].sort());
});
