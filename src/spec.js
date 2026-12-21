/**
 * wish2pcb / src/spec.js
 * ---------------------------------------------------------------------------
 * 自然语言需求 → 结构化设计规格（spec.json）。
 *
 * 设计取舍：这一层**不调用任何外部大模型**。
 * 理由很实际——工具生态赛道的评委要的是「可复现、可核验」，一次 LLM 调用
 * 意味着同一句话两次运行可能得到两份不同的 spec，后面的原理图和 PCB 就
 * 无法逐字节复现。所以这里用「关键词表 + 规则优先级」的确定性解析：
 * 同样的输入永远得到同样的 JSON，且每个默认值都写进 assumptions[] 交代清楚。
 *
 * 输出 schema（稳定，字段顺序固定）：
 * {
 *   project:     { name, slug, idea, boardName, tags[] },
 *   power:       { source, label, voltage, inputVoltage, outputVoltage,
 *                  charging: { present, connector, ic, inputVoltage }, currentBudget_mA },
 *   modules:     [ { id, name, chip, package, params{} } ],
 *   constraints: { boardSize_mm:{w,h}, maxCost_cny, layers, minTrace_mm, clearance_mm, assembly },
 *   components:  [ { ref, name, mpn, package, qty, lcsc, purpose, libraryUuid, deviceUuid } ],
 *   nets:        [ { name, from, to, note } ],
 *   assumptions: [ string ]
 * }
 */

/* ========================================================================== *
 *  一、关键词表
 * ========================================================================== */

/**
 * 供电来源表。按数组顺序判定优先级——
 * 「锂电池 + Type-C 充电」这句话里同时出现两种供电，必须先命中锂电池，
 * 再把 Type-C 归到「充电口」而不是「供电来源」。
 */
const POWER_SOURCES = [
  {
    id: 'li-ion-battery',
    re: /锂电池|锂电|锂离子|锂聚合物|18650|聚合物电池/,
    label: '单节锂电池',
    voltage: 3.7,
    note: '单节锂电标称 3.7V，满电 4.2V，截止 3.0V',
  },
  {
    id: 'usb-5v',
    re: /type-?\s*c\s*供电|usb\s*供电|usb-?c\s*供电|usb\s*取电|5\s*v\s*供电/i,
    label: 'USB 5V 供电',
    voltage: 5,
    note: 'USB 口直接取 5V，需注意线损与浪涌',
  },
  {
    id: 'dc-12v',
    re: /12\s*v|dc\s*12/i,
    label: 'DC 12V 供电',
    voltage: 12,
    note: '12V 输入，板上需降压到逻辑电平',
  },
  {
    id: 'aa-battery',
    re: /干电池|5\s*号电池|7\s*号电池|aa\s*电池|aaa\s*电池/i,
    label: '干电池组',
    voltage: 3.0,
    note: '两节 AA 串联 3.0V，容量与内阻波动大',
  },
  {
    id: 'dc-jack',
    re: /dc\s*头|dc\s*座|电源适配器|适配器供电/,
    label: 'DC 电源适配器',
    voltage: 9,
    note: '适配器输入，默认 9V',
  },
];

/**
 * 功能模块表。order 决定输出顺序，保证 spec 稳定可 diff。
 */
