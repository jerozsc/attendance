// V2 解析器自检：node v2/test_parser.js
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const XLSX = require('./vendor/xlsx.full.min.js');
global.XLSX = XLSX;
const Parser = require('./js/parser.js');
const ref = name => path.join(__dirname, '..', 'reference', name);
function parse(name) {
  const buf = fs.readFileSync(ref(name));
  const wb = XLSX.read(buf, { type: 'buffer' });
  return Parser.parseWorkbook(wb, name);
}
// 1) Y11 月度定期
let r = parse('102205369(YT12004)月度后焦2026011.xlsx');
assert.strictEqual(r.ok, true, 'Y11 应解析成功: ' + r.errors.join(','));
let d = r.data;
assert.strictEqual(d.model, 'YT12004+IR0780底座');
assert.strictEqual(d.testDate, '2026-11-16');
assert.strictEqual(d.purpose, '月度定期');
assert.strictEqual(d.aperture, 'F2.0');
assert.strictEqual(d.maxOfMax, 5.74);
assert.strictEqual(d.maxOfMin, -8.23);
assert.strictEqual(d.maxOfAve, 4.5);
assert.strictEqual(d.reportVerdict, '合格');
assert.strictEqual(d.gradient, undefined);
// 2) Y15 定期（周次管控）
r = parse('Y15定期-周次管控-20261105.xlsx');
assert.strictEqual(r.ok, true, 'Y15 定期应解析成功: ' + r.errors.join(','));
d = r.data;
assert.strictEqual(d.model, 'YT12004+IR0780底座');
assert.strictEqual(d.baseModel, 'YT12004');
assert.strictEqual(d.testDate, '2026-11-05');
assert.strictEqual(d.aperture, 'F1.6');
assert.strictEqual(d.gradient, '周次管控');
assert.strictEqual(d.evalType, 'B类');
assert.strictEqual(d.purpose, '周次管控');
assert.strictEqual(d.maxOfMax, 3.31);
assert.strictEqual(d.maxOfMin, -2.22);
assert.strictEqual(d.maxOfAve, 2.4);
assert.strictEqual(d.reportVerdict, '合格');
// 3) Y15 实验单
r = parse('Y15实验单-20261120.xls');
assert.strictEqual(r.ok, true, 'Y15 实验单应解析成功: ' + r.errors.join(','));
d = r.data;
assert.strictEqual(d.model, 'YT10243+H78底座');
assert.strictEqual(d.baseModel, 'YT10243');
assert.strictEqual(d.testDate, '2026-11-20');
assert.strictEqual(d.aperture, 'F1.28');
assert.strictEqual(d.purpose, '宇视客返镜头后焦确认');
assert.strictEqual(d.maxOfMax, 12.59);
assert.strictEqual(d.maxOfMin, -0.49);
assert.strictEqual(d.maxOfAve, 9.29);
assert.strictEqual(d.reportVerdict, '不合格');
assert.deepStrictEqual(d.reportLimits, { limitMax: 10, limitMin: -10, limitAve: 7 });
console.log('V2 PARSER CHECKS PASSED');
