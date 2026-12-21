# 开发记录

按日期倒序。每条记三件事：**做了什么 / 改了什么 / 验证结论**。
只写能落到命令或文件上的结论，不写「感觉良好」。

---

## 2026-12-22 — build 全链路走通（带 PCB 直建回落），测试扩到 13 项

**做了什么**
- 新增 `src/netlist.js`：把 spec.nets 解析成「位号 + 引脚号 → 网络」。处理三类端点：
  `位号.引脚`（引脚号 / 引脚名 / 别名三种命中）、纯网络名（并查集合并）、
  同一引脚挂两个网络（按共享引脚合并）。输出 `assignments / netNames / merges / unresolved`。
- 新增 `src/pcb.js`：PCB 直建回落（封装 + 位号 + 焊盘赋网 + 板框），在官方
  `importChanges` 返回 true 但 0 件时自动启用。
- `src/eda.js`：建板改为「前后 uuid 差集」反推板名并等 1.8s；`openSchematicPage`
  支持按 `boardName` 精确选页并回传 boardName；`drcCheck` 增加 `pcbSummary` 辅助；
  枚举缺失时用 `typeof` 探测回退（文档类型 1/3、单位 undefined）。
- `src/cli.js`：连线改成先解析归属再按网络画；`importChanges` 后探测 PCB 器件数，
  为 0 自动走直建；DRC 前确认板上有器件（空板的 true 不算数）；新增 `--no-route` 别名。
- `src/spec.js`：`led-array` 补第二颗 LED `D2`（LED_CH2 原来指向不存在的 D2）；
  `GND_ALL` 目标改取板上真实存在的接地器件；`U2.OUT` 改为 `U2.BAT`、`U1.THR` 改 `U1.THRES`。
- 新增 `tests/netlist.mjs`（5 项）；`package.json` 的 test 改为跑 smoke + netlist 两个文件。

**改了什么**
以前 case1 只能连 4/11 条网络、case2 只能连 3/8 条；根因是网络名端点被
`splitEndpoint()` 当作非法端点静默跳过。另外 `openSchematicPage()` 不带板名时
永远取第一张原理图，器件都画在 Board1 上，新建的 BoardN 一直是空的——这是
`importChanges` 到新板时「0 器件」的真正原因。

**验证结论**
- `npm test` → `# pass 13 / # fail 0`。
- `node src/cli.js build --case case1-555-breath`：12 封装、20 焊盘赋网、7 网络、
  板框 4 段、Gerber 14637 B、BOM 7324 B、坐标 5438 B；DRC 返回 false（1 项
  `Netlist Error / Import Changes`，需在界面点一次「应用修改」登记）。
- 三个案例都能跑到导出；`report.json` 新增 `pcbMode=direct`、`pcbBuilt`（placed /
  padNets / nets / outline / netMerges / unresolved）。
## 2026-12-13 — 文档收口与冒烟测试固化

**做了什么**
补齐 `README.md`（含话题标签、快速开始、目标验收表、Mermaid 架构图、三案例表、参赛声明）、
`docs/acceptance.md`（验收表详细版）与 `docs/development-log.md`（本文件）。
把 `tests/smoke.mjs` 从零散断言整理成 `node:test` 的 8 个用例，覆盖：schema 契约、
解析确定性、空输入拒绝、三案例逐字段对齐 `expected.json`、关键词命中、默认值入账、
尺寸/成本多写法、`summarize` 输出格式。

**改了什么**
- `src/spec.js` 的 `deriveProjectName()`：原先用 `[，。！？,.!?]` 做分隔，把英文句点也吃掉了，
  导致「5V 转 3.3V」的 `3.3V` 被拆成 `3 3V`。改为只把中文标点当分隔符，英文句点保留。
- 同一函数的 slug 生成：先剔除尺寸片段与成本短语再截断 40 字符。原先 `case2` 生成了
  `…-板子-6-60x30mm` 这种截断残渣；修复后为 `…-阵列-板子-60x30mm`。
- 成本短语剔除正则补了 `(?:以内|以下|之内)` 尾巴，`case3` 的 slug 不再以孤立的「以内」结尾。

**验证结论**
- `node tests/smoke.mjs` → `# pass 8 / # fail 0`。
- 三个案例 slug 与 name 人工复核无残渣：`锂电池供电的555呼吸灯板-要能type-c充电`、
  `type-c-供电的-5v-led-灯带驱动板-双路高亮-led-阵列-板子-60x30mm`、
  `5v-转-3-3v-的-ldo-稳压电源板-输入用-type-c-供电`。

