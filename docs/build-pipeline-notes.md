# build 全链路真机诊断（2026-12-22）

这份记录只写事实：在 `wish2pcb-demo-2026-12-21` 工程上，直接运行
`node src/cli.js build --case case1-555-breath` 和 `--case case2-usb-led-strip`
的每一步返回了什么、缺什么、为什么。

## 已通过的步骤

| 步骤 | 结果 | 备注 |
| --- | --- | --- |
| `createProjectLike` | 成功 | 新建 Board3 / Board4，不切换当前工程 |
| `openSchematicPage` | 成功 | 打开对应板卡的原理图页 |
| `placeComponent` | 成功 | case1 的 12 件、case2 的 6 件全部 `resolveDevice → create → setDesignator` 落位 |
| `getPins` | 成功 | 能读出引脚名与编号（U1 8 脚、J1 14 脚、J2 10 脚等） |
| `wire` | 部分成功 | case1 4/11 条、case2 3/8 条 |
| `importChanges`（PCB 侧） | 返回 true 但 0 件落盘 | 见下面第 2 条 |
| `autoLayout` / `autoRouting` | 返回 `{ok:true, fallback:true}` | v3.2.149 未暴露这两个接口，探测后回落 |
| 制造文件导出 | 成功 | gerber / bom / pick-and-place 均落盘 |

## 三个缺口（都影响“一条命令跑完”）

### 1. `spec.nets` 里有「悬空端点」，连不上

`spec` 的部分网络端点写成网络名而不是引脚，例如：

- `VBUS: J1.VBUS -> VCC`（`VCC` 是个网络名，不是器件引脚）
- `LED_K: D1.K -> GND`
- `GND_ALL: GND -> U1.GND`
- case2 的 `LED_CH2: Q1.C -> D2.A` 指向的 `D2` 根本不在 BOM 里（BOM 只有 D1）

`build` 的连线循环只认 `位号.引脚` 形式；`VCC`、`GND` 这类端点直接被
`splitEndpoint()` 判成无效并跳过，所以 case1 只连上 4/11、case2 只连上 3/8。

### 2. PCB 侧 `importChanges` 返回 true，但 PCB 上 0 器件

刚建好的 Board4，原理图 12 件已放好；打开对应 PCB4 后 `pcb_Document.importChanges()`
（不传 UUID / 传原理图页 UUID 都试过）返回 `true`，随后
`pcb_PrimitiveComponent.getAll().length` 为 **0**。没有器件就没有焊盘、没有网络，
`autoLayout` 又是 fallback，于是后续 `drcCheck` 直接返回 `passed:false`。

这也是 `build` 命令最后一次输出 `DRC：未通过`、退出码 1 的原因。

### 3. `drcCheck` 的 `checkDetailed()` 在 v3.2.149 不可用

`src/eda.js` 的 `drcCheck` 先试 `checkDetailed()`，取不到再退回 `check(true,false,false)`。
实测只走到后者，返回 `{passed:false, errors:[], warnings:[]}`，看不到任何规则明细。

## 两条路都真实存在

- `docs/live-run-2026-12-21.md` 里的 Board2 产物（12 件 / 59 焊盘 / 49 线 / DRC true）
  是**先直建 PCB、再在界面点一次「应用修改」**得到的，产物齐全。
- `build` 命令走的是**原理图 → importChanges → PCB** 这条路，目前停在 0 器件。

README 里的 A8 / A10 / A11 通过记录对应的是第一条路（含人工点击一步）；
A9 标“部分通过”对应的是第二条路。`docs/build-pipeline-notes.md` 记的就是这个差别。
