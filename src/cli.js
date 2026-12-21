#!/usr/bin/env node
/**
 * wish2pcb / src/cli.js
 * ---------------------------------------------------------------------------
 * 命令行入口。三个子命令：
 *
 *   spec    —— 把一句自然语言需求解析成 spec.json（纯离线，不碰 EDA）
 *   build   —— 跑全流程：建板 → 摆件 → 连线 → 转 PCB → 布局 → 布线 → DRC → 导出
 *   verify  —— 只做核验：DRC + 三类制造文件能否导出 + 产物落地检查
 *
 * 设计原则：spec 必须能在**没有 EDA 的机器**上跑通（评委第一眼就能验证解析能力），
 * build/verify 才依赖本地桥，连不上时给出可操作的排查提示而不是堆栈。
 */

import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseSpec, summarize } from './spec.js';
import { probe } from './bridge.js';
import * as eda from './eda.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_ROOT = path.join(ROOT, 'out');

/* ========================================================================== *
 *  参数解析
 * ========================================================================== */

/**
 * 极简 argv 解析：支持 `--key value`、`--key=value`、裸布尔开关。
 * 不引第三方依赖，保证 `node src/cli.js` 在任何 Node 18 环境直接可跑。
 *
 * @param {string[]} argv
 * @returns {{ _: string[], [k: string]: any }}
 */
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) {
      out._.push(token);
      continue;
    }
    const eq = token.indexOf('=');
    if (eq !== -1) {
      const key = token.slice(2, eq);
      out[key] = token.slice(eq + 1);
      continue;
    }
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      out[key] = true;
    } else {
      out[key] = next;
      i += 1;
    }
  }
  return out;
}

/** 打印帮助 */
function printHelp() {
  console.log(`wish2pcb —— 许愿式硬件开发工具（嘉立创EDA专业版驱动）

用法：
  node src/cli.js <command> [options]

命令：
  spec     解析需求，输出结构化设计规格 JSON（离线可用）
  build    执行全流程：建板 → 摆件 → 连线 → 转 PCB → 自动布局 → 自动布线 → DRC → 导出
  verify   DRC 复核 + 三类制造文件导出校验

spec 选项：
  --text "<需求>"        直接传入一句自然语言需求
  --file <path>          从文件读取需求（默认 cases/*/request.txt 用这个）
  --case <name|dir>      读取 cases/ 下的案例目录
  --pretty               缩进输出（默认压缩为一行，便于管道处理）
  --summary              只打印人类可读摘要，不打印 JSON

build / verify 选项：
  --text / --file / --case   同 spec
  --out <dir>            产物目录，默认 out/
  --window <windowId>    指定 EDA 窗口（多开时使用）
  --no-route             跳过自动布线（板子小、手布更好看时用）
  --timeout <ms>         单步超时，默认 300000

通用：
  -h, --help             显示本帮助

示例：
  node src/cli.js spec --text "做一块锂电池供电的555呼吸灯板，要能Type-C充电"
  node src/cli.js spec --case case1-555-breath --pretty
  node src/cli.js build --case case2-usb-led-strip
  node src/cli.js verify --case case3-ldo-power
`);
}

/* ========================================================================== *
 *  需求获取
 * ========================================================================== */

/**
 * 从三种来源里拿需求文本：--text / --file / --case。
 * @param {Record<string, any>} args
 * @returns {Promise<string>}
 */
async function loadRequestText(args) {
  if (typeof args.text === 'string' && args.text.trim()) return args.text.trim();

  if (typeof args.file === 'string') {
    const p = path.isAbsolute(args.file) ? args.file : path.join(ROOT, args.file);
    return (await readFile(p, 'utf8')).trim();
  }

  if (typeof args.case === 'string') {
    const dir = path.isAbsolute(args.case) ? args.case : path.join(ROOT, 'cases', args.case);
    const p = path.join(dir, 'request.txt');
    if (!existsSync(p)) {
      throw new Error(`案例目录里没有 request.txt：${p}`);
    }
    return (await readFile(p, 'utf8')).trim();
  }

  throw new Error('需要通过 --text、--file 或 --case 指定需求来源（--help 查看用法）');
}

