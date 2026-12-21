/**
 * wish2pcb / src/netlist.js
 * ---------------------------------------------------------------------------
 * 把 spec.nets（面向人的连线表）解析成「引脚 → 网络」的电气归属。
 *
 * spec.nets 的写法有一半像人话：
 *   - `{ name:'VBUS', from:'J1.VBUS', to:'U2.VCC' }`   ← 两个真实引脚
 *   - `{ name:'LED_K', from:'D1.K', to:'GND' }`        ← 另一端是网络名
 *   - `{ name:'GND_ALL', from:'GND', to:'U1.GND' }`    ← 一端是网络名，另一端才是引脚
 *
 * 直接拿 `to` 去查引脚会查空，所以这里做两件事：
 *   1. 端点若是「位号.引脚」，解析成具体引脚（引脚名 / 引脚号都能命中，同名多脚全要）；
 *   2. 端点若是「网络名」，把两个网络合并（并查集），并记下这次合并。
 *
 * 输出是一张扁平表，PCB 侧按「位号 + 焊盘号」直接赋值：
 *   [{ ref:'D1', pin:'2', net:'GND' }, ...]
 *
 * 纯函数：不碰 EDA，不读文件，输入相同输出逐字节相同。
 */

/**
 * 并查集：用 Map 实现，键是网络名。
 * @param {string[]} names
 */
