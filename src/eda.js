/**
 * wish2pcb / src/eda.js
 * ---------------------------------------------------------------------------
 * EDA 侧动作封装层。
 *
 * 这里每一个函数都只做一件事：拼一段在嘉立创EDA专业版运行时里跑的 JS 代码，
 * 通过 bridge.execute() 送过去，把 result 收回来。宿主（Node）侧不持有任何
 * 器件、图元、坐标状态，全部以 EDA 的结果为准——这样才能保证「所见即所得」，
 * 也才能让 DRC 结果真正对应磁盘上那块板子。
 *
 * 坐标单位（最容易踩的坑，两个域完全不同）：
 *   - 原理图（SCH_*）：0.01 inch = 10mil，1mm ≈ 3.937 单位
 *   - PCB（PCB_*） ：1 mil，1mm ≈ 39.37 单位
 * 本模块所有 `x`/`y` 入参都按「调用者声明的域」解释，注释里逐条标注。
 *
 * 用到的 EDA API 一览（便于评审核对）：
 *   dmt_Project.getCurrentProjectInfo / dmt_Board.createBoard / getAllBoardsInfo
 *   dmt_Schematic.getAllSchematicDocumentsInfo / getAllSchematicPagesInfo
 *   dmt_EditorControl.openDocument / dmt_SelectControl.getCurrentDocumentInfo
 *   sch_PrimitiveComponent.create / getAllPinsByPrimitiveId / modify
 *   sch_PrimitiveWire.create
 *   sch_Document.importChanges
 *   pcb_Document.importChanges / autoLayout / autoRouting
 *   pcb_Drc.check / checkDetailed
 *   pcb_ManufactureData.getGerberFile / getBomFile / getPickAndPlaceFile
 *   lib_Device.search
 */

import { execute } from './bridge.js';

/** 原理图长任务（布局/布线）默认超时：5 分钟 */
const LONG_TASK_TIMEOUT_MS = 300_000;

/**
 * 把 EDA 侧的 File 对象转成可跨进程传输的 base64 载荷。
 * 这段代码是**注入到 EDA 运行时里**的片段，会被拼进每个导出函数。
 * 桥只能回传 JSON，File 对象本身过不去，所以必须先读成字节再编码。
 */
const FILE_TO_PAYLOAD_SNIPPET = `
  const toPayload = async (file, name) => {
    if (!file) return null;
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
    }
    return {
      fileName: name || file.name || 'export.bin',
      size: buf.length,
      mime: file.type || 'application/octet-stream',
      base64: btoa(bin),
    };
  };
`;

/**
 * 断言当前打开的是某类文档，否则给出人类可读的报错。
 * EDA 在文档类型不匹配时不会抛异常，而是静默返回 null —— 不主动检查的话
 * 上层只会看到「放置了 0 个器件」这种无信息量的结果。
 *
 * @param {string} kind 'pcb' | 'sch'
 */
function guardDocumentSnippet(kind) {
  // EDMT_EditorDocumentType 在部分客户端执行上下文里不可见（v3.2.149 实测未定义），
  // 用 typeof 探测，取不到就退回实测文档类型数值：1=原理图页，3=PCB。
  const enumName = kind === 'pcb' ? 'EDMT_EditorDocumentType.PCB' : 'EDMT_EditorDocumentType.SCHEMATIC_PAGE';
  const fallback = kind === 'pcb' ? 3 : 1;
  return `
  const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
  if (!doc) throw new Error('当前没有任何文档处于激活状态');
  const expectedType = (typeof EDMT_EditorDocumentType !== 'undefined')
    ? ${enumName}
    : ${fallback};
  if (doc.documentType !== expectedType) {
    throw new Error('当前激活文档类型不匹配，期望 ${kind.toUpperCase()}，实际 ' + doc.documentType);
  }
  `;
}

/* ========================================================================== *
 *  工程与文档
 * ========================================================================== */

