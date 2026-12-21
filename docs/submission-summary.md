# 立项目标完成情况（提交用）

立项目标：把一句中文硬件需求，经嘉立创EDA专业版本地桥（49620–49629），端到端产出可打样的原理图、PCB 与制造文件。

## 一、验收结论：14 项中 13 项通过、1 项部分通过

**通过 13 项**

- **A1 自然语言 → 结构化规格**：一句需求解析出 `project / power / modules / constraints / components / nets / assumptions` 七段，字段与 schema 一致
- **A2 解析确定性**：同一输入两次解析，JSON 逐字节相同
- **A3 默认值可追溯**：未提及的板框、成本、工艺不静默填充，全部写入 `assumptions[]`（6 条）
- **A4 关键词覆盖**：555 / Type-C / 锂电池 / LED 阵列 / LDO 均命中对应模块
- **A5 三案例对齐**：`cases/` 下三个 `request.txt` 逐字段命中 `expected.json`
- **A6 桥自动发现**：扫描 49620–49629，按 `service=easyeda-bridge` 识别，无需手填端口
- **A7 桥调用健壮性**：非 2xx 读响应体后抛出、超时给可操作提示、端口漂移自动重扫
- **A8 原理图自动化（真机）**：12 器件落位，38 个导线对象赋 12 个网络（VBUS GND VBAT VCC TRIG DISCH TIMING OUT LED_A PROG CC1 CC2）
- **A10 DRC 可判定（真机）**：网表导入面板点一次「应用修改」后 `pcb_Drc.check()` 返回 `true`，DRC 面板「全部 (0)」，重开 PCB 复核仍为 `true`
- **A11 制造文件导出（真机）**：Gerber 15102 B、BOM 7324 B、贴片坐标 5456 B（12 个位号）、板图预览 PDF 122178 B；`verify` 5/5 通过
- **A12 全流程可核验**：`report.json` 逐步记录 ok / detail / API 名，另有 2026-12-21 复跑记录
- **A13 零依赖可运行**：`package.json` 无 dependencies，`node --test tests/smoke.mjs tests/netlist.mjs` 13/13 通过
- **A14 文档完整**：README、验收表、开发日志、两份真机记录齐备

**部分通过 1 项**

- **A9 转 PCB 与布局布线**：官方 `importChanges` 在本机离线工程返回 true 但落 0 件，已回落 PCB 直建，保留 12 器件 / 59 焊盘 / 49 条线（4 段板框 + 45 条铜线）/ 12 网络；`autoLayout` / `autoRouting` 在 v3.2.149 未暴露，改走规则化布局与 L 形走线，report 中标记 `fallback`

## 二、真机实证（2026-12-21）

| 指标 | 数值 |
| --- | --- |
| 原理图器件 | 12 |
| 原理图导线对象 | 38 / 12 网络 |
| PCB | 12 封装 / 59 焊盘 / 49 条线 |
| Gerber | gerber.zip 15102 B |
| BOM | bom.xlsx 7324 B |
| 贴片坐标 | pick-and-place.csv 5456 B（12 个位号） |
| 预览 PDF | pcb.pdf 122178 B |
| DRC | `pcb_Drc.check()` → true，面板「全部 (0)」 |

产物目录：`out/case1-555-breath-live/`

2026-12-13 首次实跑：10 器件 / 33 段导线 / 47 图元 / 板框 35.56×26.67 mm / Gerber 16822 B / BOM 7126 B / PDF 40192 B，目录 `out/case1-555-breath/`。

## 三、已知限制

1. 离线工程的网表登记需在 EDA 界面点一次「应用修改」，API 侧 `importChanges` 不落件
2. v3.2.149 执行上下文里 `EDMT_EditorDocumentType` / `ESYS_Unit` 枚举不可见，代码已用 `typeof` 探测并回退实测值（1=原理图页、3=PCB；单位传 `undefined` 走默认 mm）
3. PDF 导出首次偶尔超时，单独重试可成功

## 四、复现方式

```
node src/cli.js spec   --case case1-555-breath --pretty
node src/cli.js build  --case case1-555-breath
node src/cli.js verify --case case3-ldo-power
npm test
```

三个案例：`case1-555-breath`、`case2-usb-led-strip`、`case3-ldo-power`，各含 `request.txt` 与 `expected.json`。