function makeUnionFind(names) {
  const parent = new Map();
  const str = (x) => (typeof x === 'string' ? x : String(x));
  const find = (x) => {
    let key = str(x);
    if (!parent.has(key)) parent.set(key, key);
    let r = key;
    while (parent.get(r) !== r) r = parent.get(r);
    while (parent.get(key) !== r) {
      const next = parent.get(key);
      parent.set(key, r);
      key = next;
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    // 固定用小字典序做根，保证结果稳定
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
    return true;
  };
  for (const n of names) if (typeof n === 'string' && !parent.has(n)) parent.set(n, n);
  return { find, union, add: (n) => { if (typeof n === 'string') parent.set(n, find(n)); } };
}

/**
 * @param {object} spec parseSpec() 的输出
 * @param {Record<string, Array<{ pinNumber: string, pinName: string|null }>>} pinTable
 *        原理图阶段从 EDA 读回的真实引脚：{ U1: [{pinNumber:'1', pinName:'GND'}, ...] }
 * @returns {{ assignments: Array<{ref:string,pin:string,net:string}>, netNames: string[], unresolved: string[], merges: string[] }}
 */
/**
 * 引脚别名：spec 里按「人话」写的名字，和库里实际引脚名对不上时给的兜底。
 * 只放确实同义、不会歧义的映射；其余一律进 unresolved 让人看见。
 */
const PIN_ALIASES = {
  THR: ['THRES', 'TH'],
  POS: ['1', '+', 'POS'],
  NEG: ['2', '-', 'NEG'],
  OUT: ['BAT', 'OUT'],
  VBUS: ['VBUS', 'VCC'],
};

export function resolveNetlist(spec, pinTable = {}) {
  const components = spec.components || [];
  const nets = spec.nets || [];
  const refs = new Set(components.map((c) => c.ref));

  const netNames = nets.map((n) => n.name);
  const uf = makeUnionFind(netNames);
  /** @type {Map<string, Array<{ref:string,pin:string}>>} */
  const bindings = new Map();
  const unresolved = [];
  const merges = [];

  const addBinding = (net, ref, pin) => {
    if (!bindings.has(net)) bindings.set(net, []);
    const list = bindings.get(net);
    if (!list.some((b) => b.ref === ref && b.pin === pin)) list.push({ ref, pin });
  };

  /**
   * 把「位号.引脚」解析成真实引脚号。
   * @returns {Array<{ref:string,pin:string}> | null} null 表示不是引脚端点
   */
  const resolvePinEndpoint = (endpoint) => {
    if (typeof endpoint !== 'string') return null;
    const m = endpoint.match(/^([A-Za-z]+\d+)\.([A-Za-z0-9_+#]+)$/);
    if (!m) return null;
    const [, ref, token] = m;
    if (!refs.has(ref)) {
      unresolved.push(`${ref}.${token}（BOM 里没有位号 ${ref}）`);
      return null;
    }
    const pins = pinTable[ref] || [];
    // 先按引脚号精确匹配，再按引脚名（可能多脚同名）
    const byNumber = pins.filter((p) => String(p.pinNumber) === token);
    if (byNumber.length) return byNumber.map((p) => ({ ref, pin: String(p.pinNumber) }));
    const byName = pins.filter((p) => String(p.pinName ?? '').toUpperCase() === token.toUpperCase());
    if (byName.length) return byName.map((p) => ({ ref, pin: String(p.pinNumber) }));
    // 人话名兜底：spec 写的 THR / POS / NEG / OUT，库里可能是 THRES / 1 / 2 / BAT
    const aliases = PIN_ALIASES[token.toUpperCase()] || [];
    for (const alias of aliases) {
      const hit = pins.filter(
        (p) =>
          String(p.pinNumber) === alias ||
          String(p.pinName ?? '').toUpperCase() === alias.toUpperCase(),
      );
      if (hit.length) return hit.map((p) => ({ ref, pin: String(p.pinNumber) }));
    }
    unresolved.push(`${ref}.${token}（原理图上找不到这个引脚）`);
    return null;
  };

  for (const net of nets) {
    if (!net || !net.name) continue;
    for (const endpoint of [net.from, net.to]) {
      const pins = resolvePinEndpoint(endpoint);
      if (pins && pins.length) {
        for (const p of pins) addBinding(net.name, p.ref, p.pin);
        continue;
      }
      if (pins) continue; // 位号存在但 token 不是引脚 → 已在 unresolved 里记名
      if (typeof endpoint === 'string' && endpoint && !endpoint.includes('.')) {
        // 纯网络名：并入该网络
        if (endpoint !== net.name) {
          uf.add(endpoint);
          uf.union(net.name, endpoint);
          merges.push(`${net.name} = ${endpoint}`);
        }
      } else if (endpoint) {
        unresolved.push(`${net.name} ← ${endpoint}`);
      }
    }
    // 网络自己也要登记，哪怕两端都是网络名
    uf.add(net.name);
  }

  // 同一个引脚出现在两个网络里 → 这两个网络电气上就是同一个节点（网表合并），
  // 例如 spec 里 TRIG 经 U1.THR 连到 TIMING、VBAT 经 U2.BAT 连到 VCC。
  // 这里按引脚反推，把共享引脚的网络合并掉，并把合并写进 merges 让人能核对。
  /** @type {Map<string, Set<string>>} */
  const pinToNets = new Map();
  for (const [net, list] of bindings) {
    for (const b of list) {
      const key = `${b.ref}|${b.pin}`;
      if (!pinToNets.has(key)) pinToNets.set(key, new Set());
      pinToNets.get(key).add(net);
    }
  }
  for (const [key, netSet] of [...pinToNets.entries()].sort()) {
    const names = [...netSet].sort();
    if (names.length < 2) continue;
    for (let i = 1; i < names.length; i += 1) {
      if (uf.union(names[0], names[i])) merges.push(`${names[0]} = ${names[i]}（共用引脚 ${key.replace('|', '.')}）`);
    }
  }

  const assignments = [];
  for (const [key, netSet] of [...pinToNets.entries()].sort()) {
    const [ref, pin] = key.split('|');
    const root = uf.find([...netSet].sort()[0]);
    assignments.push({ ref, pin, net: root });
  }
  assignments.sort((a, b) => a.ref.localeCompare(b.ref) || a.net.localeCompare(b.net) || a.pin.localeCompare(b.pin));

  const roots = [...new Set(assignments.map((a) => a.net))].sort();
  return { assignments, netNames: roots, unresolved, merges, conflicts: [] };
}

export default { resolveNetlist };
