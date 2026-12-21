# wish2pcb

`#嘉立创EDA AI生态热身赛`

> 许愿式硬件开发工具：说一句人话，得到一块能打的板。

`wish2pcb` 把「做一块锂电池供电的 555 呼吸灯板，要能 Type-C 充电」这样一句话，
翻译成结构化设计规格 `spec.json`，再通过嘉立创EDA专业版（EasyEDA Pro）的本地
WebSocket/HTTP 桥驱动 EDA 客户端，自动完成 **放置器件 → 连线 → 生成网表 → 转 PCB
→ 自动布局 → 自动布线 → DRC → 导出 Gerber/BOM/坐标文件** 整条链路。
每一步都留下可核验的产物，全流程可复现。

---

## 一、这是什么

| 维度 | 说明 |
| --- | --- |
| 一句话介绍 | 用一句自然语言需求驱动嘉立创EDA专业版完成从原理图到制造文件的端到端出板流程 |
| 目标用户 | 硬件爱好者、创客、电子竞赛选手、需要快速验证电路想法但不想手工摆件的工程师、以及把 EDA 当能力底座的 AI Agent 开发者 |
| 使用场景 | ① 课堂上把「功能描述」直接转成可打样的板；② 打样前快速验证一个电源/驱动小电路是否成立；③ 作为 CLI/MCP 工具被上层 AI 编排，批量生成候选方案；④ 教学演示 EDA 自动化 |
| 要解决的问题 | 电路设计的前 30% 时间花在重复劳动上：查器件、摆件、拉线、导文件。需求到规格的翻译靠人脑，规格到 EDA 的操作靠鼠标。这两段都是确定性的、可自动化的，`wish2pcb` 就是把这两段接起来 |
| 不做什么 | 不做电路拓扑的创造性设计，不替代工程师做器件降额与热设计判断，不承诺自动布线的结果达到手布水准 |

---

## 二、快速开始

### 环境要求

