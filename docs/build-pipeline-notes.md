# build 全链路真机记录（2026-12-22）

环境：嘉立创EDA专业版 v3.2.149.88089769（半离线工程 `wish2pcb-demo-2026-12-21`）+ bridge 49620 + Node v22。

## 结论

`node src/cli.js build --case <case>` 现在能在真机上从建板跑到导出：建板 → 开板卡自己的
原理图 → 放件 → 连线 → 转 PCB（走回落通道）→ 赋焊盘网络 → 板框 → DRC → 导出
Gerber / BOM / 贴片坐标。三个案例都跑通了；`verify` 五项全通过。

## 这一轮修掉的三个真问题

### 1. 一直画在工程里第一块板上（最要命）

`openSchematicPage()` 原来不区分板卡，永远取 `schs[0]`。新建的 `BoardN` 自己的原理图
从来没被打开过，器件全落进了 `Board1` —— 于是 `importChanges` 到新板时自然是 0 器件。

修法：`openSchematicPage({ boardName })` 先按 `parentBoardName` 精确匹配（找不到才退回第一张），
并在返回值里带上 `boardName` 让调用方核对；`cli.js` 不再用默认值。

### 2. spec.nets 里的「网络名」端点被静默丢掉

`spec.nets` 有一半端点写的是网络名，不是引脚：

- `VBUS: J1.VBUS -> VCC`
- `LED_K: D1.K -> GND`
- `GND_ALL: GND -> U1.GND`

原来的连线循环只认 `位号.引脚`，这些直接就 `continue` 了 —— case1 只连上 4/11、
case2 只连上 3/8 就是这个原因。

修法：新增 `src/netlist.js`（纯函数）把连线表解析成「位号 + 引脚号 → 网络」：
`位号.引脚` 端点解析成真实引脚（引脚号/引脚名/别名三种命中方式）；纯网络名端点并入该网络；
同一个引脚挂在两个网络时按「共享引脚 = 同一电气节点」合并，并把合并记进 `merges`。
`build` 改成先解析归属、再按网络画线。

### 3. 新建的板子，原理图还没出现在列表里就开文档

`dmt_Board.createBoard()` 有时返回 `undefined`，且新板对应的原理图要等一会儿才进列表；
立刻 `openDocument(undefined)` 会报 `Cannot read properties of undefined (reading 'Symbol')`。

修法：建板前后取 `getAllBoardsInfo()` 的 uuid 差集反推新板名；建板后等 1.8 秒再找原理图。

## 现在的实际结果（2026-12-22 05:5x 重跑）

`build` 一条命令能把三个案例都跑到导出（封装、焊盘赋网、板框、Gerber/BOM/坐标都在）。
**但 DRC 在新板上返回 false**：报 1 条 `Netlist Error / Import Changes` —— 原理图网表和
PCB 网表没登记上。这是因为板卡选择修好以后，原理图第一次真正落在新板自己的页上，
两边网表对不上；以前“通过”的几次，原理图其实画在了 Board1 上。

| 案例 | 封装 | 焊盘赋网 | 网络 | 板框 | 连上的网络 | DRC | 导出 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| case1-555-breath | 12 | 20 | 7 | 4 段 / 1968×1968 mil | 7/7 | 未通过（Netlist Error ×1） | Gerber 14637 B、BOM 7324 B、坐标 5438 B |
| case2-usb-led-strip | 7 | 11 | 4 | 4 段 / 2362×1181 mil | 4/4 | 未通过（Netlist Error ×1） | Gerber 10899 B、BOM 7031 B、坐标 3346 B |
| case3-ldo-power | 5 | 4 | 2 | 4 段 / 1968×1968 mil | 2/2 | 未通过（Netlist Error ×1） | Gerber 9971 B、BOM 6969 B、坐标 2422 B |

在 EDA 网表导入面板点一次「应用修改」后，`pcb_Drc.check()` 返回 true（Board19 实测通过），
但 PCB 上会出现重复器件（12 → 24），自动去重还没做。

说明：case2 的 BOM 从 6 件变成 7 件（补了第二路 LED `D2`，原 spec 里 LED_CH2 指向 D2.A
但 BOM 里根本没有 D2）；case3 的 `GND_ALL` 改为指向板上真实存在的 `U3.GND`。

## 仍然存在的两个欠缺（照实写）

1. **PCB 侧 `pcb_Document.importChanges()` 在离线工程里返回 true 但 0 件**：所以 `build`
   走的是回落通道 —— 自己把封装、焊盘赋网、板框建出来。回落建的板子 DRC 会报一条
   `Netlist Error / Import Changes`（原理图与 PCB 网表没登记），需要到 EDA 界面
   点一次「应用修改」才登记得上；点完之后 PCB 上会出现重复器件（实测 12 → 24），
   这一步目前没做自动去重。
2. **`autoLayout` / `autoRouting` 在 v3.2.149 未暴露**：探测后返回 fallback，PCB 上
   没有布线，只有封装 + 焊盘网络 + 板框；也还没有做布线算法。

## 怎么复验

```bash
cd wish2pcb
npm test                                     # 13 项（8 项解析/契约 + 5 项网络表解析）
node src/cli.js build --case case1-555-breath
node src/cli.js verify --case case1-555-breath
```

`out/<slug>/` 下会有 `report.json`（逐步 ok/detail）、`gerber.zip`、`bom.xlsx`、
`pick-and-place.csv`。`report.json` 里的 `pcbMode` 会写 `direct` 或 `importChanges`，
`pcbBuilt.netMerges` 列出被合并的网络，`pcbBuilt.unresolved` 列出没落上的引脚。