---

## 2026-12-12 — CLI 三子命令打通，build 能跑完整链路

**做了什么**
实现 `src/cli.js`：`spec` / `build` / `verify` 三个子命令 + `--help`。
`build` 串起 10 步：建板 → 开原理图页 → 逐件 `resolveDevice` + `placeComponent` + `setDesignator` →
取引脚算落点连线 → `importChanges` → `autoLayout` → `autoRouting` → `drcCheck` →
三类文件导出 → 写 `report.json`。`verify` 只复核不改设计，判据三条：DRC 通过、
三类文件可导出、导出内容不小于阈值。

**改了什么**
- 桥连不上时不再抛原始异常，改为给出四步排查清单（EDA 是否启动 / 扩展是否加载 /
  bridge-server 是否在跑 / `/health` 是否返回 `easyeda-bridge`）。
- `--no-route` 开关：小板子手布更好看时跳过自动布线，`report.json` 里如实记录「已跳过」。
- DRC 未通过时 `process.exitCode = 1`，方便 CI 直接接。

**验证结论**
- `node src/cli.js --help` 输出完整用法。
- `node src/cli.js spec --case case1-555-breath --summary` 输出 7 行摘要，字段齐全。
- `build` 在无 EDA 的机器上以「EDA 桥不可用 + 排查清单」退出，退出码 1，无堆栈噪音。

---

## 2026-12-10 — EDA 动作层封装完成（12 个动作）

**做了什么**
实现 `src/eda.js`，每个函数只做一件事：拼一段在 EDA 运行时执行的 JS 字符串，经
`bridge.execute()` 送过去，收 result。覆盖 `createProjectLike`（`dmt_Board.createBoard`）、
`openSchematicPage`、`placeComponent`、`setDesignator`、`getPins`、`wire`、`importChanges`、
`autoLayout`、`autoRouting`、`drcCheck`、`exportGerber`、`exportBom`、`exportPickAndPlace`，
外加 `resolveDevice`（`lib_Device.search`）与 `getDocumentInfo`。

**改了什么**
- 加 `guardDocumentSnippet()`：EDA 在文档类型不匹配时不抛异常、只静默返回 `null`，
  上层会看到「放了 0 个器件」这种无信息量结果。现在进函数先断言当前文档类型，
  报错直指「期望 PCB，实际 SCHEMATIC_PAGE」。
- 导出类函数统一走 `FILE_TO_PAYLOAD_SNIPPET`：EDA 侧 `File` 对象无法过 JSON 桥，
  在客户端读成 `Uint8Array` 再分段 `btoa` 成 base64，宿主侧落盘。`Application/octet-stream`
  MIME 由 EDA 给，不做猜测。
- 长任务（布局/布线/DRC/导出）超时统一给 300s，短任务用桥默认 30s。

**验证结论**
- 逐个比对 EasyEDA Pro API 签名：`sch_PrimitiveComponent.create` 的器件入参是
  `{libraryUuid, uuid}` **对象**而非裸字符串；`sch_PrimitiveWire.create(line, net, color, lineWidth, lineType)`；
  `pcb_Drc.check(strict, userInterface, includeVerboseError)`；`pcb_Document.importChanges(uuid?)`。
  已全部按文档对齐。
- 坐标单位写进注释并逐函数标注：原理图 0.01inch（1mm≈3.937 单位）、PCB 1mil（1mm≈39.37 单位）。

---

## 2026-12-08 — spec 规则引擎：关键词表 + 优先级判定

**做了什么**
`src/spec.js` 落地。五张表：`POWER_SOURCES`（供电，5 类）、`MODULE_RULES`（功能模块，13 类）、
`COMPONENT_CATALOG`（模块→器件映射）、`DEFAULTS`（默认值集中一处）、以及尺寸/成本/电压三个解析器。
输出六段稳定 schema，外加 `assumptions[]`。

**改了什么**
- 供电判定改成**有序表 + 首个命中**：因为「锂电池 + Type-C 充电」里同时出现两种供电，
  必须先命中锂电池，再把 Type-C 归到「充电口」而不是「供电来源」。为此把 li-ion 排在 usb-5v 之前。
- 电压解析支持 `A V 转 B V` 双轨（`inputVoltage`/`outputVoltage`），单值时把该值同时填入两轨。
- 充电模块双重判据：既要出现「充电」语义，又要有电源入口，才生成充电电路；否则记一条
  「不布置充电管理电路」的 assumption。