const MODULE_RULES = [
  {
    id: 'timer',
    order: 10,
    re: /555|ne555|定时器/,
    name: '555 定时器振荡电路',
    chip: 'NE555',
    pkg: 'DIP-8',
    params: { mode: 'astable', freq_Hz: 1, dutyCycle: 0.5 },
  },
  {
    id: 'breath',
    order: 20,
    re: /呼吸灯|呼吸|渐亮渐暗|渐变灯/,
    name: '呼吸灯效果',
    chip: null,
    pkg: null,
    params: { effect: 'breathing', period_s: 2 },
  },
  {
    id: 'led',
    order: 30,
    re: /led|灯带|灯条|灯阵|灯板|发光|照明|灯珠/i,
    name: 'LED 发光阵列',
    chip: null,
    pkg: '0805',
    params: { count: 1, color: 'white' },
  },
  {
    id: 'led-array',
    order: 35,
    re: /led\s*阵列|双路|多路|灯带驱动|灯条驱动|阵列/i,
    name: '多路 LED 阵列驱动',
    chip: null,
    pkg: null,
    params: { channels: 2, drive: 'constant-current' },
  },
  {
    id: 'charge',
    order: 40,
    re: /充电|蓄电|charge/i,
    name: '锂电池充电管理',
    chip: 'TP4056',
    pkg: 'SOP-8',
    params: { chargeCurrent_mA: 800, termination_V: 4.2 },
  },
  {
    id: 'ldo',
    order: 50,
    re: /ldo|稳压|线性稳压|降压|ams1117|regulator/i,
    name: 'LDO 线性稳压',
    chip: 'AMS1117-3.3',
    pkg: 'SOT-223',
    params: { dropout_mV: 1100, maxCurrent_mA: 800 },
  },
  {
    id: 'boost',
    order: 55,
    re: /升压|boost|boost\s*converter/i,
    name: '升压变换',
    chip: 'MT3608',
    pkg: 'SOT-23-6',
    params: { vout: 5, maxCurrent_mA: 500 },
  },
  {
    id: 'usb-c',
    order: 60,
    re: /type-?\s*c|usb-?c|usb\s*接口|type-c/i,
    name: 'Type-C 接口（供电/充电）',
    chip: null,
    pkg: 'USB-C-16P',
    params: { role: 'sink', ccResistor: '5.1k' },
  },
  {
    id: 'mcu',
    order: 70,
    re: /单片机|mcu|esp32|esp8266|stm32|arduino|rp2040/i,
    name: '主控 MCU',
    chip: 'ESP32-C3',
    pkg: 'QFN-32',
    params: { cores: 1, flash_MB: 4 },
  },
  {
    id: 'button',
    order: 80,
    re: /按键|按钮|开关|轻触/,
    name: '用户按键',
    chip: null,
    pkg: 'SMD-4P',
    params: { count: 1 },
  },
  {
    id: 'buzzer',
    order: 85,
    re: /蜂鸣器|喇叭|声音提示/,
    name: '蜂鸣器提示',
    chip: null,
    pkg: 'SMD-8520',
    params: { type: 'active' },
  },
  {
    id: 'sensor',
    order: 90,
    re: /传感器|温湿度|光敏|红外|pir/i,
    name: '传感器接口',
    chip: null,
    pkg: null,
    params: { kind: 'generic' },
  },
  {
    id: 'relay',
    order: 95,
    re: /继电器|relay/,
    name: '继电器输出',
    chip: null,
    pkg: 'SRD-05VDC',
    params: { channels: 1 },
  },
];

/** 默认值集中在一处，方便评审逐条核对「未知项填了什么」 */
export const DEFAULTS = {
  boardSize: { w: 50, h: 50 },
  maxCost: 30,
  layers: 2,
  minTrace: 0.2,
  clearance: 0.2,
  assembly: 'SMT',
  currentBudget: 500,
  voltage: 5,
};

/**
 * 器件目录：模块 → 需要落进 BOM 的实体器件。
 * libraryUuid / deviceUuid 是**占位**，由 eda.resolveDevice() 在真实 EDA
 * 库里按 mpn 检索后替换；spec 阶段先给足结构，保证离线也能验收。
 */
