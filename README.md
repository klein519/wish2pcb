# wish2pcb

`#嘉立创EDA AI生态热身赛`

> 把一句中文硬件需求，变成嘉立创EDA专业版里一块能打样的板。

## 这是什么

`wish2pcb` 是一个跑在本地的命令行工具。输入一句人话，比如：

> 做一块锂电池供电的 555 呼吸灯板，要能 Type-C 充电

它会先把这句话解析成一份结构化规格（`spec.json`），再通过嘉立创EDA专业版的本地桥
（`run-api-gateway.eext` + `bridge-server`，端口 49620–49629），在 EDA 客户端里
放置器件、连线、赋网络名、转 PCB、赋焊盘网络、出板框、拉走线、跑 DRC，最后导出
Gerber、BOM 和板图预览 PDF。

整条链路不依赖鼠标，每一步都有产物和记录，换一台装了 EDA 的机器也能重跑。

**演示视频（约 2 分 39 秒，含真机终端录像、原理图/PCB 画面与异常处理）**
https://github.com/klein519/wish2pcb/releases/tag/v0.1.0-demo

| 原理图（真机） | PCB 与 DRC（真机） |
| --- | --- |
| ![原理图](out/case1-555-breath-live/eda-sch.png) | ![PCB](out/case1-555-breath-live/eda-pcb-board.png) |

> 截图来自 2026-12-21 的实际运行：12 个器件、38 个导线对象、12 个网络；
> PCB 12 封装 / 59 焊盘 / 49 条线（含 4 段板框）；左侧 DRC 面板为「全部 (0)」。

---

## 三分钟复现

```bash
git clone https://github.com/klein519/wish2pcb
cd wish2pcb

# 1) 离线解析，不需要 EDA
node src/cli.js spec --case case1-555-breath --summary

# 2) 离线测试，13 个用例（8 项解析/契约 + 5 项网络表解析）
npm test

# 3) 真机出板（需要 EDA 专业版 + run-api-gateway.eext 已连上 49620）
curl http://127.0.0.1:49620/health
node src/cli.js build --case case1-555-breath
```

本机实测环境：嘉立创EDA专业版 **v3.2.149.88089769**（半离线工程），Node.js **v22.13.0**。
扩展文档标称支持 v4.1.118+；v3.2.149 上部分接口未暴露，代码会自动回落，详见「已知限制」。

---

## 一、目标验收表

状态口径：**已通过** = 有命令、有落盘产物、可当场复验；**部分通过** = 主链路成立，
但有一步必须人工在界面点一次。

| 编号 | 立项目标 | 判定标准 | 状态 | 证据 |
| --- | --- | --- | --- | --- |
| A1 | 自然语言 → 结构化规格 | 一句中文需求解析出 `project / power / modules / constraints / components / nets / assumptions` 七段 | 已通过 | `node src/cli.js spec --case case1-555-breath --pretty`；`tests/smoke.mjs` 用例 1 |
| A2 | 解析结果确定可复现 | 同一输入两次解析，`JSON.stringify` 逐字节相同 | 已通过 | `tests/smoke.mjs`「解析结果对同一输入完全稳定」 |
| A3 | 默认值可追溯 | 未提及的板框/成本/工艺不静默填充，全部写入 `assumptions[]` | 已通过 | `spec` 输出 6 条 assumptions；`tests/smoke.mjs` 用例 6 |
| A4 | 关键关键词覆盖 | 555 / Type-C / 锂电池 / LED 阵列 / LDO 均命中对应模块 | 已通过 | `cases/*/expected.json`；`tests/smoke.mjs` 用例 5 |
| A5 | 三案例解析对齐预期 | 三个 `request.txt` 逐字段命中 `expected.json` | 已通过 | `npm test`「三个案例的 request.txt 都解析出预期的关键字段」 |
| A6 | EDA 桥自动发现 | 扫描 `49620–49629`，按 `service=easyeda-bridge` 识别，无需手填端口 | 已通过 | `src/bridge.js` `findBridge()`；真机命中 49620 |
| A7 | 桥调用健壮性 | 非 2xx 读取响应体后抛出；超时给出可操作提示；端口漂移自动重扫 | 已通过 | `src/bridge.js` `fetchJson()` / `execute()` / `resetBridgeCache()` |
| A8 | 原理图自动化 | 建板 → 开页 → 放件 → 写位号 → 取引脚 → 连线赋网络名，全部经桥在 EDA 内执行 | 已通过（真机） | 12-13：10 器件 / 33 段导线 / 8 网络；12-21：12 器件 / 38 个导线对象 / 12 网络，见 `docs/live-run-2026-12-21.md`；12-22：`build` 在新板上按板卡名开页、12 件落位、7/7 个网络连上（详见 `docs/build-pipeline-notes.md`） |
| A9 | 转 PCB 与布局布线 | PCB 侧出件、赋网络、出板框、出连线，图元数非零 | 部分通过 | 12-22：`build` 现在能把三个案例跑到导出（12/7/5 个封装，20/11/4 个焊盘赋网，板框 4 段，Gerber/BOM/坐标全出）。官方 `importChanges` 在离线工程仍返回 true 但落 0 件，走 PCB 直建回落；`autoLayout` / `autoRouting` 在 v3.2.149 未暴露（探测后 fallback），PCB 上没有布铜线；新板 DRC 返回 false（1 项 Netlist Error / Import Changes，需界面点一次「应用修改」登记）。详见 `docs/build-pipeline-notes.md` |
| A10 | DRC 可判定 | `pcb_Drc.check()` 返回结构可解析，未通过时列出规则名与成因 | 已通过（真机） | 12-13 首跑返回 1 项 `Netlist Error / Import Changes`；12-21 在网表导入面板点一次「应用修改」后 `pcb_Drc.check()` 返回 `true`，面板「全部 (0)」，重开 PCB2 复验仍为 `true` |
| A11 | 制造文件可导出 | Gerber / BOM / 预览三类落地且字节数达标 | 已通过（真机） | 12-21：`gerber.zip` 15102 B、`bom.xlsx` 7324 B、`pick-and-place.csv` 5456 B（12 个位号，UTF-16 编码）、`pcb.pdf` 122178 B，见 `out/case1-555-breath-live/` |
| A12 | 全流程可核验 | 每次运行产出报告，逐步记录 ok/detail/API 名 | 已通过（真机） | `out/case1-555-breath/report.json` 14 步记录；`docs/live-run-2026-12-21.md` |
| A13 | 零依赖可运行 | 不装 `node_modules` 也能 `npm test` 与 `spec` | 已通过 | `package.json` 无 dependencies；实测 13/13 通过 |
| A14 | 文档完整 | README 含安装、运行命令、案例预期、验收表 | 已通过 | 本文件 + `docs/acceptance.md` + 开发日志 + 两份真机 run-log |

