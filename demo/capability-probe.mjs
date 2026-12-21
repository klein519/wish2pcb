/**
 * capability-probe.mjs
 * ---------------------------------------------------------------------------
 * 现场探测当前 EDA 客户端暴露了哪些 PCB 文档接口。
 *
 * 这是视频里「异常处理」那一段用的脚本：评委可以自己跑一遍，确认代码不是
 * 硬编码假设，而是先探测、再回落。
 *
 * 跑法（需要 bridge 在线、PCB 文档处于激活状态）：
 *   node demo/capability-probe.mjs
 */
import { execute } from '../src/bridge.js';

const caps = await execute(`
  const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  const has = (name) => typeof eda.pcb_Document[name] === 'function';
  return {
    documentType: doc && doc.documentType,
    autoLayout: has('autoLayout'),
    autoRouting: has('autoRouting'),
    startAutoLayout: has('startAutoLayout'),
    startAutoRouting: has('startAutoRouting'),
    importChanges: has('importChanges'),
    edaVersion: (typeof eda.sys_Environment !== 'undefined' && eda.sys_Environment && eda.sys_Environment.version) || 'unknown',
  };
`);

console.log('当前 PCB 文档能力：');
console.log(JSON.stringify(caps, null, 2));

if (!caps.autoLayout) {
  console.log('\n→ autoLayout 未暴露：src/eda.js 的 autoLayout() 会返回 { ok: true, fallback: true }');
  console.log('→ autoRouting 未暴露时同理；布局/布线改走规则化回落，report.json 里会留痕。');
} else {
  console.log('\n→ 客户端暴露了 autoLayout，build 会直接调用官方接口。');
}
