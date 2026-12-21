# 目标验收表（详细版）

本文件把 `README.md` 里的验收表逐条展开，给出**可核验判据**。每一条都能落到：
一条命令、一段预期输出、或一个可读的产物文件。没有「看起来对」这种判据。

判定层级：
- **L1 离线可验**：不需要 EDA，`node` 直接跑得出结论。
- **L2 需 EDA 在线**：需要嘉立创EDA专业版与 `run-api-gateway.eext` 已连接桥（扩展文档标称 v4.1.118+；本机实测 v3.2.149，部分接口未暴露时自动回落）。
- **L3 产物可验**：落盘文件的字节数 / 内容 / JSON 字段能直接读。

---

## A1 · 自然语言 → 结构化规格

| 项 | 内容 |
| --- | --- |
| 立项目标 | 一句中文需求解析出结构化设计规格 |
| 判据 | 输出含 `project`、`power`、`modules[]`、`constraints`、`components[]`、`nets[]` 六段；每段字段类型与 schema 一致；`modules` / `components` / `nets` 均非空 |
| 命令 | `node src/cli.js spec --case case1-555-breath --pretty` |
| 预期 | 六段齐全；`modules` 5 项按 `timer→breath→led→charge→usb-c` 排列；`components` 12 项；`nets` 11 条 |
| 自动化 | `tests/smoke.mjs` 用例「spec schema 顶层字段齐全且类型正确」 |
| 层级 | L1 |

## A2 · 解析结果确定可复现

| 项 | 内容 |
| --- | --- |
| 立项目标 | 同一输入必得同一份 spec，否则下游原理图/PCB/Gerber 无法复现 |
| 判据 | 同一 `request.txt` 连跑两次，`JSON.stringify(spec)` 逐字节相同；不含时间戳、随机数、UUID 生成 |
| 命令 | `node tests/smoke.mjs` |
| 预期 | 用例「解析结果对同一输入完全稳定（可复现）」通过；实现上 spec 内无 `Date`、无 `Math.random` |
| 层级 | L1 |

## A3 · 默认值可追溯

| 项 | 内容 |
| --- | --- |
| 立项目标 | 用户没说的参数不静默填充，必须交代 |
| 判据 | 未提及板框/成本/工艺时，回落到 `DEFAULTS`，且 `assumptions[]` 中各有对应条目（含具体数值） |
| 命令 | `node src/cli.js spec --case case1-555-breath --pretty` |
| 预期 | `assumptions` 至少 6 条，其中含「未给出板框尺寸，默认 50×50mm…」「未给出成本上限，默认 BOM 成本 ≤ 30 元…」「工艺默认：2 层板…」 |
| 自动化 | `tests/smoke.mjs` 用例「未提及的项落到默认值并记录在 assumptions」 |
| 层级 | L1 |

## A4 · 关键关键词覆盖

| 项 | 内容 |
| --- | --- |
| 立项目标 | 赛题点名的几类需求必须命中正确模块 |
| 判据 | 「555」→`timer`；「Type-C」→`usb-c`；「锂电池」→`power.source=li-ion-battery`；「LED 阵列」→`led-array`；「LDO」/「稳压」→`ldo`；「充电」→`charge` |
| 命令 | `node tests/smoke.mjs`（用例「关键词表按预期命中」） |
| 预期 | 一句「锂电池供电，Type-C 充电，555 呼吸灯，再加一个 LED 阵列」能同时命中 5 个模块，且 `power.source` 判为锂电池（优先级高于 Type-C） |
| 层级 | L1 |

## A5 · 三案例解析对齐预期

| 项 | 内容 |
| --- | --- |
| 立项目标 | 案例是「工具该做到什么」的规格，不是实现的事后记录 |
| 判据 | 三个 `request.txt` 解析结果，逐字段命中各自 `expected.json` 的 `expect`；`moduleIds` 连顺序一起校验 |
| 命令 | `npm test` |
| 预期 | 用例「三个案例的 request.txt 都解析出预期的关键字段」通过；三个案例合计 60+ 条字段断言 |
| 层级 | L1 |

## A6 · EDA 桥自动发现

