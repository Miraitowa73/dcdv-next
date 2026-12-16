const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { resolvePublicStaticPath } = require('../server');
const { highlight } = require('../app/verilog-highlight');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const student = read('DCDV.html');

test('main student and teacher entries load their own public assets and the same classroom service', () => {
  assert.match(read('index.html'), /location.replace\('\.\/DCDV.html' \+ window.location.search \+ window.location.hash\)/);
  assert.equal(resolvePublicStaticPath(root, '/'), path.join(root, 'DCDV.html'));
  assert.match(student, /location.assign\('\.\/management.html'\)/);
  assert.match(student, /href="\.\/local.html"/);
  assert.doesNotMatch(student.match(/<input\b[^>]*id="auth-remove-local"[^>]*>/)[0], /\bchecked\b/);
  assert.doesNotMatch(read('local.html'), /auth-cloud\.js|DCDV_ACCOUNT_API_BASE/);
  for (const html of [student, read('management.html')]) {
    assert.doesNotMatch(html, /cloud-test|测试版|localPracticePreview|data-try=|Practice-demo/);
    assert.match(html, /src="\.\/app\/account-config\.js/);
    assert.match(html, /src="\.\/auth-cloud\.js/);
    assert.match(html, /src="\.\/app\/verilog-highlight\.js/);
    for (const [, file] of html.matchAll(/(?:href|src)="\.\/([^"?]+)(?:\?[^"]*)?"/g)) {
      assert.equal(resolvePublicStaticPath(root, '/' + file), path.join(root, file));
      assert.ok(fs.statSync(path.join(root, file)).isFile());
    }
    for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(script[1]);
  }
  for (const file of ['/app/private.json', '/app/../server.js', '/app/vendor/README.md']) {
    assert.equal(resolvePublicStaticPath(root, file), null);
  }
  const ctx = { window: { DcdvLocalAuth: {}, sessionStorage: {}, fetch() {} } };
  vm.runInNewContext(read('app/account-config.js'), ctx);
  const origin = ctx.window.DCDV_ACCOUNT_API_BASE;
  assert.equal(origin, require('../cloud-account/resources.json').testApiOrigin);
  const auth = [...student.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m => m[1].includes('window.DcdvAuth ='))[1];
  assert.throws(() => vm.runInNewContext(auth, ctx));
  ctx.window.DcdvCloudAuth = { createClient: options => ({ baseUrl: options.baseUrl }) };
  vm.runInNewContext(auth, ctx);
  assert.equal(ctx.window.DcdvAuth.baseUrl, origin);
});

test('Verilog colors distinguish operators, types, directives, comments and literals without changing the source', () => {
  const code = [
    '\x60timescale 1ns/1ps',
    'module counter(input wire clk, output reg [3:0] q);',
    "  always @(posedge clk) q <= q + 4'b10xz; // 中文注释",
    '  initial $display("a // \\"b\\" "); /* TODO */',
    '  /* multiple\n     lines */',
    'endmodule\n'
  ].join('\n');
  const html = highlight(code);
  for (const kind of ['keyword','type','signal','operator','number','name','todo','string','system','comment']) {
    assert.ok(html.includes('class="hdl-' + kind + '"'), kind);
  }
  assert.ok(html.includes('class="hdl-number">4\'b10xz</span>'));
  assert.ok(html.includes('class="hdl-operator">&lt;=</span>'));
  assert.equal(html.replace(/<\/?span[^>]*>/g, '').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&'), code);
});

test('pasted source and teacher replay remain plain text, including unfinished input', () => {
  for (const code of ['// </pre><img src=x onerror=alert(1)>', '"<svg/onload=alert(1)>', '/* <script>\n&', 'A && B < C']) {
    const html = highlight(code);
    assert.doesNotMatch(html, /<(?!\/?span\b)/);
    assert.ok(html.includes('&lt;'));
  }
  assert.match(read('app/practice-history.js'), /<pre data-verilog>.*esc\(e\.code\)/);
  assert.match(read('app/practice.js'), /<pre data-verilog>.*esc\(code\)/);
});