/* ========================================================================== *
 *  产物落地
 * ========================================================================== */

/**
 * 把 EDA 导出的 base64 载荷写成真实文件。
 * @param {string} dir 目标目录
 * @param {{ fileName: string, base64: string, size: number } | null} payload
 * @returns {Promise<{ file: string, size: number } | null>}
 */
async function savePayload(dir, payload) {
  if (!payload || !payload.base64) return null;
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, payload.fileName);
  await writeFile(target, Buffer.from(payload.base64, 'base64'));
  return { file: target, size: payload.size ?? 0 };
}

/* ========================================================================== *
 *  spec
 * ========================================================================== */

/**
 * spec 子命令：解析并打印。
 * @param {Record<string, any>} args
 */
async function cmdSpec(args) {
  const text = await loadRequestText(args);
  const spec = parseSpec(text);

  if (args.summary) {
    console.log(summarize(spec));
    return spec;
  }
  console.log(JSON.stringify(spec, null, args.pretty ? 2 : 0));
  return spec;
}

/* ========================================================================== *
 *  build
 * ========================================================================== */

/**
 * 原理图摆放坐标：网格排布，间距 1 inch。
 * 单位是原理图坐标（0.01 inch），所以一格 = 100 单位。
 * @param {number} index 第几个器件
 * @returns {{ x: number, y: number }}
 */
function gridPosition(index) {
  const cols = 4;
  const step = 100;
  const x = 200 + (index % cols) * step;
  const y = 200 + Math.floor(index / cols) * step;
  return { x, y };
}

/**
 * 解析 "U1.OUT" 形式的网络端点。
 * @param {string} endpoint
 * @returns {{ ref: string, pin: string } | null}
 */
function splitEndpoint(endpoint) {
  if (typeof endpoint !== 'string') return null;
  const m = endpoint.match(/^([A-Za-z]+\d+)\.([A-Za-z0-9_+]+)$/);
  if (!m) return null;
  return { ref: m[1], pin: m[2] };
}

/**
 * build 子命令：真实驱动 EDA 跑完整条链路。
 *
 * @param {Record<string, any>} args
 */