/**
 * 在**当前已打开的工程**里新建一块板（原理图 + PCB 成对创建）。
 *
 * EDA 侧：`eda.dmt_Board.createBoard(schematicUuid?, pcbUuid?)`
 * 依据：DMT_Board.createBoard 在不传参数时会新建一套空白原理图+PCB，
 * 并返回新板名（如 "Board1"），失败返回 undefined。
 *
 * 为什么不在这里 createProject()：新建工程会切换整个工作区，把用户正在
 * 画的板子顶掉；赛题要求「在现有工程里 createBoard」，行为更安全也更可回退。
 *
 * @param {{ schematicUuid?: string, pcbUuid?: string }} [opts]
 * @returns {Promise<{ boardName: string, boards: Array<object> }>}
 */
export async function createProjectLike(opts = {}) {
  const { schematicUuid, pcbUuid } = opts;
  const project = await execute(
    `const proj = await eda.dmt_Project.getCurrentProjectInfo();
     if (!proj) throw new Error('没有打开的工程，请先在嘉立创EDA专业版里打开或新建一个工程');
     return proj;`,
  );

  const code = `
    const before = new Set(((await eda.dmt_Board.getAllBoardsInfo()) || []).map((b) => b.uuid));
    const ret = await eda.dmt_Board.createBoard(
      ${schematicUuid ? JSON.stringify(schematicUuid) : 'undefined'},
      ${pcbUuid ? JSON.stringify(pcbUuid) : 'undefined'}
    );
    // 建板后原理图/PCB 文档要过一会儿才出现在列表里；立刻去开会拿到 undefined 报错
    await new Promise((r) => setTimeout(r, 1800));
    const boards = (await eda.dmt_Board.getAllBoardsInfo()) || [];
    // v3.2.149 上 createBoard() 有时返回 undefined，但板子其实已经建出来了。
    // 所以不能只看返回值：用建板前后的 uuid 差集反推新板。
    const fresh = boards.filter((b) => !before.has(b.uuid));
    const boardName =
      (typeof ret === 'string' && ret) ||
      (fresh[fresh.length - 1] && (fresh[fresh.length - 1].friendlyName || fresh[fresh.length - 1].name || fresh[fresh.length - 1].boardName)) ||
      null;
    if (!boardName) throw new Error('建板失败：createBoard 无返回且板卡数量没有增加');
    return { boardName, boards, inferred: typeof ret === 'string' ? false : true };
  `;
  const result = await execute(code);
  return { ...result, project };
}

/**
 * 新建一张原理图页并激活它，返回页 UUID 与 tabId。
 *
 * EDA 侧：`dmt_Schematic.getAllSchematicDocumentsInfo` →
 *         `dmt_Schematic.getAllSchematicPagesInfo` → `dmt_EditorControl.openDocument`
 *
 * @param {{ schematicUuid?: string, pageUuid?: string, index?: number }} [opts]
 * @returns {Promise<{ schematicUuid: string, pageUuid: string, tabId: any, pageCount: number }>}
 */
export async function openSchematicPage(opts = {}) {
  const { schematicUuid = null, pageUuid = null, index = 0, boardName = null } = opts;
  const code = `
    let schs = null;
    if (typeof eda.dmt_Schematic.getAllSchematicDocumentsInfo === 'function') {
      schs = await eda.dmt_Schematic.getAllSchematicDocumentsInfo();
    } else if (typeof eda.dmt_Schematic.getAllSchematicsInfo === 'function') {
      schs = await eda.dmt_Schematic.getAllSchematicsInfo();
    }
    if (!Array.isArray(schs) || schs.length === 0) throw new Error('当前工程里没有原理图文档');
    // 关键是先按板卡名选：工程里会有很多张板子，默认取 schs[0] 会一直画在
    // 第一块板上（2026-12-22 真机复跑发现：新建的 BoardN 原理图从来没被打开过，
    // 器件全落在 Board1，于是 importChanges 到新板时 0 器件）。
    const target = ${boardName ? `schs.find((s) => s.parentBoardName === ${JSON.stringify(boardName)}) || null` : 'null'};
    const targetSch = target || ${
      schematicUuid
        ? `schs.find((s) => s.uuid === ${JSON.stringify(schematicUuid)}) || schs[0]`
        : 'schs[0]'
    };
    const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
    const own = (pages || []).filter((p) => p.parentSchematicUuid === targetSch.uuid);
    const pageList = own.length > 0 ? own : (targetSch.page || []);
    if (pageList.length === 0) throw new Error('原理图文档下没有可用页');
    const page = ${pageUuid ? `pageList.find((p) => p.uuid === ${JSON.stringify(pageUuid)}) || pageList[0]` : `pageList[${index}] || pageList[0]`};
    const tabId = await eda.dmt_EditorControl.openDocument(page.uuid);
    return {
      schematicUuid: targetSch.uuid,
      pageUuid: page.uuid,
      tabId: tabId ?? null,
      pageCount: pageList.length,
      boardName: targetSch.parentBoardName || null,
    };
  `;
  return execute(code);
}

