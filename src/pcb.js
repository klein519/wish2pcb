/**
 * wish2pcb / src/pcb.js
 * ---------------------------------------------------------------------------
 * PCB 侧直建回落。
 *
 * 为什么需要它：在离线工程里，官方 `pcb_Document.importChanges()` 返回
 * `true`，但 PCB 上 0 器件落盘（2026-12-21 起多次复现）。原理图 → PCB 的
 * 官方通道走不通，就自己把封装、位号、焊盘网络、板框建出来，让 `build`
 * 至少产出一块带器件的板子；DRC 再交给调用方复核。
 *
 * 只做「骨架」：器件 + 位号 + 焊盘赋网 + 板框。布线不在这里做——没有自动
 * 布线接口时，硬凑几根 L 线反而会误导绘出的板子“已经布完”。
 *
 * 坐标单位：PCB 1 mil。板框与器件落位用 0.1 inch 网格，够 5×5cm 的板子摆开。
 */

import { execute } from './bridge.js';

/**
 * 在当前工程的指定板卡里找到 PCB 文档并打开。
 * @param {string} boardName 如 'Board3'
 * @returns {Promise<{pcbUuid:string, pcbName:string}>}
 */
export async function openBoardPcb(boardName) {
  return execute(`
    const list = (await eda.dmt_Pcb.getAllPcbsInfo()) || [];
    const pcb = list.find((p) => (p.parentBoardName || p.boardName) === ${JSON.stringify(boardName)});
    if (!pcb) throw new Error('找不到板卡 ${boardName.replace(/'/g, "\\'")} 的 PCB 文档');
    await eda.dmt_EditorControl.openDocument(pcb.uuid);
    await new Promise((r) => setTimeout(r, 1200));
    const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    if (!doc || doc.documentType !== 3) throw new Error('打开的不是 PCB 文档');
    return { pcbUuid: pcb.uuid, pcbName: pcb.friendlyName || pcb.name || '' };
  `);
}

/**
 * 在 PCB 上逐个放置器件并写位号。
 *
 * @param {Array<{ref:string, lcsc:string}>} components spec.components
 * @returns {Promise<{placed:Array<{ref:string,x:number,y:number,pads:number}>, failed:Array<{ref:string,reason:string}>}>}
 */
export async function placePcbComponents(components) {
  const code = `
    const list = ${JSON.stringify(components)};
    const placed = [];
    const failed = [];
    const cols = 4;
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i];
      const x = 1000 + (i % cols) * 350;
      const y = 1100 + Math.floor(i / cols) * 300;
      try {
        const hits = await eda.lib_Device.searchByProperties({ supplierId: item.lcsc });
        const d = Array.isArray(hits) ? hits[0] : null;
        if (!d) { failed.push({ ref: item.ref, reason: '器件库检索不到 ' + item.lcsc }); continue; }
        const comp = await eda.pcb_PrimitiveComponent.create(
          { libraryUuid: d.owner && d.owner.uuid || d.libraryUuid, uuid: d.uuid },
          1, x, y, 0, false
        );
        if (!comp) { failed.push({ ref: item.ref, reason: 'pcb_PrimitiveComponent.create 返回空' }); continue; }
        const ac = comp.toAsync();
        ac.setState_Designator(item.ref);
        ac.done();
        const pads = (await comp.getAllPins()) || [];
        placed.push({
          ref: item.ref,
          x,
          y,
          pads: pads.length,
          primitiveId: comp.getState_PrimitiveId ? comp.getState_PrimitiveId() : null,
        });
      } catch (e) {
        failed.push({ ref: item.ref, reason: e.message });
      }
    }
    try { await eda.pcb_Document.save(); } catch (e) { /* 保存失败不致命，后面再存 */ }
    return { placed, failed };
  `;
  return execute(code, { timeoutMs: 120_000 });
}

/**
 * 按 netlist 解析结果给焊盘赋网络。
 *
 * 焊盘号与原理图引脚号在本次用到的器件上一致（U2 的 4 脚就是 pad 4、
 * J1 的 A4B9 就是 pad A4B9），所以直接按「位号 + 引脚号」命中；
 * 找不到的焊盘记进 unresolved，不静默丢。
 *
 * @param {Array<{ref:string, pin:string, net:string}>} assignments
 * @returns {Promise<{assigned:number, unresolved:Array<{ref:string,pin:string,net:string}>}>}
 */
export async function assignPadNets(assignments) {
  const code = `
    const want = ${JSON.stringify(assignments)};
    const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
    const byRef = new Map();
    for (const c of comps) byRef.set(c.getState_Designator(), c);
    let assigned = 0;
    const unresolved = [];
    for (const item of want) {
      const comp = byRef.get(item.ref);
      if (!comp) { unresolved.push({ ...item, reason: '没有这个位号' }); continue; }
      const pins = (await comp.getAllPins()) || [];
      const hit = pins.filter((p) => String(p.getState_PadNumber ? p.getState_PadNumber() : p.padNumber) === item.pin);
      if (!hit.length) { unresolved.push({ ...item, reason: '焊盘上找不到 ' + item.pin }); continue; }
      for (const p of hit) {
        try {
          const a = p.toAsync();
          a.setState_Net(item.net);
          a.done();
          assigned += 1;
        } catch (e) {
          unresolved.push({ ...item, reason: e.message });
        }
      }
    }
    await new Promise((r) => setTimeout(r, 400));
    const nets = (await eda.pcb_Net.getAllNetName()) || [];
    return { assigned, unresolved, nets };
  `;
  return execute(code, { timeoutMs: 120_000 });
}

/**
 * 画矩形板框（BOARD_OUTLINE = 11 层）。
 * @param {{w:number,h:number}} sizeMm
 * @returns {Promise<{segments:number}>}
 */
export async function drawBoardOutline(sizeMm) {
  const w = Math.max(20, Number(sizeMm?.w) || 50);
  const h = Math.max(20, Number(sizeMm?.h) || 50);
  const milW = Math.round(w * 39.37);
  const milH = Math.round(h * 39.37);
  const code = `
    const x0 = 800, y0 = 900;
    const x1 = x0 + ${milW}, y1 = y0 + ${milH};
    const segs = [
      [x0, y0, x1, y0],
      [x1, y0, x1, y1],
      [x1, y1, x0, y1],
      [x0, y1, x0, y0],
    ];
    let made = 0;
    for (const [sx, sy, ex, ey] of segs) {
      const l = await eda.pcb_PrimitiveLine.create('', 11, sx, sy, ex, ey, 10, false);
      if (l) made += 1;
    }
    try { await eda.pcb_Document.save(); } catch (e) {}
    return { segments: made, widthMil: ${milW}, heightMil: ${milH} };
  `;
  return execute(code, { timeoutMs: 60_000 });
}

/**
 * 读 PCB 现状：器件数、焊盘数、线数、网络表。
 */
export async function pcbCounts() {
  const code = `
    const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
    const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
    const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
    const nets = (await eda.pcb_Net.getAllNetName()) || [];
    return {
      components: comps.length,
      pads: pads.length,
      lines: lines.length,
      nets: Array.isArray(nets) ? nets : [],
      refs: comps.map((c) => c.getState_Designator ? c.getState_Designator() : null).filter(Boolean),
    };
  `;
  return execute(code);
}

export default { openBoardPcb, placePcbComponents, assignPadNets, drawBoardOutline, pcbCounts };