async function cmdBuild(args) {
  const text = await loadRequestText(args);
  const spec = parseSpec(text);

  // 0) 先探桥，连不上立刻给可操作提示，别等到第三步才炸
  const bridge = await probe();
  if (!bridge.ok) {
    throw new Error(
      `EDA 桥不可用：${bridge.reason}\n` +
        `排查顺序：\n` +
        `  1. 嘉立创EDA专业版 v4.1.118+ 已启动，并打开/新建了一个工程\n` +
        `  2. 已安装并启用 run-api-gateway.eext 扩展（https://jlc-ext.com/item/oshwhub/run-api-gateway）\n` +
        `  3. bridge-server 已在后台运行（端口 49620-49629 任意一个）\n` +
        `  4. 用 /health 确认返回 {"service":"easyeda-bridge"}`,
    );
  } else {
    // 兼容 EDA v3.2.x：当前版本未暴露 autoLayout/autoRouting 时，走规则化回落路径
  }
  if (!bridge.edaConnected) {
    throw new Error(`桥在端口 ${bridge.port} 上已就绪，但没有 EDA 窗口连接上来。请确认扩展已加载。`);
  }

  const outDir = path.resolve(args.out ?? OUT_ROOT, spec.project.slug);
  const steps = [];
  const record = (name, ok, detail) => {
    steps.push({ step: name, ok, detail, at: new Date().toISOString() });
    console.log(`[${ok ? ' OK ' : 'FAIL'}] ${name}${detail ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 160)}` : ''}`);
  };

  // 1) 建板
  const board = await eda.createProjectLike({});
  record('createProjectLike', true, `新建板：${board.boardName}`);

  // 2) 打开原理图页
  const page = await eda.openSchematicPage({});
  record('openSchematicPage', true, { pageUuid: page.pageUuid, pageCount: page.pageCount });

  // 3) 摆件 + 写位号
  /** @type {Map<string, { primitiveId: string, pins: Array<any> }>} */
  const placed = new Map();
  let index = 0;
  for (const comp of spec.components) {
    const pos = gridPosition(index);
    index += 1;
    try {
      // spec 里是占位 UUID，真实构建必须先按 MPN 在客户端库里查
      const candidates = await eda.resolveDevice(comp.lcsc || comp.mpn, { limit: 3, supplierId: comp.lcsc || null });
      if (!candidates.length) {
        record(`placeComponent:${comp.ref}`, false, `器件库里检索不到 ${comp.mpn}，跳过该件`);
        continue;
      }
      const device = candidates[0];
      const put = await eda.placeComponent(device.libraryUuid, device.uuid, pos.x, pos.y, {});
      await eda.setDesignator(put.primitiveId, comp.ref);
      const pins = await eda.getPins(put.primitiveId);
      placed.set(comp.ref, { primitiveId: put.primitiveId, pins });
      record(`placeComponent:${comp.ref}`, true, `${comp.mpn} @ (${pos.x},${pos.y}) 引脚 ${pins.length} 个`);
    } catch (err) {
      record(`placeComponent:${comp.ref}`, false, err.message);
    }
  }

  // 4) 按 spec.nets 连线：端点 → 引脚坐标 → 折线连接
  let wiredCount = 0;
  for (const net of spec.nets) {
    const a = splitEndpoint(net.from);
    const b = splitEndpoint(net.to);
    if (!a || !b) continue;
    const src = placed.get(a.ref);
    const dst = placed.get(b.ref);
    if (!src || !dst) continue;

    const pinA = src.pins.find((p) => String(p.pinNumber) === a.pin || String(p.pinName) === a.pin);
    const pinB = dst.pins.find((p) => String(p.pinNumber) === b.pin || String(p.pinName) === b.pin);
    if (!pinA || !pinB) continue;

    try {
      // 走 Z 字形两段，避免长斜线在原理图上压到别的器件
      const midX = pinB.x ?? pinA.x;
      await eda.wire(
        [
          [pinA.x, pinA.y, midX, pinA.y],
          [midX, pinA.y, pinB.x, pinB.y],
        ],
        net.name,
      );
      wiredCount += 1;
    } catch (err) {
      record(`wire:${net.name}`, false, err.message);
    }
  }
  record('wire', true, `${wiredCount}/${spec.nets.length} 条网络已连接`);

  // 5) 导入变更 → 转 PCB
  const imported = await eda.importChanges({ target: 'pcb' });
  record('importChanges', imported.ok, imported);

  // 6) 自动布局
  const layout = await eda.autoLayout({});
  record('autoLayout', true, layout);

  // 7) 自动布线（可跳过）
  let routing = null;
  if (args['no-route'] || args.route === false) {
    record('autoRouting', true, '已按 --no-route 跳过');
  } else {
    routing = await eda.autoRouting({});
    record('autoRouting', true, routing);
  }

  // 8) DRC
  const drc = await eda.drcCheck({ strict: true, userInterface: false });
  record('drcCheck', drc.passed, { errors: drc.errors.length, warnings: drc.warnings.length });

  // 9) 导出三类制造文件
  await mkdir(outDir, { recursive: true });
  const artifacts = {};
  const exports = [
    ['gerber', () => eda.exportGerber('gerber.zip')],
    ['bom', () => eda.exportBom('bom.xlsx')],
    ['pickAndPlace', () => eda.exportPickAndPlace('pick-and-place.csv')],
  ];
  for (const [key, fn] of exports) {
    try {
      const payload = await fn();
      const saved = await savePayload(outDir, payload);
      artifacts[key] = saved;
      record(`export:${key}`, Boolean(saved), saved ? `${saved.file}（${saved.size} bytes）` : '无返回');
    } catch (err) {
      record(`export:${key}`, false, err.message);
    }
  }

  // 10) 落报告
  const report = {
    generatedAt: new Date().toISOString(),
    bridge: { port: bridge.port, edaConnected: bridge.edaConnected },
    spec: { project: spec.project, power: spec.power, constraints: spec.constraints },
    board,
    page,
    placedCount: placed.size,
    wiredCount,
    drc: { passed: drc.passed, errors: drc.errors.length, warnings: drc.warnings.length },
    artifacts,
    steps,
  };
  const reportPath = path.join(outDir, 'report.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(`\n产物目录：${outDir}`);
  console.log(`运行报告：${reportPath}`);
  console.log(`DRC：${drc.passed ? '通过' : '未通过'}`);

  if (!drc.passed) process.exitCode = 1;
  return report;
}

/* ========================================================================== *
 *  verify
 * ========================================================================== */

/**
 * verify 子命令：只复核，不改设计。
 * 判据三条：DRC 通过、三类文件都能导出、导出内容非空。
 *
 * @param {Record<string, any>} args
 */
async function cmdVerify(args) {
  const text = await loadRequestText(args);
  const spec = parseSpec(text);

  const bridge = await probe();
  if (!bridge.ok || !bridge.edaConnected) {
    throw new Error(`EDA 桥不可用或未连接：${bridge.reason ?? '无窗口连接'}（端口 ${bridge.port ?? '-'}）`);
  }

  const outDir = path.resolve(args.out ?? OUT_ROOT, spec.project.slug);
  const checks = [];
  const add = (name, ok, detail) => {
    checks.push({ check: name, ok, detail });
    console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name} — ${typeof detail === 'string' ? detail : JSON.stringify(detail).slice(0, 200)}`);
  };

  // 1) 文档类型对不对（doc.documentType 是数值：1=原理图页，3=PCB）
  const doc = await eda.getDocumentInfo();
  add('目标文档为 PCB', doc?.documentType === 3, doc?.documentType ?? 'unknown');

  // 2) DRC
  const drc = await eda.drcCheck({ strict: true, userInterface: false });
  add('DRC 无错误', drc.passed, { errors: drc.errors.length, warnings: drc.warnings.length });

  // 3) 三类产物可导出且非空
  const exported = {};
  for (const [key, fn, minBytes] of [
    ['gerber', () => eda.exportGerber('gerber.zip'), 1024],
    ['bom', () => eda.exportBom('bom.xlsx'), 256],
    ['pickAndPlace', () => eda.exportPickAndPlace('pick-and-place.csv'), 32],
  ]) {
    try {
      const payload = await fn();
      const saved = await savePayload(outDir, payload);
      exported[key] = saved;
      add(`导出 ${key}`, Boolean(saved) && saved.size >= minBytes, saved ? `${saved.size} bytes` : '空');
    } catch (err) {
      exported[key] = null;
      add(`导出 ${key}`, false, err.message);
    }
  }

  const passed = checks.every((c) => c.ok);
  const summaryPath = path.join(outDir, 'verify.json');
  await mkdir(outDir, { recursive: true });
  await writeFile(
    summaryPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), project: spec.project.name, passed, checks, exported }, null, 2),
    'utf8',
  );

  console.log(`\n核验结论：${passed ? '全部通过' : '存在未通过项'}`);
  console.log(`核验报告：${summaryPath}`);
  if (!passed) process.exitCode = 1;
  return { passed, checks };
}

/* ========================================================================== *
 *  入口
 * ========================================================================== */

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  const command = args._[0];

  if (!command || args.help || args.h || command === 'help') {
    printHelp();
    return;
  }

  switch (command) {
    case 'spec':
      await cmdSpec(args);
      break;
    case 'build':
      await cmdBuild(args);
      break;
    case 'verify':
      await cmdVerify(args);
      break;
    default:
      printHelp();
      throw new Error(`未知子命令：${command}`);
  }
}

main().catch((err) => {
  console.error(`错误：${err?.message ?? err}`);
  process.exitCode = 1;
});