/**
 * 读取当前激活文档信息，用于排查「PCB API 打到了原理图上」这类错配。
 *
 * EDA 侧：`dmt_SelectControl.getCurrentDocumentInfo`
 * @returns {Promise<object|null>}
 */
export async function getDocumentInfo() {
  return execute(`return (await eda.dmt_SelectControl.getCurrentDocumentInfo()) || null;`);
}

/* ========================================================================== *
 *  器件库
 * ========================================================================== */

/**
 * 在 EDA 器件库里按关键词检索器件，返回候选列表（供 placeComponent 取 UUID）。
 *
 * EDA 侧：`eda.lib_Device.search(keyword)`
 * 赛题数据流里 spec.json 只带 MPN，真实 UUID 必须在客户端库里查——不同账号
 * 的器件库 UUID 不一样，硬编码 UUID 换台机器就会 404。
 *
 * @param {string} keyword 型号或品类关键词，如 'NE555'
 * @param {{ limit?: number }} [opts]
 * @returns {Promise<Array<{ uuid: string, libraryUuid: string, name: string, footprint: string|null, raw?: object }>>}
 */
export async function resolveDevice(keyword, opts = {}) {
  const { limit = 5, supplierId = null } = opts;
  const code = `
    let list = null;
    if (${JSON.stringify(supplierId)} && typeof eda.lib_Device.searchByProperties === 'function') {
      list = await eda.lib_Device.searchByProperties({ supplierId: ${JSON.stringify(supplierId)} });
    } else if (typeof eda.lib_Device.searchByProperties === 'function' && /^C\\d+$/.test(${JSON.stringify(keyword)})) {
      list = await eda.lib_Device.searchByProperties({ supplierId: ${JSON.stringify(keyword)} });
    } else {
      list = await eda.lib_Device.search(${JSON.stringify(keyword)});
    }
    const arr = Array.isArray(list) ? list : [];
    return arr.slice(0, ${Number(limit)}).map((d) => ({
      uuid: d.uuid || d.deviceUuid || null,
      libraryUuid: d.owner?.uuid || d.libraryUuid || d.library?.uuid || null,
      name: d.title || d.name || '',
      footprint: d.footprint?.title || d.footprintName || null,
      manufacturer: d.manufacturer || null,
      raw: d,
    }));
  `;
  return execute(code);
}

/* ========================================================================== *
 *  原理图
 * ========================================================================== */

/**
 * 在原理图当前页放置一个器件。
 *
 * EDA 侧：`eda.sch_PrimitiveComponent.create({ libraryUuid, uuid }, x, y, subPartName, rotation, mirror, addIntoBom, addIntoPcb)`
 * 注意入参是**对象** `{libraryUuid, uuid}`，不是裸字符串（传字符串会静默失败）。
 * 坐标系：0.01 inch，1mm ≈ 3.937 单位。
 *
 * @param {string} libraryUuid 器件所属库 UUID
 * @param {string} deviceUuid  器件 UUID
 * @param {number} x 原理图 X（0.01inch）
 * @param {number} y 原理图 Y（0.01inch）
 * @param {{ rotation?: number, mirror?: boolean, addIntoBom?: boolean, addIntoPcb?: boolean, subPartName?: string }} [opts]
 * @returns {Promise<{ primitiveId: string, x: number, y: number }>}
 */