> A8–A12 的真机结论都写死了「跑什么命令、看什么产物、判定阈值」，没有靠截图说话。
> 换一台装了 EDA 的机器，按上面的复现步骤重跑，应得到同一类结果。

---

## 二、它是怎么跑起来的

```mermaid
flowchart TD
    A["一句中文需求"] --> B["src/spec.js<br/>规则 + 关键词表"]
    B --> C["spec.json<br/>power / modules / components / nets / assumptions"]
    C --> D["src/eda.js<br/>把每个动作拼成 EDA 运行时 JS"]
    D --> E["src/bridge.js<br/>扫 49620-49629 · /health · /execute"]
    E --> F{"service = easyeda-bridge ?"}
    F -->|否| F1["换端口或给出可排查错误"]
    F -->|是| G["嘉立创EDA专业版客户端"]
    G --> H["原理图：放件 / 位号 / 引脚 / 连线 / 网络名"]
    H --> I["网表导入（离线工程需界面点一次应用修改）"]
    I --> J["PCB：封装 / 焊盘赋网 / 板框 / 走线"]
    J --> K["DRC"]
    K --> L["Gerber / BOM / 坐标 / PDF"]
```

分层职责：

| 层 | 文件 | 做什么 | 不做什么 |
| --- | --- | --- | --- |
| 解析 | `src/spec.js` | 中文需求 → 规格 JSON，纯函数、确定性 | 不联网、不调 LLM |
| 动作 | `src/eda.js` | 把设计动作翻译成 EDA 运行时 JS | 不持有设计状态 |
| 传输 | `src/bridge.js` | 端口发现、健康检查、执行、超时归一 | 只认 `service: easyeda-bridge` |
| 编排 | `src/cli.js` | 串流程、落产物、写报告、定退出码 | 不直接拼 EDA 代码 |
| 验证 | `tests/smoke.mjs` | 离线校验解析层与 schema | 不依赖 EDA |

---

## 三、三个可运行案例

| 案例 | 输入 | 预期结果 | 命令 |
| --- | --- | --- | --- |
| `case1-555-breath` | 锂电池供电的 555 呼吸灯板，Type-C 充电 | 单节锂电 3.7V；模块 timer/breath/led/charge/usb-c；TP4056；50×50mm；成本≤30 元；BOM 12 项 | `node src/cli.js spec --case case1-555-breath --pretty` |
| `case2-usb-led-strip` | Type-C 供电 5V LED 灯带驱动板，双路高亮阵列，60×30mm，成本≤25 元 | USB 5V、无充电；模块 led/led-array/usb-c；板框锁定；BOM 7 项（含第二路 LED D2） | `node src/cli.js spec --case case2-usb-led-strip --summary` |
| `case3-ldo-power` | 5V 转 3.3V LDO 电源板，Type-C 输入，成本≤15 元 | 输入 5V / 输出 3.3V；模块 ldo/usb-c；AMS1117-3.3；网络含 VIN_5V/VOUT_3V3 | `node src/cli.js spec --case case3-ldo-power --pretty` |

每个案例目录只有两个文件：