| 项 | 内容 |
| --- | --- |
| 立项目标 | 不手填端口，自动找到 EDA 桥 |
| 判据 | 并发扫描 `49620-49629`；只认 `/health` 返回 `service === "easyeda-bridge"` 的端口；命中后缓存，端口漂移时自动重扫 |
| 命令 | `curl http://127.0.0.1:49620/health`（或 `node -e "import('./src/bridge.js').then(m=>m.probe()).then(console.log)"`） |
| 预期 | 有 EDA：`{"ok":true,"port":49620,"edaConnected":true}`；无 EDA：`{"ok":false,...}` 且带可排查的 `reason` |
| 层级 | L2（识别逻辑 L1 可验） |

## A7 · 桥调用健壮性

| 项 | 内容 |
| --- | --- |
| 立项目标 | 桥出错时给出可操作信息，而不是 `undefined` 或裸堆栈 |
| 判据 | ① 非 2xx 必须读响应体后抛出（响应体截断至 800 字符带入报错）；② 超时抛「桥请求超时（Nms）」；③ EDA 侧返回 `type:'error'` / `success:false` 时抛错，不当作成功；④ `execute()` 空代码入参直接抛错 |
| 命令 | `node -e "import('./src/bridge.js').then(m=>m.execute(''))"` |
| 预期 | 报错 `execute(code) 需要一个非空代码字符串` |
| 层级 | L1 |

## A8 · 原理图自动化

| 项 | 内容 |
| --- | --- |
| 立项目标 | 建板、开页、放件、写位号、取引脚、连线赋网络名，全部在 EDA 内完成 |
| 判据 | `build` 输出的 `steps[]` 中，`createProjectLike`、`openSchematicPage`、每个 `placeComponent:<ref>`、`wire` 均为 `ok:true`；`placedCount` 等于 BOM 项数；原理图上位号与 spec 的 `ref` 一一对应 |
| 命令 | `node src/cli.js build --case case1-555-breath` |
| 预期 | 逐步打印 `[ OK ]`；`out/<slug>/report.json` 中 `placedCount: 12`，`wiredCount` > 0 |
| 层级 | L2 + L3 |

## A9 · 转 PCB 与自动布局布线

| 项 | 内容 |
| --- | --- |
| 立项目标 | 原理图变更导入 PCB，自动布局、自动布线跑完 |
| 判据 | `importChanges` 返回 `{ok:true, target:'pcb'}`；`autoLayout()` / `autoRouting()` 返回非空结果对象（客户端缺失接口时可为 `{ok:true, fallback:true}`）；PCB 文档中器件数与原理图一致 |
| 命令 | `node src/cli.js build --case case2-usb-led-strip`（加 `--no-route` 可跳过布线） |
| 预期 | `steps[]` 中 `importChanges`/`autoLayout`/`autoRouting` 三条 `ok:true`；v3.2.149 上后两条 detail 会记录 `fallback`；跳线时该步 detail 为「已按 --no-route 跳过」。2026-12-22 真机实测：离线工程里 `importChanges` 返回 true 但 0 件，`build` 自动转 PCB 直建（`report.json` 的 `pcbMode=direct`）：12/7/5 个封装、20/11/4 个焊盘赋网、板框 4 段；`autoLayout`/`autoRouting` 均 fallback，PCB 上没有布铜线；新板 DRC 返回 false（1 条 Netlist Error），详见 `docs/build-pipeline-notes.md` |
| 层级 | L2 + L3 |

## A10 · DRC 可判定

| 项 | 内容 |
| --- | --- |
| 立项目标 | DRC 结果可被机器判定，不是只弹个面板给人看 |
| 判据 | `drcCheck()` 返回 `{passed:boolean, errors:[], warnings:[], detail}`；`passed=false` 时进程退出码为 1 |
| 命令 | `node src/cli.js verify --case case3-ldo-power; echo $?`（PowerShell: `$LASTEXITCODE`） |
| 预期 | `verify.json` 中 `checks[0]` 为「DRC 无错误」，`passed` 字段与退出码一致 |
| 层级 | L2 + L3 |

## A11 · 制造文件可导出