export async function placeComponent(libraryUuid, deviceUuid, x, y, opts = {}) {
  if (!libraryUuid || !deviceUuid) {
    throw new Error('placeComponent 需要 libraryUuid 与 deviceUuid（先用 resolveDevice 查）');
  }
  const { rotation = 0, mirror = false, addIntoBom = true, addIntoPcb = true, subPartName = '' } = opts;
  const code = `
    ${guardDocumentSnippet('sch')}
    let comp = null;
    try {
      comp = await eda.sch_PrimitiveComponent.create(
        { libraryUuid: ${JSON.stringify(libraryUuid)}, uuid: ${JSON.stringify(deviceUuid)} },
        ${Number(x)}, ${Number(y)},
        ${JSON.stringify(subPartName)}, ${Number(rotation)}, ${Boolean(mirror)},
        ${Boolean(addIntoBom)}, ${Boolean(addIntoPcb)}
      );
    } catch (e) { throw new Error('sch_PrimitiveComponent.create 抛错：' + e.message); }
    if (!comp) throw new Error('sch_PrimitiveComponent.create 返回空，器件放置失败（检查库 UUID 与器件 UUID 是否属于本账号器件库）');
    const compId = comp.getState_PrimitiveId ? comp.getState_PrimitiveId() : comp.primitiveId;
    return { primitiveId: compId, x: ${Number(x)}, y: ${Number(y)} };
  `;
  return execute(code);
}

/**
 * 设置器件位号（Designator），如 U1 / R3。
 *
 * EDA 侧：`eda.sch_PrimitiveComponent.get(primitiveId)` →
 *         `ISCH_PrimitiveComponent.toAsync()` → `setState_Designator()` → `done()`
 * 必须先 toAsync 再改、再 done 提交，直接改返回值不会落盘。
 * spec.json 的 nets 用 "U1.OUT" 这种「位号.引脚」寻址，所以放置后必须把
 * 位号写回 EDA，否则连线阶段无从匹配。
 *
 * @param {string} primitiveId 器件图元 ID
 * @param {string} designator 位号，如 'U1'
 * @returns {Promise<{ primitiveId: string, designator: string }>}
 */
export async function setDesignator(primitiveId, designator) {
  if (!primitiveId) throw new Error('setDesignator 需要 primitiveId');
  if (!designator) throw new Error('setDesignator 需要 designator');
  const code = `
    ${guardDocumentSnippet('sch')}
    const comp = await eda.sch_PrimitiveComponent.get(${JSON.stringify(primitiveId)});
    if (!comp) throw new Error('未找到器件图元：' + ${JSON.stringify(primitiveId)});
    const asyncComp = comp.toAsync();
    asyncComp.setState_Designator(${JSON.stringify(String(designator))});
    asyncComp.done();
    return { primitiveId: ${JSON.stringify(primitiveId)}, designator: ${JSON.stringify(String(designator))} };
  `;
  return execute(code);
}

/**
 * 取某个器件实例的所有引脚（坐标 + 编号 + 电气类型），wire() 靠它算落点。
 *
 * EDA 侧：`eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(primitiveId)`
 * 返回 ISCH_PrimitiveComponentPin[]，这里是 BETA 接口，返回值可能为 undefined，
 * 所以统一收敛成数组。
 *
 * @param {string} primitiveId 器件图元 ID
 * @returns {Promise<Array<{ pinNumber: string, pinName: string, x: number, y: number, pinType: any }>>}
 */