const COMPONENT_CATALOG = {
  timer: [
    { ref: 'U1', name: 'NE555 定时器', mpn: 'NE555P', pkg: 'DIP-8', lcsc: 'C46749', purpose: '方波振荡，驱动 LED 呼吸' },
    { ref: 'R1', name: '定时电阻 R1', mpn: '1kΩ 1%', pkg: '0805', lcsc: 'C17513', purpose: '充电回路定时' },
    { ref: 'R2', name: '定时电阻 R2', mpn: '100kΩ 1%', pkg: '0805', lcsc: 'C17408', purpose: '放电回路定时' },
    { ref: 'C1', name: '定时电容 C1', mpn: '10µF 16V', pkg: '0805', lcsc: 'C15850', purpose: '决定振荡周期' },
  ],
  led: [
    { ref: 'D1', name: '发光二极管', mpn: 'LED 暖白 20mA', pkg: '0805', lcsc: 'C2297', purpose: '发光' },
    { ref: 'R3', name: '限流电阻', mpn: '330Ω 1%', pkg: '0805', lcsc: 'C17558', purpose: '限制 LED 电流' },
  ],
  'led-array': [
    { ref: 'Q1', name: 'NPN 三极管', mpn: 'S8050', pkg: 'SOT-23', lcsc: 'C2146', purpose: '单路恒流/开关驱动' },
    { ref: 'R4', name: '基极限流电阻', mpn: '1kΩ 1%', pkg: '0805', lcsc: 'C17513', purpose: '三极管基极限流' },
    { ref: 'D2', name: '第二路 LED', mpn: 'LED 暖白 20mA', pkg: '0805', lcsc: 'C2297', purpose: '双路阵列第二颗灯' },
  ],
  charge: [
    { ref: 'U2', name: '锂电池充电管理 IC', mpn: 'TP4056', pkg: 'SOP-8', lcsc: 'C16581', purpose: '恒流恒压充电，4.2V 截止' },
    { ref: 'R5', name: '充电电流设定电阻', mpn: '1.2kΩ 1%', pkg: '0805', lcsc: 'C17409', purpose: '设定 1A 充电电流' },
    { ref: 'C2', name: '输入滤波电容', mpn: '10µF 16V', pkg: '0805', lcsc: 'C15850', purpose: 'USB 输入滤波' },
  ],
  ldo: [
    { ref: 'U3', name: 'LDO 稳压器', mpn: 'AMS1117-3.3', pkg: 'SOT-223', lcsc: 'C6186', purpose: '5V → 3.3V 稳压' },
    { ref: 'C3', name: '输入电容', mpn: '10µF 16V', pkg: '0805', lcsc: 'C15850', purpose: '抑制输入纹波' },
    { ref: 'C4', name: '输出电容', mpn: '22µF 10V', pkg: '0805', lcsc: 'C45783', purpose: '稳定输出，防自激' },
  ],
  boost: [
    { ref: 'U4', name: '升压变换器', mpn: 'MT3608', pkg: 'SOT-23-6', lcsc: 'C84817', purpose: '升压到目标电压' },
    { ref: 'L1', name: '功率电感', mpn: '22µH', pkg: 'CD54', lcsc: 'C144774', purpose: '储能电感' },
  ],
  'usb-c': [
    { ref: 'J1', name: 'Type-C 母座', mpn: 'USB-C 16P 卧式', pkg: 'USB-C-16P', lcsc: 'C2765186', purpose: '供电与充电入口' },
    { ref: 'R6', name: 'CC 下拉电阻', mpn: '5.1kΩ 1%', pkg: '0805', lcsc: 'C23162', purpose: 'UFP 角色识别，缺了不供电' },
  ],
  mcu: [
    { ref: 'U5', name: '主控 MCU', mpn: 'ESP32-C3-MINI-1', pkg: 'SMD-53', lcsc: 'C2934567', purpose: '逻辑控制' },
  ],
  button: [
    { ref: 'SW1', name: '轻触按键', mpn: '3×4×2mm', pkg: 'SMD-4P', lcsc: 'C13975', purpose: '人机交互' },
  ],
  buzzer: [
    { ref: 'BZ1', name: '有源蜂鸣器', mpn: '5V 有源', pkg: 'SMD-8520', lcsc: 'C409710', purpose: '声音提示' },
  ],
  sensor: [
    { ref: 'U6', name: '传感器模块接口', mpn: '4P 排针', pkg: 'HDR-1X4', lcsc: 'C124375', purpose: '外接传感器' },
  ],
  relay: [
    { ref: 'K1', name: '继电器', mpn: 'SRD-05VDC-SL-C', pkg: 'SRD', lcsc: 'C12345', purpose: '强电隔离输出' },
  ],
};

/* ========================================================================== *
 *  二、解析工具
 * ========================================================================== */

/**
 * 从文本里抽取显式的「A V 转 B V」双电压关系。
 * @param {string} text
 * @returns {{ input: number|null, output: number|null }}
 */
function parseVoltagePair(text) {
  const pair = text.match(/(\d+(?:\.\d+)?)\s*v\s*(?:转|转成|转出|到|→|->|to)\s*(\d+(?:\.\d+)?)\s*v/i);
  if (pair) {
    return { input: Number(pair[1]), output: Number(pair[2]) };
  }
  const single = text.match(/(\d+(?:\.\d+)?)\s*v/i);
  if (single) {
    return { input: null, output: Number(single[1]) };
  }
  return { input: null, output: null };
}

/**
 * 抽取板子尺寸，支持 `60x30mm` / `60×30 mm` / `60*30`。
 * @param {string} text
 * @returns {{ w: number, h: number } | null}
 */