| 项 | 内容 |
| --- | --- |
| 立项目标 | 三类制造文件能真正落盘、能直接给板厂 |
| 判据 | `gerber.zip` ≥ 1024 B（含各层 Gerber 与钻孔）；`bom.xlsx` ≥ 256 B（xlsx 是 zip 容器，空文件也约 4KB，这里阈值取得保守）；`pick-and-place.csv` ≥ 32 B（至少表头 + 一行器件）；三者文件名与 `report.json` 记录一致 |
| 命令 | `node src/cli.js verify --case case1-555-breath`（需先打开 PCB 文档） |
| 预期 | `out/<slug>/` 下三个文件存在且字节数达标；`verify.json` 三条导出检查均为 `PASS`。2026-12-22 真机实测：gerber.zip 15088 B、bom.xlsx 7324 B、pick-and-place.csv 5456 B（12 个位号），`verify` 五项全过 |
| 层级 | L2 + L3 |

## A12 · 全流程可核验

| 项 | 内容 |
| --- | --- |
| 立项目标 | 每次运行都留下可复核的痕迹，而不是靠截图 |
| 判据 | `report.json` 含 `generatedAt`、`bridge{port,edaConnected}`、`spec` 摘要、`placedCount`、`wiredCount`、`drc`、`artifacts`、`steps[]`；`steps[]` 每条含 `step`/`ok`/`detail`/`at` |
| 命令 | `node src/cli.js build --case case1-555-breath` 后读 `out/<slug>/report.json` |
| 预期 | JSON 可被 `JSON.parse`；`steps` 长度 ≥ 8；失败步骤 `ok:false` 且 `detail` 写明原因（非空） |
| 层级 | L3 |

## A13 · 零依赖可运行

| 项 | 内容 |
| --- | --- |
| 立项目标 | 评委 clone 下来立刻能跑，不被 `npm install` 卡住 |
| 判据 | `package.json` 无 `dependencies`/`devDependencies`；无 `node_modules` 时 `npm test` 与 `spec` 子命令可跑 |
| 命令 | `npm test` |
| 预期 | `# pass 13 / # fail 0` |
| 层级 | L1 |

## A14 · 文档完整

| 项 | 内容 |
| --- | --- |
| 立项目标 | 评委不看代码也能判断这个工具做了什么、怎么验 |
| 判据 | `README.md` 含话题标签 `#嘉立创EDA AI生态热身赛`、一句话介绍、目标用户、使用场景、解决的问题、环境要求、安装与运行命令、目标验收表、Mermaid 架构图、三案例表、参赛声明；另有 `docs/acceptance.md`（本文件）与 `docs/development-log.md` |
| 命令 | `Select-String -Path README.md -Pattern '嘉立创EDA AI生态热身赛'` |
| 预期 | 命中话题标签行；架构图为 ` ```mermaid ` 代码块 |
| 层级 | L1 |

---

## 一次性复验脚本

评委想一口气验完 L1 全部结论：

```powershell
cd wish2pcb
node --version                                   # 期望 >= v18
npm test                                         # 期望 # pass 13 / # fail 0
node src/cli.js spec --case case1-555-breath --summary
node src/cli.js spec --case case2-usb-led-strip --summary
node src/cli.js spec --case case3-ldo-power --summary
Select-String -Path README.md -Pattern '嘉立创EDA AI生态热身赛'
```

验 L2/L3（需 EDA 在线）：

```powershell
curl http://127.0.0.1:49620/health              # 期望 service = easyeda-bridge
node src/cli.js build  --case case1-555-breath
node src/cli.js verify --case case1-555-breath
Get-ChildItem out\* -Recurse | Select-Object Name,Length
Get-Content out\<slug>\verify.json
```

---

## 已知边界

| 边界 | 说明 | 影响 |
| --- | --- | --- |
| 器件库 UUID 账号级 | spec 里的 `libraryUuid`/`deviceUuid` 是 `PLACEHOLDER-*`，真实值由 `eda.resolveDevice(mpn)` 现场检索 | 换账号后若库里没有同型号，该件会被 `[FAIL] placeComponent:<ref>` 跳过，其余流程继续 |
| 自动布线质量 | 走 EDA 自带的 `autoRouting()`，不是自研布线器 | 小板子可用，复杂板仍需手布；`--no-route` 可跳过 |
| 解析覆盖面 | 规则引擎只覆盖 `MODULE_RULES` 里 13 类模块 | 表外需求会落到「单颗 LED 指示板」兜底并写明假设；扩展方式是加表项 |
| 立创编号为建议值 | `components[].lcsc` 是参考编号 | 下单前需在立创商城按封装复核，README 与 `assumptions` 均已声明 |