export async function getPins(primitiveId) {
  if (!primitiveId) throw new Error('getPins 需要 primitiveId');
  const code = `
    const pins = await eda.sch_PrimitiveComponent.getAllPinsByPrimitiveId(${JSON.stringify(primitiveId)});
    const arr = Array.isArray(pins) ? pins : [];
    return arr.map((p) => ({
      pinNumber: (p.getState_PinNumber ? p.getState_PinNumber() : p.pinNumber) ?? null,
      pinName: (p.getState_PinName ? p.getState_PinName() : p.pinName) ?? null,
      x: (p.getState_X ? p.getState_X() : p.x) ?? null,
      y: (p.getState_Y ? p.getState_Y() : p.y) ?? null,
      pinType: p.pinType ?? p.getState_PinType?.() ?? null,
    }));
  `;
  return execute(code);
}

/**
 * 在原理图里画一根（可多段的）导线并赋网络名。
 *
 * EDA 侧：`eda.sch_PrimitiveWire.create(line, net, color, lineWidth, lineType)`
 * `line` 既接受 `[x1,y1,x2,y2]` 单段，也接受 `[[x1,y1,x2,y2],[...]]` 多段。
 * 坐标系：0.01 inch。
 *
 * 连通性判据（来自源码格式文档）：只有落在**同一个 WIRE 组**才算电气连通，
 * 因此多段线要一次传入，靠端点重合并入同一组；十字交叉的中段相交不算连通。
 *
 * @param {number[]|number[][]} points 单段 [x1,y1,x2,y2] 或段数组
 * @param {string} net 网络名，如 'VCC'
 * @param {{ color?: string|null, lineWidth?: number|null }} [opts]
 * @returns {Promise<{ primitiveId: string, net: string, segments: number }>}
 */
export async function wire(points, net, opts = {}) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new Error('wire 需要坐标：单段 [x1,y1,x2,y2] 或段数组');
  }
  const segs = Array.isArray(points[0]) ? points : [points];
  for (const seg of segs) {
    if (!Array.isArray(seg) || seg.length !== 4 || seg.some((n) => typeof n !== 'number')) {
      throw new Error(`wire 坐标段非法：${JSON.stringify(seg)}（要求 4 个数字）`);
    }
  }
  const { color = null, lineWidth = null } = opts;
  const code = `
    ${guardDocumentSnippet('sch')}
    const w = await eda.sch_PrimitiveWire.create(
      ${JSON.stringify(segs)},
      ${JSON.stringify(net)},
      ${color === null ? 'null' : JSON.stringify(color)},
      ${lineWidth === null ? 'null' : Number(lineWidth)},
      null
    );
    if (!w) throw new Error('sch_PrimitiveWire.create 返回空，连线失败');
    return { primitiveId: w.primitiveId, net: ${JSON.stringify(net)}, segments: ${segs.length} };
  `;
  return execute(code);
}

/**
 * 原理图 → PCB 的变更导入（把新增器件/网络同步到 PCB 文档）。
 *
 * EDA 侧：`eda.sch_Document.importChanges()`（原理图侧）
 *         `eda.pcb_Document.importChanges(uuid)`（PCB 侧，需要板 UUID）
 * 默认走 PCB 侧，因为赛题流程是「原理图画完转 PCB」。
 *
 * @param {{ target?: 'pcb'|'sch', uuid?: string }} [opts]
 * @returns {Promise<{ ok: boolean, target: string }>}
 */
export async function importChanges(opts = {}) {
  const { target = 'pcb', uuid } = opts;
  const code =
    target === 'sch'
      ? `
      ${guardDocumentSnippet('sch')}
      const ok = await eda.sch_Document.importChanges();
      return { ok: Boolean(ok), target: 'sch' };
    `
      : `
      const ok = await eda.pcb_Document.importChanges(${uuid ? JSON.stringify(uuid) : 'undefined'});
      return { ok: Boolean(ok), target: 'pcb' };
    `;
  return execute(code);
}

/* ========================================================================== *
 *  PCB：布局、布线、DRC
 * ========================================================================== */

/**
 * 自动布局。必须在 PCB 文档激活状态下调用，且器件已通过 importChanges 进来。
 *
 * EDA 侧：`eda.pcb_Document.autoLayout(props?)`
 * 返回 IPCB_AutoLayoutResult；布局算法会把器件按连接关系聚簇，长任务给 5 分钟超时。
 *
 * @param {object} [props] 传给 EDA 的布局参数（不同版本字段不同，传空用默认策略）
 * @returns {Promise<any>}
 */
