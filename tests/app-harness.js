'use strict';
// PC 앱(app/app.js)을 가짜 화면에 올려 시험한다 — 오늘 날짜를 정해 둘 수 있다. 지어낸 자료만 쓴다.
const vm = require('vm'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
module.exports = function load(today) {
  const els = {};
  const el = () => ({ innerHTML: '', value: '', hidden: false, textContent: '', dataset: {}, classList: { toggle() {} }, addEventListener() {}, querySelectorAll: () => [], focus() {} });
  const R = Date;
  class D extends R { constructor(...a) { a.length ? super(...a) : super(...today.split('-').map((v, i) => i === 1 ? v - 1 : +v), 12); } static now() { return new D().getTime(); } }
  const store = {};
  const ctx = { console, Date: D, setTimeout, clearTimeout, confirm: () => true, alert() {},
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    location: { hash: '#/', protocol: 'file:', hostname: '' }, navigator: {},
    document: { getElementById: id => els[id] || (els[id] = el()), addEventListener() {}, querySelectorAll: () => [], querySelector: () => el() } };
  ctx.window = ctx; ctx.addEventListener = () => {}; ctx.scrollTo = () => {};
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'app/logic.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(root, 'app/app.js'), 'utf8'), ctx);
  return { run: c => vm.runInContext(c, ctx), els, view: () => els.view.innerHTML.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') };
};