- `request.txt` —— 一句自然语言需求（唯一输入）
- `expected.json` —— 预期 spec 关键字段，`npm test` 直接拿它断言

---

## 四、设计取舍

**为什么解析层不用大模型？**

赛题要的是可复现、可核验。同一句话如果走一次 LLM，两次运行可能得到两份不同的 spec，
后面的原理图、网表、Gerber 就没法逐字节复现，验收表也会退化成「我跑的时候是这样」。
规则引擎牺牲了覆盖面，换来确定性；扩展点留着，`MODULE_RULES` 加一条就是新品类。

**为什么在现有工程里 `createBoard`，而不是新建工程？**

`dmt_Project.createProject()` 会切换整个工作区，把用户正在画的板子顶掉。`createBoard()`
只在当前工程里加一块新板，可回退、无副作用。

**spec 里的器件 UUID 为什么是占位符？**

器件库 UUID 是账号级数据，换台机器、换个账号就不同。spec 只保证 MPN + 封装 + 立创编号
这类跨账号稳定的事实；真实 UUID 在 `build` 阶段按 LCSC 编号现场检索替换。

**为什么走 PCB 直建？**

本机离线工程的官方 `importChanges` 返回 true 但落 0 件。与其报「失败」，不如把
封装、焊盘、网络、板框、走线一条条建出来，再用一次界面「应用修改」把网表登记回去。
代价是这一步需要人工点一次；不点也能出 Gerber，只是 DRC 会报 `Netlist Error`。

---

## 五、已知限制（照实写）

1. **PCB 侧的 `importChanges` 在离线工程里不落件**：返回 `true`，但 PCB 上 0 器件。
   `build` 会自动检测并走 `src/pcb.js` 的直建回落（封装 / 焊盘赋网 / 板框），
   `report.json` 的 `pcbMode` 会写 `direct`。回落建出的板子 DRC 会报一条
   `Netlist Error / Import Changes`，需在 EDA 网表导入面板点一次「应用修改」登记；
   点完成后实测会出现重复器件（12 → 24），自动去重还没做。
2. **`autoLayout` / `autoRouting` 在 v3.2.149 未暴露**：代码先探测，缺失时返回
   `{ ok: true, fallback: true }`。因此 `build` 产出的 PCB 只有封装 + 焊盘网络 + 板框，
   **没有布铜线**——A9 因此仍标「部分通过」。
3. **v3.2.149 执行上下文中 `EDMT_EditorDocumentType` / `ESYS_Unit` 两个枚举不可见**：
   `src/eda.js` 用 `typeof` 探测后回退实测值（文档类型 1=原理图页、3=PCB；单位传
   `undefined` 走默认 mm）；否则 `verify` 第一项必挂、`pick-and-place.csv` 也导不出来。
4. **PDF 导出偶发超时**：离线工程第一次导出可能超时，单独重试可成功（本次 122178 B）。
5. **`dmt_Board.createBoard()` 在 v3.2.149 有时返回 `undefined`**：代码用建板前后的
   uuid 差集反推新板名；新板原理图要等 1.8 秒才进列表，开文档前会等这一下。

---

## 六、目录

```
wish2pcb/
├── README.md
├── LICENSE
├── package.json
├── src/
│   ├── bridge.js     桥客户端：findBridge / health / execute
│   ├── spec.js       自然语言 → spec.json（规则引擎）
│   ├── eda.js        EDA 动作封装
│   ├── netlist.js    spec.nets → 引脚归属（并查集合并网络）
│   ├── pcb.js        PCB 直建回落（封装 / 焊盘赋网 / 板框）
│   └── cli.js        spec / build / verify
├── cases/            三个案例（request.txt + expected.json）
├── docs/
│   ├── acceptance.md            验收表详版
│   ├── development-log.md       开发记录
│   ├── run-log-2026-12-13.md    首次真机记录
│   ├── live-run-2026-12-21.md   复跑记录（DRC 通过）
│   └── build-pipeline-notes.md  build 全链路真机记录（12-22）
├── tests/            smoke.mjs（8 项）+ netlist.mjs（5 项）
└── out/              运行产物（真机导出）
```

---

## 七、参赛声明

| 项 | 内容 |
| --- | --- |
| 赛事 | 嘉立创EDA AI驱动硬件开发工具生态热身赛 |
| 赛道 | 工具生态赛道（EDA 插件 / CLI·SDK / CI 脚本） |
| 作品名 | wish2pcb |
| 开源许可 | MIT，版权人 `wish2pcb contributors` |
| 复现说明 | Node 18+；`npm test` 13/13；装 EDA 专业版 + `run-api-gateway.eext` 并打开任一工程；`curl http://127.0.0.1:49620/health` 应返回 `service: easyeda-bridge`；依次跑 `build`、`verify`，产物落在 `out/` |
| 依赖声明 | 零第三方运行时依赖，仅 Node 内置模块 + EDA 官方 API |
| 模型使用 | spec 解析不调用大模型；本作品未接入任何模型厂商 |