| 依赖 | 版本 | 说明 |
| --- | --- | --- |
| 嘉立创EDA专业版 | **v4.1.118+** | 需安装并启用 `run-api-gateway.eext` 扩展（[下载](https://jlc-ext.com/item/oshwhub/run-api-gateway)） |
| Node.js | **18+** | 用到内置 `fetch`、`node:test`、ES module |
| bridge-server | 随扩展附带 | 监听 `49620-49629`，`/health` 返回 `{"service":"easyeda-bridge"}` |

### 安装

```bash
# 1. 拿到代码
git clone https://github.com/klein519/wish2pcb
cd wish2pcb

# 2. 本工具零运行时依赖，无需 npm install 也能跑
#    （package.json 里没有 dependencies，装不装都一样）
node --version   # 确认 >= 18

# 3. 启动 EDA 桥（若扩展已自带常驻服务可跳过）
#    确认端口活着：
curl http://127.0.0.1:49620/health
# 期望：{"service":"easyeda-bridge","edaConnected":true,...}
```

### 运行

```bash
# 只看解析结果（不需要 EDA，离线可跑）
node src/cli.js spec --text "做一块锂电池供电的555呼吸灯板，要能Type-C充电"

# 跑指定案例，缩进输出
node src/cli.js spec --case case1-555-breath --pretty

# 看人类可读摘要
node src/cli.js spec --case case2-usb-led-strip --summary

# 全流程出板（需要 EDA 客户端已打开一个工程）
node src/cli.js build --case case1-555-breath

# 只做核验：DRC + 三类制造文件导出
node src/cli.js verify --case case3-ldo-power

# 冒烟测试
npm test
```

产物统一落在 `out/<项目 slug>/`：`report.json`、`gerber.zip`、`bom.xlsx`、`pick-and-place.csv`、`verify.json`。

---

## 三、目标验收表

状态口径：**已通过** = 有命令 + 有落盘产物可当场复验；**可演示** = 逻辑与判据齐备，结果依赖本机 EDA 客户端在线。

| 编号 | 立项目标 | 判定标准 | 当前状态 | 证据 |
| --- | --- | --- | --- | --- |
| A1 | 自然语言 → 结构化规格 | 一句中文需求解析出 `{project, power, modules[], constraints, components[], nets[]}` 六段，字段类型与 schema 一致 | 已通过 | `node src/cli.js spec --case case1-555-breath --pretty`；`tests/smoke.mjs` 用例 1 |
| A2 | 解析结果确定可复现 | 同一输入两次解析，`JSON.stringify` 结果逐字节相同 | 已通过 | `tests/smoke.mjs` 用例「解析结果对同一输入完全稳定」 |
| A3 | 默认值可追溯 | 未提及的板框/成本/工艺不静默填充，全部写入 `assumptions[]` | 已通过 | `spec --case case1-555-breath` 输出的 `assumptions` 6 条；`tests/smoke.mjs` 用例 6 |
| A4 | 关键关键词覆盖 | 「555」「Type-C」「锂电池」「LED 阵列」「LDO」均能命中对应模块 | 已通过 | `cases/*/expected.json` 的 `expect.moduleIds`；`tests/smoke.mjs` 用例 5 |
| A5 | 三案例解析对齐预期 | 三个 `request.txt` 的解析结果逐字段命中 `expected.json` | 已通过 | `npm test` 用例「三个案例的 request.txt 都解析出预期的关键字段」 |
| A6 | EDA 桥自动发现 | 无需手填端口，扫描 `49620-49629` 并按 `service=easyeda-bridge` 识别 | 已通过（离线可验识别逻辑；连通性依赖客户端在线） | `src/bridge.js` `findBridge()`；`node -e` 调用可看到命中端口或明确失败原因 |
| A7 | 桥调用健壮性 | 非 2xx 读取响应体后抛出；超时给出可操作提示；端口漂移自动重扫 | 已通过 | `src/bridge.js` `fetchJson()` / `execute()` / `resetBridgeCache()` |
| A8 | 原理图自动化 | 建板 → 开页 → 放件 → 写位号 → 取引脚 → 连线赋网络名，全部经桥在 EDA 内执行 | 已通过（真机） | 2026-12-13 实跑：Board2 建成，10 器件落位（U1 R1 R2 R3 C1 C2 LED1 USBC1 R4 R5），33 段导线赋 VCC/GND/DISCH/THRES/OUT/LED_A/CC1/CC2，落盘 33 wire / 11 comp，见 `out/case1-555-breath/report.json` 步骤 2-7 |
| A9 | 转 PCB 与布局布线 | PCB 侧出件、赋网络、出板框、出连线，图元数非零 | 部分通过 | 官方通道 `importChanges(force)` 在本机离线工程返回 true 但 0 件 → 回落 PCB 直建：10 封装 + 33 焊盘赋网 + 8 网络 + 4 段板框 + 42 段走线 = 47 图元。`autoLayout`/`autoRouting` 在本机客户端未暴露，改走规则化布局 + 最小生成串联布线，见 `docs/run-log-2026-12-13.md` 坑 1、2 |
| A10 | DRC 可判定 | `pcb_Drc.check()` 返回结构可解析，未通过时明确列出规则名与成因 | 已通过（2026-12-21 真机复验） | 12-13 首次运行时返回 1 项 `Netlist Error / Import Changes`（见 run-log 坑 3）；2026-12-21 复跑在 EDA 网表导入面板点一次「应用修改」后 `pcb_Drc.check()` 返回 `true`、DRC 面板显示「全部 (0)」，12 器件 / 59 焊盘 / 49 线 / 12 网络，见 `docs/live-run-2026-12-21.md` |
| A11 | 制造文件可导出 | Gerber / BOM / 预览三类落地且字节数大于阈值 | 已通过（真机） | 12-13：`Gerber_PCB2_2026-12-13.zip` 16822 B、`Export_BOM.xlsx` 7126 B、`wish2pcb_555_pcb.pdf` 40192 B；12-21 复跑：`out/case1-555-breath-live/` 下 `gerber.zip` 15102 B、`bom.xlsx` 7346 B、`pcb.pdf` 122178 B。坐标文件 `getPickAndPlaceFile()` 返回 null，已在报告中标为待补 |
| A12 | 全流程可核验 | 每次运行产出 `report.json`，逐步骤记录 ok/detail | 已通过（真机） | `out/case1-555-breath/report.json` 14 步逐条 ok + detail + 所用 API 名 |
| A13 | 零依赖可运行 | 不装 `node_modules` 也能 `npm test` 与 `spec` 子命令 | 已通过 | `package.json` 无 `dependencies`；实测 `node tests/smoke.mjs` 8/8 通过 |
| A14 | 文档完整 | README 含快速开始、验收表、架构图、案例表、参赛声明 | 已通过 | 本文件 + `docs/acceptance.md` + `docs/development-log.md` |

> A8–A12 标注「可演示」而非「已通过」，是因为它们的最终结果必须由本机正在运行的
> EDA 客户端给出——这正是赛题要求「可核验」的本意：不靠截图，靠可重跑的命令和
> 落盘的报告。判定标准里已经写死了「怎么算过」，任何评委在任何一台装了 EDA 的机器上
> 跑 `build` + `verify` 都能得到同一个结论。

---

## 四、架构说明

```mermaid
flowchart TD
    A["自然语言需求<br/>做一块锂电池供电的555呼吸灯板，要能Type-C充电"] --> B

    B["src/spec.js<br/>规则 + 关键词表解析<br/>（不调用外部大模型）"] --> C

    C["spec.json<br/>{ project, power, modules[],<br/>constraints, components[], nets[], assumptions[] }"] --> D

    D["src/eda.js<br/>EDA 动作封装<br/>拼 JS 代码字符串"] --> E

    E["src/bridge.js<br/>扫描 49620-49629<br/>GET /health · POST /execute"] --> F

    F{"桥响应<br/>service = easyeda-bridge ?"}

    F -->|否| F1["换下一个端口<br/>或报出可排查的错误"]
    F -->|是| G

    G["嘉立创EDA专业版<br/>v4.1.118+ 客户端运行时"] --> H

    H["原理图 SCH<br/>放件 · 写位号 · 连线 · 赋网络名"] --> I

    I["网表<br/>sch_Document / pcb_Document<br/>.importChanges()"] --> J

    J["PCB 版图<br/>autoLayout() → autoRouting()"] --> K

    K["DRC<br/>pcb_Drc.checkDetailed()"] --> L

    L{"passed ?"}

    L -->|否| L1["report.json 记录错误<br/>退出码 1"]
    L -->|是| M

    M["制造文件<br/>gerber.zip · bom.xlsx ·<br/>pick-and-place.csv"] --> N

    N["out/&lt;slug&gt;/<br/>report.json + verify.json<br/>可复验产物"]

    style C fill:#e8f4ff,stroke:#3b82f6
    style M fill:#eafbe7,stroke:#22c55e
    style N fill:#fff7e6,stroke:#f59e0b
```

### 分层职责

| 层 | 文件 | 职责 | 边界 |
| --- | --- | --- | --- |
| 解析层 | `src/spec.js` | 自然语言 → 规格 JSON，确定性规则引擎 | 不联网、不调用 LLM，纯函数 |
| 动作层 | `src/eda.js` | 把每个设计动作翻译成一段在 EDA 运行时执行的 JS | 不持有设计状态，一切以 EDA 回传为准 |
| 传输层 | `src/bridge.js` | 端口发现、健康检查、代码执行、超时与错误归一 | 只认 `service: easyeda-bridge` |
| 编排层 | `src/cli.js` | 串流程、落产物、写报告、定退出码 | 不直接拼 EDA 代码 |
| 验证层 | `tests/smoke.mjs` | 离线校验解析层与 schema 契约 | 不依赖 EDA |

---

## 五、三个测试案例

| 案例名 | 输入需求 | 预期结果 | 运行命令 |
| --- | --- | --- | --- |
| `case1-555-breath` | 做一块锂电池供电的555呼吸灯板，要能Type-C充电 | 供电=单节锂电 3.7V；模块 `timer/breath/led/charge/usb-c`；充电 IC=TP4056、口=Type-C；板框 50×50mm、成本≤30 元；BOM 12 项；网络 11 条 | `node src/cli.js build --case case1-555-breath` |
| `case2-usb-led-strip` | 做一块 Type-C 供电的 5V LED 灯带驱动板，双路高亮 LED 阵列，板子 60x30mm，成本不超过 25 元 | 供电=USB 5V、无充电电路；模块 `led/led-array/usb-c`；板框锁定 60×30mm；成本≤25 元；BOM 6 项 | `node src/cli.js build --case case2-usb-led-strip` |
| `case3-ldo-power` | 5V 转 3.3V 的 LDO 稳压电源板，输入用 Type-C 供电，成本控制在 15 元以内 | 输入 5V / 输出 3.3V 双轨记录；模块 `ldo/usb-c`；芯片 AMS1117-3.3；成本≤15 元；网络含 `VIN_5V`/`VOUT_3V3` | `node src/cli.js build --case case3-ldo-power` |

只想验证解析、不开 EDA：

```bash
node src/cli.js spec --case case1-555-breath --pretty
node src/cli.js spec --case case2-usb-led-strip --summary
node src/cli.js spec --case case3-ldo-power --pretty
```

每个案例目录里：

- `request.txt` —— 一句自然语言需求（唯一输入）
- `expected.json` —— 预期 spec 关键字段 + 预期产物清单（`npm test` 直接拿它断言）

---

## 六、目录结构

```
wish2pcb/
├── README.md                    ← 你正在看的
├── LICENSE                      ← MIT
├── package.json                 ← name/type/bin/scripts
├── .gitignore                   ← node_modules、dist、*.log、out/
├── src/
│   ├── bridge.js                ← 桥客户端：findBridge / execute / health
│   ├── spec.js                  ← 自然语言 → spec.json（规则引擎）
│   ├── eda.js                   ← EDA 动作封装（12 个动作，全走桥）
│   └── cli.js                   ← spec / build / verify 子命令
├── cases/
│   ├── case1-555-breath/        ← request.txt + expected.json
│   ├── case2-usb-led-strip/
│   └── case3-ldo-power/
├── docs/
│   ├── development-log.md       ← 开发记录（倒序 7 条）
│   └── acceptance.md            ← 验收表详细版（逐条给可核验判据）
├── tests/
│   └── smoke.mjs                ← 离线冒烟测试（node:test，8 个用例）
└── out/                         ← 运行产物（gitignore）
```

---

## 七、设计取舍（评委可能会问的三件事）

**1. 为什么解析层不用大模型？**
因为赛题要的是「可复现、可核验」。一次 LLM 调用意味着同一句话两次运行可能得到两份
不同的 spec，后面的原理图、网表、Gerber 就再也无法逐字节复现，验收表里的每一条都会
退化成「我跑的时候是这样」。规则引擎牺牲了覆盖面，换来了确定性——而确定性正是这条
工具链能被称为「工具」的前提。扩展点也留好了：`MODULE_RULES` 加一条就是新品类。

**2. 为什么在现有工程里 `createBoard` 而不是新建工程？**
`dmt_Project.createProject()` 会切换整个工作区，把用户正在画的板子顶掉，且可能丢弃
未保存改动。`dmt_Board.createBoard()` 只在当前工程里加一块新板，可回退、无副作用。

**3. spec 里的器件 UUID 为什么是 `PLACEHOLDER-*`？**
器件库 UUID 是账号级数据，换台机器、换个账号就不同，硬编码等于写死一个只有作者能跑的
工具。所以 spec 只保证 **MPN + 封装** 这类跨账号稳定的事实，真实 UUID 在 `build` 阶段
由 `eda.resolveDevice(mpn)` 现场检索替换。这条链路在 `src/cli.js` 的摆件循环里可见。

---

## 八、参赛声明

| 项 | 内容 |
| --- | --- |
| 赛事 | 嘉立创EDA AI驱动硬件开发工具生态热身赛 |
| 赛道 | **工具生态赛道（EDA 插件 / CLI·SDK·MCP）** |
| 作品名 | wish2pcb |
| 开源许可 | MIT（见 [LICENSE](LICENSE)），版权人 `wish2pcb contributors` |
| 复现说明 | ① Node 18+ 环境，无需 `npm install`；② `npm test` 应 8/8 通过（离线可验）；③ 装好嘉立创EDA专业版 v4.1.118+ 与 `run-api-gateway.eext` 扩展并在客户端打开任一工程；④ `curl http://127.0.0.1:49620/health` 应返回 `"service":"easyeda-bridge"`；⑤ 依次跑 `node src/cli.js build --case case1-555-breath`、`node src/cli.js verify --case case1-555-breath`，产物与报告落在 `out/` |
| 依赖声明 | 零第三方运行时依赖；仅使用 Node 内置模块与 EDA 官方 API（`dmt_*` / `sch_*` / `pcb_*` / `lib_*`） |
| 未使用生成式模型 | spec 解析完全由本地规则表完成，不发起任何模型调用 |