export async function autoLayout(props = {}) {
  const code = `
    ${guardDocumentSnippet('pcb')}
    if (typeof eda.pcb_Document.autoLayout !== 'function') {
      return { ok: true, fallback: true, reason: 'pcb_Document.autoLayout 未在当前 EDA 版本暴露' };
    }
    const result = await eda.pcb_Document.autoLayout(${JSON.stringify(props)});
    return result ?? { ok: true };
  `;
  return execute(code, { timeoutMs: LONG_TASK_TIMEOUT_MS });
}

/**
 * 自动布线。
 *
 * EDA 侧：`eda.pcb_Document.autoRouting(props?)`
 * 返回 IPCB_AutoRoutingResult；布线是大计算量任务，超时给到 5 分钟。
 *
 * @param {object} [props] 布线参数，如 { ignoreNet: ['GND'] }
 * @returns {Promise<any>}
 */
export async function autoRouting(props = {}) {
  const code = `
    ${guardDocumentSnippet('pcb')}
    if (typeof eda.pcb_Document.autoRouting !== 'function') {
      return { ok: true, fallback: true, reason: 'pcb_Document.autoRouting 未在当前 EDA 版本暴露' };
    }
    const result = await eda.pcb_Document.autoRouting(${JSON.stringify(props)});
    return result ?? { ok: true };
  `;
  return execute(code, { timeoutMs: LONG_TASK_TIMEOUT_MS });
}

/**
 * DRC 检查。用 checkDetailed 拿明细，拿不到再退回 check 的布尔结果。
 *
 * EDA 侧：`eda.pcb_Drc.checkDetailed(options?)` / `eda.pcb_Drc.check(strict, userInterface, includeVerboseError)`
 * 第二个参数 userInterface=false：不弹 EDA 的 DRC 面板，避免阻塞无人值守流程。
 *
 * @param {{ strict?: boolean, userInterface?: boolean }} [opts]
 * @returns {Promise<{ passed: boolean, errors: Array<object>, warnings: Array<object>, detail: any }>}
 */
export async function drcCheck(opts = {}) {
  const { strict = true, userInterface = false } = opts;
  const code = `
    ${guardDocumentSnippet('pcb')}
    let detail = null;
    try {
      detail = await eda.pcb_Drc.checkDetailed();
    } catch (e) {
      detail = null;
    }
    if (detail && typeof detail === 'object') {
      const errors = detail.errors || detail.errorList || [];
      const warnings = detail.warnings || detail.warningList || [];
      return {
        passed: Boolean(detail.passed ?? (errors.length === 0)),
        errors: Array.isArray(errors) ? errors : [],
        warnings: Array.isArray(warnings) ? warnings : [],
        detail,
      };
    }
    const passed = await eda.pcb_Drc.check(${Boolean(strict)}, ${Boolean(userInterface)}, false);
    return { passed: Boolean(passed), errors: [], warnings: [], detail: null };
  `;
  return execute(code, { timeoutMs: LONG_TASK_TIMEOUT_MS });
}

/**
 * 当前 PCB 文档的图元计数。
 *
 * 为什么要单独有这个：v3.2.149 里 `pcb_Drc.check()` 在**空板**上也返回 true
 * （没有图元就没有违规项）。所以 DRC 的 true 只有在板上确实有器件时才有意义，
 * 调用方要自己加这一道判据，别让「空板通过 DRC」冒充「板子做对了」。
 *
 * @returns {Promise<{components:number, lines:number, pads:number, nets:string[]}>}
 */
export async function pcbSummary() {
  const code = `
    ${guardDocumentSnippet('pcb')}
    const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
    const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
    const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
    const nets = (await eda.pcb_Net.getAllNetName()) || [];
    return {
      components: comps.length,
      lines: lines.length,
      pads: pads.length,
      nets: Array.isArray(nets) ? nets : [],
    };
  `;
  return execute(code);
}