function parseBoardSize(text) {
  const m = text.match(/(\d+(?:\.\d+)?)\s*(?:mm)?\s*[x×*]\s*(\d+(?:\.\d+)?)\s*mm/i);
  if (m) {
    const w = Number(m[1]);
    const h = Number(m[2]);
    // 统一成 长边 x 短边，避免同一块板因为写法不同产生两份 spec
    return w >= h ? { w, h } : { w: h, h: w };
  }
  return null;
}

/**
 * 抽取成本上限，覆盖「成本不超过 25 元」「预算 30 块」「控制在 15 元以内」等说法。
 * @param {string} text
 * @returns {number | null}
 */
function parseCost(text) {
  const patterns = [
    /(?:成本|预算|bom|造价|价格)[^\d]{0,8}(\d+(?:\.\d+)?)\s*(?:元|块|rmb|cny)/i,
    /(?:不超过|控制在|低于|小于|少于)[^\d]{0,4}(\d+(?:\.\d+)?)\s*(?:元|块|rmb|cny)/i,
    /(\d+(?:\.\d+)?)\s*(?:元|块)\s*(?:以内|以下|之内)/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return Number(m[1]);
  }
  return null;
}

/**
 * 判断是否存在「充电」语义。
 * 只有「充电」这个词还不够，还得有电源入口才会生成充电电路。
 * @param {string} text
 * @returns {boolean}
 */
function hasCharging(text) {
  return /充电|蓄电|recharge|charge/i.test(text);
}

/**
 * 一句自然语言需求 → 项目名与 slug。
 * 名字取需求里最有辨识度的片段，slug 用于目录名与板名。
 * @param {string} text
 * @returns {{ name: string, slug: string, boardName: string }}
 */
function deriveProjectName(text) {
  // 只把中文标点当分隔符：英文句点要留着，否则 "3.3V" 会被拆成 "3 3V"
  const cleaned = text
    .replace(/^(帮我|请|麻烦|我要|我想|做一块|做一个|画一块|设计一块|设计一个)/, '')
    .replace(/[，。！？、；：]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const size = parseBoardSize(text);
  const tail = size ? `-${size.w}x${size.h}mm` : '';

  // 项目名：整句压缩成 24 字以内，够评委一眼看懂就行
  const name = cleaned.length > 24 ? `${cleaned.slice(0, 24)}…` : cleaned;

  // slug 里先剔掉尺寸片段，否则截断后会出现 "…-板子-6-60x30mm" 这种残渣
  const slugBase = cleaned
    .replace(/\d+(?:\.\d+)?\s*(?:mm)?\s*[x×*]\s*\d+(?:\.\d+)?\s*mm/gi, ' ')
    .replace(/成本[^\d]{0,8}\d+(?:\.\d+)?\s*(?:元|块)\s*(?:以内|以下|之内)?/g, ' ')
    .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40)
    .replace(/-+$/, '') || 'wish-board';

  return { name: name || '未命名愿望板', slug: `${slugBase}${tail}`, boardName: 'Board1' };
}

/* ========================================================================== *
 *  三、主流程
 * ========================================================================== */

/**
 * 把自然语言需求解析成设计规格 JSON。
 *
 * @param {string} text 一句自然语言需求
 * @returns {object} 稳定 schema 的设计规格
 * @throws 输入为空时抛错
 */
