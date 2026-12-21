# 参赛执行清单 · 嘉立创EDA AI 驱动硬件开发工具生态热身赛

> 本清单按赛事官方页面（oshwhub.com/activities/ai-hardware-tool-ecosystem）逐条拆解，
> 标注**已完成 / 仍需人手做的部分**。最后更新：2026-12-22。

## 零、赛事硬约束

| 项 | 内容 | 状态 |
| --- | --- | --- |
| 赛事全名 | AI 驱动硬件开发，工具生态热身赛 | — |
| 报名与提交窗口 | **2026-12-03 → 2027-02-12** | 在窗口内 |
| 一人一项目 | 只能报名一次、一个项目、一个赛道 | 已按工具生态赛道提交 |
| 赛道 | ①工具生态（EDA 插件 / CLI·SDK·MCP / CI 脚本）②AI Agent | **工具生态赛道** |
| 强制话题 | README 与演示视频简介都必须含 `#嘉立创EDA AI生态热身赛` | 已在 README 第 3 行、Release 简介、视频页脚 |
| 硬门槛 | 装并打开嘉立创EDA专业版桌面客户端，用 AI Agent 跑通练习 | 已满足：`lceda-pro` v3.2.149 运行中，bridge 49620 连通 |

## 一、作品提交三件套对照

### 01 开源交付 —— GitHub 公开仓库

公开仓库：<https://github.com/klein519/wish2pcb>

| 官方要求 | 状态 | 位置 |
| --- | --- | --- |
| 公开源码与开发记录 | ✅ | 仓库根目录 `src/`、`cases/`、`docs/` |
| 中文 README | ✅ | `README.md`（含话题标签、截图、快速开始、验收表） |
| 目标验收表 | ✅ | `README.md` 一、A1–A14；详版 `docs/acceptance.md` |
| 真实、连续的 Commit / PR | ✅ | 从 2026-11-29 起连续提交，最新 `git log` 可查 |
| 至少 3 个可运行测试案例 | ✅ | `cases/case1-555-breath` / `case2-usb-led-strip` / `case3-ldo-power` |
| README 写明安装、运行命令、案例预期 | ✅ | `README.md`「三分钟复现」与案例表 |
| 复现说明 | ✅ | `docs/acceptance.md` 末尾一次性复验脚本 |

### 02 功能演示视频

Release 页：<https://github.com/klein519/wish2pcb/releases/tag/v0.1.0-demo>
（视频 2 分 39 秒，1080p，中文旁白 + 真实终端录屏 + EDA 画面）

| 官方要求 | 状态 | 视频里对应内容 |
| --- | --- | --- |
| 使用场景：目标用户 / 场景 / 解决的问题 | ✅ | 开头 20 秒 |
| 操作演示：真实输入、过程、可核验结果 | ✅ | 终端跑 `spec`、`npm test`；原理图与 PCB 实机画面 |
| 条件变化或异常处理 | ✅ | `importChanges` 返回 true 但 0 件 → PCB 直建；`autoLayout` 缺失 → fallback |
| 完成情况：功能 / 限制 / 复现方法 | ✅ | 13 项通过 / 1 项部分通过，限制逐条照说 |
| 不要求露脸或专业剪辑 | — | 无露脸，录屏 + 旁白 |
| 视频简介含话题标签 | ✅ | Release 简介含 `#嘉立创EDA AI生态热身赛` |

### 03 统一话题

- README 第 3 行：`#嘉立创EDA AI生态热身赛`
- Release 简介：同款话题
- 视频内页脚与旁白：同款话题

## 二、本次真机实证（两份 run-log）

| 记录 | 日期 | 内容 |
| --- | --- | --- |
| `docs/run-log-2026-12-13.md` | 2026-12-13 | 首跑：10 器件 / 33 段导线 / 47 图元；三个坑（importChanges 不落件、autoLayout 缺失、Netlist Error） |
| `docs/live-run-2026-12-21.md` | 2026-12-21 | 复跑：12 器件 / 38 导线对象 / 12 网络；PCB 12 封装 / 59 焊盘 / 49 线；DRC 在界面点一次「应用修改」后通过 |
| `docs/build-pipeline-notes.md` | 2026-12-22 | `build` 全链路：修掉板卡选择与网络解析；三案例都能跑到导出；新板 DRC 仍报 1 条 Netlist Error |

最新实测（2026-12-22）：

| 项 | 数值 |
| --- | --- |
| 离线测试 | `npm test` → 13 项全过（8 项解析/契约 + 5 项网络表解析） |
| `build` case1 | 12 封装 / 20 焊盘赋网 / 7 网络 / 板框 4 段；Gerber 14637 B、BOM 7324 B、坐标 5438 B |
| `build` case2 | 7 封装 / 11 焊盘赋网 / 4 网络；Gerber 10899 B、BOM 7031 B |
| `build` case3 | 5 封装 / 4 焊盘赋网 / 2 网络；Gerber 9971 B、BOM 6969 B |
| `verify` | 5/5 通过（文档类型、DRC、Gerber、BOM、坐标） |
| DRC（Board2） | `pcb_Drc.check()` → true，面板「全部 (0)」 |
| DRC（新板直建） | false，1 条 `Netlist Error / Import Changes`，需界面点一次「应用修改」 |

## 三、还没做完的三件事（照实写进 README）

1. **新板直建后的网表登记仍需人工点一次** —— 在 EDA 网表导入面板点「应用修改」后
   `pcb_Drc.check()` 才返回 true；点完会出现重复器件（12 → 24），自动去重没做。
2. **`autoLayout` / `autoRouting` 在 v3.2.149 未暴露** —— 探测后 fallback，PCB 上没有布铜线。
3. **PDF 导出首次偶发超时** —— 单独重试可成功（122178 B）。

## 四、若被审核退回，可改的那一处

提交表单里的「立项目标完成情况简述」当时填的是 1792 字版本（数字为 2026-12-21 复跑），
仓库里 `docs/submission-summary.txt` 已更新到 1977 字版本（含坐标导出、13 项测试）。
作品处于「审核中」时表单不可编辑；若被退回重提，直接用 txt 里的最新版本替换即可。