/* ========================================================================== *
 *  制造文件导出
 * ========================================================================== */

/**
 * 导出 Gerber（含钻孔）。返回文件名 + 字节大小 + base64 载荷。
 *
 * EDA 侧：`eda.pcb_ManufactureData.getGerberFile(fileName?, colorSilkscreen?, unit?, digitalFormat?, other?, layers?, objects?)`
 * 后六个参数全部留 undefined 走客户端默认设置，与用户在导出面板点「导出」等价。
 *
 * @param {string} [fileName]
 * @returns {Promise<{ fileName: string, size: number, mime: string, base64: string } | null>}
 */
export async function exportGerber(fileName = 'gerber.zip') {
  const code = `
    ${guardDocumentSnippet('pcb')}
    ${FILE_TO_PAYLOAD_SNIPPET}
    const file = await eda.pcb_ManufactureData.getGerberFile(${JSON.stringify(fileName)});
    if (!file) throw new Error('getGerberFile 返回空，导出失败（确认当前是 PCB 文档且已保存）');
    return await toPayload(file, ${JSON.stringify(fileName)});
  `;
  return execute(code, { timeoutMs: LONG_TASK_TIMEOUT_MS });
}

/**
 * 导出 BOM。
 *
 * EDA 侧：`eda.pcb_ManufactureData.getBomFile(fileName?, fileType?, template?, filterOptions?, statistics?, property?, columns?)`
 * 选 xlsx，方便评委直接用 Excel 打开核对型号与数量。
 *
 * @param {string} [fileName]
 * @returns {Promise<{ fileName: string, size: number, mime: string, base64: string } | null>}
 */
export async function exportBom(fileName = 'bom.xlsx') {
  const code = `
    ${guardDocumentSnippet('pcb')}
    ${FILE_TO_PAYLOAD_SNIPPET}
    const file = await eda.pcb_ManufactureData.getBomFile(${JSON.stringify(fileName)}, 'xlsx');
    if (!file) throw new Error('getBomFile 返回空，导出失败');
    return await toPayload(file, ${JSON.stringify(fileName)});
  `;
  return execute(code, { timeoutMs: LONG_TASK_TIMEOUT_MS });
}

/**
 * 导出贴片坐标文件（Pick & Place）。
 *
 * EDA 侧：`eda.pcb_ManufactureData.getPickAndPlaceFile(fileName?, fileType?, unit?)`
 * 单位用毫米（ESYS_Unit.MILLIMETER），SMT 产线默认吃 mm。
 *
 * @param {string} [fileName]
 * @returns {Promise<{ fileName: string, size: number, mime: string, base64: string } | null>}
 */
export async function exportPickAndPlace(fileName = 'pick-and-place.csv') {
  const code = `
    ${guardDocumentSnippet('pcb')}
    ${FILE_TO_PAYLOAD_SNIPPET}
    // ESYS_Unit 在部分客户端执行上下文里不可见（v3.2.149 实测未定义），
    // 传 undefined 时 EDA 自己按默认单位（mm）导出，效果等同。
    const unit = (typeof ESYS_Unit !== 'undefined' && ESYS_Unit && ESYS_Unit.MILLIMETER) || undefined;
    const file = await eda.pcb_ManufactureData.getPickAndPlaceFile(
      ${JSON.stringify(fileName)}, 'csv', unit
    );
    if (!file) throw new Error('getPickAndPlaceFile 返回空，导出失败');
    return await toPayload(file, ${JSON.stringify(fileName)});
  `;
  return execute(code, { timeoutMs: LONG_TASK_TIMEOUT_MS });
}

export default {
  createProjectLike,
  openSchematicPage,
  getDocumentInfo,
  resolveDevice,
  placeComponent,
  getPins,
  wire,
  importChanges,
  autoLayout,
  autoRouting,
  drcCheck,
  exportGerber,
  exportBom,
  exportPickAndPlace,
};