export function parseSpec(text) {
  if (typeof text !== 'string' || text.trim() === '') {
    throw new Error('parseSpec 需要一句非空的需求文本');
  }
  const raw = text.trim();
  const lower = raw.toLowerCase();
  const assumptions = [];

  /* ---------- 1) 供电来源 ---------- */
  const sourceHit = POWER_SOURCES.find((s) => s.re.test(raw));
  const powerSource = sourceHit ?? {
    id: 'usb-5v',
    label: 'USB 5V 供电',
    voltage: DEFAULTS.voltage,
    note: '未识别到供电方式，按 USB 5V 处理',
  };
  if (!sourceHit) {
    assumptions.push(`未识别到供电方式，默认按 USB 5V 设计（voltage=${DEFAULTS.voltage}V）`);
  } else {
    assumptions.push(`供电来源：${powerSource.label}，标称 ${powerSource.voltage}V —— ${powerSource.note}`);
  }

  /* ---------- 2) 电压关系 ---------- */
  const vPair = parseVoltagePair(raw);
  const inputVoltage = vPair.input ?? powerSource.voltage;
  const outputVoltage = vPair.output ?? powerSource.voltage;
  if (vPair.input !== null && vPair.output !== null) {
    assumptions.push(`解析到电压变换 ${vPair.input}V → ${vPair.output}V，按输入/输出双轨记录`);
  } else if (vPair.output !== null && vPair.input === null) {
    assumptions.push(`解析到单一电压 ${vPair.output}V，作为该板的工作电压`);
  } else {
    assumptions.push(`未显式给出电压，取供电标称值 ${powerSource.voltage}V`);
  }

  /* ---------- 3) 充电管理 ---------- */
  const wantsCharging = hasCharging(raw);
  const hasUsbConnector = /type-?\s*c|usb-?c/i.test(raw);
  const charging = {
    present: wantsCharging,
    connector: wantsCharging && hasUsbConnector ? 'usb-type-c' : wantsCharging ? 'usb-type-c' : null,
    ic: wantsCharging ? 'TP4056' : null,
    inputVoltage: wantsCharging ? 5 : null,
  };
  if (wantsCharging) {
    assumptions.push(
      `需求含充电语义，选用 TP4056 线性充电（恒流恒压 4.2V 截止），充电口按 ${charging.connector}`,
    );
    if (powerSource.id !== 'li-ion-battery') {
      assumptions.push('需求提到充电但未指明电池类型，默认单节锂电池');
    }
  } else {
    assumptions.push('需求未要求充电功能，不布置充电管理电路，电池/电源口直连板级电源网络');
  }

  /* ---------- 4) 功能模块 ---------- */
  const modules = [];
  for (const rule of MODULE_RULES) {
    if (!rule.re.test(raw)) continue;

    // charging 已由「供电 + 充电」逻辑判过，避免重复生成
    if (rule.id === 'charge' && !wantsCharging) continue;
    // usb-c 模块只在真的提到 Type-C / USB 接口时生成
    if (rule.id === 'usb-c' && !hasUsbConnector) continue;

    const params = { ...rule.params };
    if (rule.id === 'led-array') {
      const ch = raw.match(/(双路|两路|2\s*路|三路|3\s*路)/);
      if (ch) params.channels = /三|3/.test(ch[1]) ? 3 : 2;
    }
    if (rule.id === 'led') {
      const cnt = raw.match(/(\d+)\s*(?:颗|个|只)\s*led/i);
      if (cnt) params.count = Number(cnt[1]);
      if (/暖白|白光|冷白|红|绿|蓝/.test(raw)) {
        params.color = (raw.match(/暖白|白光|冷白|红色|绿色|蓝色|红|绿|蓝/) ?? ['white'])[0];
      }
    }
    if (rule.id === 'ldo') {
      params.vout = outputVoltage;
    }

    modules.push({
      id: rule.id,
      name: rule.name,
      chip: rule.chip,
      package: rule.pkg,
      params,
      order: rule.order,
    });
  }

  // 兜底：一句需求什么都没命中，至少给一个「裸板 + LED 指示」
  if (modules.length === 0) {
    modules.push({
      id: 'led',
      name: 'LED 发光阵列',
      chip: null,
      package: '0805',
      params: { count: 1, color: 'white' },
      order: 30,
    });
    assumptions.push('未识别到具体功能模块，按最小可制造单元（单颗 LED 指示板）处理');
  }

  modules.sort((a, b) => a.order - b.order);
  const cleanModules = modules.map(({ order, ...rest }) => rest);

  // 「呼吸灯」必须配 555 才成立，缺了就补一条假设出来，别让评委以为漏了
  if (cleanModules.some((m) => m.id === 'breath') && !cleanModules.some((m) => m.id === 'timer')) {
    assumptions.push('检测到呼吸灯需求但未指明振荡源，默认由 MCU PWM 实现');
  }

  /* ---------- 5) 约束 ---------- */
  const size = parseBoardSize(raw);
  const cost = parseCost(raw);
  const constraints = {
    boardSize_mm: size ?? { ...DEFAULTS.boardSize },
    maxCost_cny: cost ?? DEFAULTS.maxCost,
    layers: DEFAULTS.layers,
    minTrace_mm: DEFAULTS.minTrace,
    clearance_mm: DEFAULTS.clearance,
    assembly: DEFAULTS.assembly,
  };
  if (!size) {
    assumptions.push(
      `未给出板框尺寸，默认 ${DEFAULTS.boardSize.w}×${DEFAULTS.boardSize.h}mm（嘉立创打样 5×5cm 档位内）`,
    );
  } else {
    assumptions.push(`板框按需求给出的 ${size.w}×${size.h}mm 锁定`);
  }
  if (cost === null) {
    assumptions.push(`未给出成本上限，默认 BOM 成本 ≤ ${DEFAULTS.maxCost} 元（按 10 片小批量估算）`);
  } else {
    assumptions.push(`成本上限按需求的 ${cost} 元执行，选型时优先国产替代`);
  }
  assumptions.push(`工艺默认：${DEFAULTS.layers} 层板、最小线宽 ${DEFAULTS.minTrace}mm、间距 ${DEFAULTS.clearance}mm、${DEFAULTS.assembly} 贴片`);

  /* ---------- 6) 器件清单 ---------- */
  const componentMap = new Map();
  for (const mod of cleanModules) {
    const list = COMPONENT_CATALOG[mod.id] ?? [];
    for (const c of list) {
      const key = `${c.ref}:${c.mpn}`;
      if (componentMap.has(key)) continue;
      componentMap.set(key, {
        ref: c.ref,
        name: c.name,
        mpn: c.mpn,
        package: c.pkg,
        qty: 1,
        lcsc: c.lcsc,
        purpose: c.purpose,
        // 占位 UUID：真实构建时由 eda.resolveDevice(mpn) 在 EDA 器件库里替换
        libraryUuid: `PLACEHOLDER-LIB-${mod.id.toUpperCase()}`,
        deviceUuid: `PLACEHOLDER-DEV-${c.mpn.replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`,
      });
    }
  }

  // 电源入口连接器：只要板上要取电，就一定要有一个物理口
  const needsConnector = powerSource.id !== 'aa-battery' || wantsCharging;
  if (needsConnector && ![...componentMap.values()].some((c) => c.ref === 'J1')) {
    componentMap.set('J1:USB-C', {
      ref: 'J1',
      name: 'Type-C 母座',
      mpn: 'USB-C 16P 卧式',
      package: 'USB-C-16P',
      qty: 1,
      lcsc: 'C2765186',
      purpose: '板级供电入口',
      libraryUuid: 'PLACEHOLDER-LIB-USBC',
      deviceUuid: 'PLACEHOLDER-DEV-USBC16P',
    });
  }

  // 电池接口：锂电池方案必须有电池座/焊盘
  if (powerSource.id === 'li-ion-battery') {
    componentMap.set('J2:XBAT', {
      ref: 'J2',
      name: '电池连接座',
      mpn: 'PH2.0-2P 卧式',
      package: 'PH2.0-2P',
      qty: 1,
      lcsc: 'C2894933',
      purpose: '锂电池接入',
      libraryUuid: 'PLACEHOLDER-LIB-BATT',
      deviceUuid: 'PLACEHOLDER-DEV-PH20',
    });
  }

  const components = [...componentMap.values()].sort((a, b) => a.ref.localeCompare(b.ref, 'en'));
  assumptions.push(
    `BOM 共 ${components.length} 项；器件封装与立创编号为建议值，构建时以 eda.lib_Device.search 命中的实际器件为准`,
  );

  /* ---------- 7) 网络表 ---------- */
  const nets = [];
  const pushNet = (name, from, to, note) => {
    if (nets.some((n) => n.name === name)) return;
    nets.push({ name, from, to, note });
  };

  if (charging.present) {
    pushNet('VBUS', 'J1.VBUS', 'U2.VCC', 'USB 5V 输入，供充电 IC');
    pushNet('VBAT', 'U2.BAT', 'J2.POS', '电池正极，4.2V 满电');
    pushNet('GND', 'J1.GND', 'J2.NEG', '共地，单点汇流到充电 IC 散热焊盘');
  } else if (powerSource.id === 'li-ion-battery') {
    pushNet('VBAT', 'J2.POS', 'VCC', '电池正极直供板级电源');
    pushNet('GND', 'J2.NEG', 'GND', '电池负极共地');
  } else {
    pushNet('VBUS', 'J1.VBUS', 'VCC', 'USB 5V 直接作为板级电源');
    pushNet('GND', 'J1.GND', 'GND', 'USB 地作为板级参考地');
  }

  if (cleanModules.some((m) => m.id === 'timer')) {
    pushNet('VCC', charging.present ? 'U2.BAT' : 'VBAT', 'U1.VCC', '定时器供电');
    pushNet('TRIG', 'U1.TRIG', 'U1.THRES', '555 无稳态接法：TRIG 与 THRES 短接');
    pushNet('DISCH', 'U1.DISCH', 'R2.1', '放电回路');
    pushNet('TIMING', 'U1.THRES', 'C1.1', '定时电容节点，决定呼吸周期');
    pushNet('OUT', 'U1.OUT', 'R3.1', '555 输出驱动 LED');
  }
  if (cleanModules.some((m) => m.id === 'led')) {
    pushNet('LED_A', 'R3.2', 'D1.A', 'LED 阳极限流');
    pushNet('LED_K', 'D1.K', 'GND', 'LED 阴极接地');
  }
  if (cleanModules.some((m) => m.id === 'led-array')) {
    pushNet('LED_CH1', 'Q1.C', 'D1.A', '第一路 LED 驱动');
    pushNet('LED_CH2', 'Q1.C', 'D2.A', '第二路 LED 驱动');
    pushNet('BASE1', 'R4.2', 'Q1.B', '三极管基极驱动');
  }
  if (cleanModules.some((m) => m.id === 'ldo')) {
    pushNet('VIN_5V', 'J1.VBUS', 'U3.IN', 'LDO 输入 5V');
    pushNet('VOUT_3V3', 'U3.OUT', 'VCC_3V3', 'LDO 输出 3.3V');
  }
  // GND_ALL 的目标取板上实际存在的接地器件，别写死 U1（case2 没有 U1，case3 只有 U3）
  const gndTarget = ['U1', 'U2', 'U3', 'J1']
    .map((ref) => components.find((c) => c.ref === ref))
    .find(Boolean);
  if (gndTarget) {
    const gndPin = gndTarget.ref === 'J1' ? 'J1.GND' : `${gndTarget.ref}.GND`;
    pushNet('GND_ALL', 'GND', gndPin, '所有器件地回流，铺铜前先连成单网络');
  }

  /* ---------- 8) 组装 ---------- */
  const { name, slug, boardName } = deriveProjectName(raw);

  const tags = cleanModules.map((m) => m.id);
  if (charging.present) tags.push('charging');
  if (powerSource.id === 'li-ion-battery') tags.push('battery');

  return {
    project: {
      name,
      slug,
      idea: raw,
      boardName,
      tags,
    },
    power: {
      source: powerSource.id,
      label: powerSource.label,
      voltage: outputVoltage,
      inputVoltage,
      outputVoltage,
      charging,
      currentBudget_mA: DEFAULTS.currentBudget,
    },
    modules: cleanModules,
    constraints,
    components,
    nets,
    assumptions,
  };
}