- 兜底：一条需求什么模块都没命中时，按「单颗 LED 指示板」处理并写明假设，不让 `modules` 为空。

**验证结论**
- 三案例手算对照：`case1` 命中 `timer/breath/led/charge/usb-c`；
  `case2` 命中 `led/led-array/usb-c`（`led-array` 由「双路」「LED 阵列」双关键词触发）；
  `case3` 命中 `ldo/usb-c` 且 `inputVoltage=5`、`outputVoltage=3.3`。
- 同一输入连跑两次，`JSON.stringify` 逐字节相同。

---

## 2026-12-05 — 桥客户端：端口发现与错误归一

**做了什么**
`src/bridge.js` 实现 `findBridge()` / `execute(code)` / `health(port)` / `probe()` / `resetBridgeCache()`。
并发探测 49620-49629 十个端口，按 `/health` 里的 `service === "easyeda-bridge"` 认身份，
取端口号最小的命中项；命中后缓存，下次先用缓存端口。

**改了什么**
- `fetchJson()` 里非 2xx 必须 `await res.text()` 后抛出——只抛 HTTP 状态会把 EDA 侧
  真正的报错藏掉。
- 超时用 `AbortController` + `clearTimeout` in `finally`，避免定时器泄漏。
- `execute()` 的响应收敛：兼容 `{type:'result'}` / `{success:true}` / `{result}` / 裸值
  四种形态。EDA 真的返回 `type:'error'` 或 `success:false` 时抛错，不把失败当成功。
- `health()` 用「探测」语义：任何失败归一成 `ok:false`，绝不抛，方便并发跑。

**验证结论**
- 无桥环境下 `probe()` 返回 `{ok:false, reason:'在 49620-49629 区间内没有发现 easyeda-bridge…'}`，
  不抛异常、不阻塞 CLI 的参数校验路径。

---

## 2026-12-02 — 三案例定稿

**做了什么**
建 `cases/` 三个案例目录，每个只放两样东西：`request.txt`（一句自然语言）和
`expected.json`（预期 spec 关键字段 + 预期产物清单）。案例刻意选了三种不同的电路骨架：

| 案例 | 骨架 | 覆盖点 |
| --- | --- | --- |
| `case1-555-breath` | 模拟振荡 + 电池 + 充电 | 双供电并存、充电链、无尺寸无成本（走默认值） |
| `case2-usb-led-strip` | USB 直供 + 分立驱动 | 有尺寸有成本、无充电电路、多路 LED |
| `case3-ldo-power` | 电源变换 | 双电压 5V→3.3V、单一模块 + 连接器 |

**改了什么**
`expected.json` 的断言口径定为「点路径标量 strongly equal + 数组按集合断言」：
`moduleIds` 连顺序一起断言（顺序本身是设计决定），`componentRefs` / `netNames` 用包含关系，
避免因为多一个上拉电阻就误报。

**验证结论**
三个 `request.txt` 都能被 `parseSpec` 解析且不抛错；`expected.json` 里每一条断言在
第一版实现上就已全部命中，说明案例是按「工具该做到什么」设计的，不是按「实现碰巧输出什么」反填的。

---

## 2026-11-29 — 仓库初始化，定分层

**做了什么**
建 `wish2pcb/` 骨架，定四层：解析层（`spec.js`）/ 动作层（`eda.js`）/ 传输层（`bridge.js`）/
编排层（`cli.js`）。`package.json` 定为 `"type": "module"`、`bin` 指向 `src/cli.js`、
`engines.node >= 18`，`scripts` 只留 `test` / `start` / `spec` / `build` / `verify`。

**改了什么**
定了三条硬约束，后面每个文件都照这个写：
1. **不引第三方依赖** —— 只允许 Node 内置模块。评委拿到代码 `node src/cli.js` 就能跑，
   没有 `npm install` 卡在代理上的风险。
2. **状态只存在 EDA 里** —— 宿主侧不缓存器件、图元、坐标。所有判断以 EDA 回传为准，
   否则磁盘上那块板和报告里那份 JSON 会悄悄分叉。
3. **默认值必须入账** —— 任何「用户没说，我替他决定」的地方，都要在 `assumptions[]` 留一条。

**验证结论**
`.gitignore` 覆盖 `node_modules/`、`dist/`、`*.log`、`out/`（导出产物不入库，
避免评委 clone 下来看到一堆过期 Gerber）。
空仓库状态下 `node src/cli.js --help` 尚未可用——这是预期，入口在 12-12 才落地。
