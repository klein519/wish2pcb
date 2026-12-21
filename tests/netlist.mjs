/**
 * wish2pcb / tests/netlist.mjs
 * ---------------------------------------------------------------------------
 * 离线测试：spec.nets 的「人话连线表」能否解析成「位号 + 引脚号 → 网络」。
 *
 * 为什么单独一个文件：smoke.mjs 只验解析层（自然语言 → spec），
 * 而 build 里的 PCB 直建回路依赖的是「端点写法」的解析——这部分以前没测，
 * 直到 2026-12-22 真机复跑才发现 VCC / GND 这类网络名端点被直接丢掉。
 *
 * 跑法：
 *   node tests/netlist.mjs
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseSpec } from '../src/spec.js';
import { resolveNetlist } from '../src/netlist.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

/** 与 2026-12-21 真机读回一致的引脚表（U1 NE555P / U2 TP4056 / 常见阻容 / Type-C / 排针） */
const PIN_TABLE = {
  U1: [
    { pinNumber: '1', pinName: 'GND' }, { pinNumber: '2', pinName: 'TRIG' },
    { pinNumber: '3', pinName: 'OUT' }, { pinNumber: '4', pinName: 'RESET' },
    { pinNumber: '5', pinName: 'CONT' }, { pinNumber: '6', pinName: 'THRES' },
    { pinNumber: '7', pinName: 'DISCH' }, { pinNumber: '8', pinName: 'VCC' },
  ],
  U2: [
    { pinNumber: '1', pinName: 'TEMP' }, { pinNumber: '2', pinName: 'PROG' },
    { pinNumber: '3', pinName: 'GND' }, { pinNumber: '4', pinName: 'VCC' },
    { pinNumber: '5', pinName: 'BAT' }, { pinNumber: '6', pinName: 'STDBY#' },
    { pinNumber: '7', pinName: 'CHRG#' }, { pinNumber: '8', pinName: 'CE' },
    { pinNumber: '9', pinName: 'EP' },
  ],
  D1: [{ pinNumber: '1', pinName: 'A' }, { pinNumber: '2', pinName: 'K' }],
  J1: [
    { pinNumber: 'A4B9', pinName: 'VBUS' }, { pinNumber: 'B4A9', pinName: 'VBUS' },
    { pinNumber: 'A1B12', pinName: 'GND' }, { pinNumber: 'B1A12', pinName: 'GND' },
    { pinNumber: 'A5', pinName: 'CC1' }, { pinNumber: 'B5', pinName: 'CC2' },
  ],
  J2: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  R1: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  R2: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  R3: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  R5: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  R6: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  C1: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  C2: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
};

test('case1 的网络表能全部落到引脚，不留 unresolved', async () => {
  const text = await readFile(path.join(ROOT, 'cases', 'case1-555-breath', 'request.txt'), 'utf8');
  const spec = parseSpec(text);
  const r = resolveNetlist(spec, PIN_TABLE);

  assert.deepEqual(r.unresolved, [], '不应有解析不了的端点');
  assert.ok(r.assignments.length >= 18, `焊盘赋网数 ${r.assignments.length} 偏少`);
  // 同名多脚（Type-C 的 A4B9/B4A9 都是 VBUS）必须都落上
  const vbus = r.assignments.filter((a) => a.net === 'VBUS').map((a) => `${a.ref}.${a.pin}`);
  for (const pin of ['J1.A4B9', 'J1.B4A9', 'U2.4']) assert.ok(vbus.includes(pin), `VBUS 缺 ${pin}`);
});

test('「网络名」端点和「位号.引脚」端点混写能正确合并', async () => {
  const text = await readFile(path.join(ROOT, 'cases', 'case1-555-breath', 'request.txt'), 'utf8');
  const spec = parseSpec(text);
  const r = resolveNetlist(spec, PIN_TABLE);

  const d1k = r.assignments.find((a) => a.ref === 'D1' && a.pin === '2');
  assert.equal(d1k?.net, 'GND', 'D1.K 应并入 GND');
  assert.ok(r.merges.some((m) => m.includes('LED_K = GND')));
  assert.ok(r.merges.some((m) => m.includes('GND_ALL = GND')));
});

test('同一引脚出现在两个网络时，两个网络被合并而不是互相覆盖', async () => {
  const text = await readFile(path.join(ROOT, 'cases', 'case1-555-breath', 'request.txt'), 'utf8');
  const spec = parseSpec(text);
  const r = resolveNetlist(spec, PIN_TABLE);

  const byKey = new Map(r.assignments.map((a) => [`${a.ref}.${a.pin}`, a.net]));
  // U1 的 6 脚同时被 TRIG 与 TIMING 引用 → 两个网络必须合并成同一个名字
  assert.equal(byKey.get('U1.6'), byKey.get('U1.2'), 'TRIG 与 TIMING 应合并');
  assert.equal(byKey.get('U1.6'), byKey.get('C1.1'), 'TIMING 仍应挂在 C1.1 上');
  // U2 的 BAT(5) 既在 VBAT 又在 VCC → 合并
  assert.equal(byKey.get('U2.5'), byKey.get('U1.8'), 'VBAT 与 VCC 应合并');
  assert.ok(r.merges.some((m) => m.includes('共用引脚 U1.6')));
});

test('引脚别名兜底：THR→THRES、POS→1、NEG→2', async () => {
  const spec = {
    components: [{ ref: 'U1' }, { ref: 'J2' }],
    nets: [
      { name: 'A', from: 'U1.THR', to: 'J2.POS' },
      { name: 'B', from: 'U1.OUT', to: 'J2.NEG' },
    ],
  };
  const table = {
    U1: [{ pinNumber: '6', pinName: 'THRES' }, { pinNumber: '3', pinName: 'OUT' }],
    J2: [{ pinNumber: '1', pinName: '1' }, { pinNumber: '2', pinName: '2' }],
  };
  const r = resolveNetlist(spec, table);
  assert.deepEqual(r.unresolved, []);
  const keys = r.assignments.map((a) => `${a.ref}.${a.pin}`).sort();
  assert.deepEqual(keys, ['J2.1', 'J2.2', 'U1.3', 'U1.6']);
});

test('真正找不到的引脚进 unresolved，不静默丢', () => {
  const spec = {
    components: [{ ref: 'U1' }],
    nets: [{ name: 'X', from: 'U1.NOPE', to: 'U9.A' }],
  };
  const r = resolveNetlist(spec, { U1: [{ pinNumber: '1', pinName: 'GND' }] });
  assert.ok(r.unresolved.some((u) => u.includes('U1.NOPE')));
  assert.ok(r.unresolved.some((u) => u.includes('U9')));
});