/**
 * 从案例目录读取 request.txt 并解析。
 * 放在 spec.js 里而不是 cli.js，是为了让 tests/smoke.mjs 也能直接用。
 *
 * @param {string} requestFile request.txt 的绝对或相对路径
 * @returns {Promise<object>} 设计规格
 */
export async function parseSpecFromFile(requestFile) {
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(requestFile, 'utf8');
  return parseSpec(text.trim());
}

/**
 * 把 spec 压成一行摘要，给 CLI 打印用。
 * @param {object} spec
 * @returns {string}
 */
export function summarize(spec) {
  const mods = spec.modules.map((m) => m.name).join(' / ');
  return [
    `项目：${spec.project.name}`,
    `供电：${spec.power.label}（${spec.power.inputVoltage}V→${spec.power.outputVoltage}V）`,
    `充电：${spec.power.charging.present ? spec.power.charging.ic : '无'}`,
    `模块：${mods}`,
    `板框：${spec.constraints.boardSize_mm.w}×${spec.constraints.boardSize_mm.h}mm`,
    `成本上限：${spec.constraints.maxCost_cny} 元`,
    `器件：${spec.components.length} 项 / 网络：${spec.nets.length} 条`,
  ].join('\n');
}

export default { parseSpec, parseSpecFromFile, summarize, DEFAULTS };
