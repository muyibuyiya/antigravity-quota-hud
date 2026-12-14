<div align="center">

<img src="./assets/logo.svg" alt="Quota HUD Logo" width="84" height="84" />

# Quota HUD

**Antigravity 2.0 实时额度、Token 与缓存命中监控插件**

[English](./README.md) | 简体中文

[![License: MIT](https://img.shields.io/badge/License-MIT-38bdf8.svg)](./LICENSE)
[![零外部依赖](https://img.shields.io/badge/依赖-零外部依赖-10b981.svg)](#架构与隐私安全)
[![Antigravity 2.0](https://img.shields.io/badge/Antigravity-2.0%20插件-6366f1.svg)](#安装方式)

</div>

---

**Quota HUD** 是一款专为 **Antigravity 2.0（AGY）** 打造的轻量级、零外部依赖实时监控插件。它常驻右侧辅助面板（Aux Pane），支持实时查看各模型组剩余额度、消耗速率、趋势图、当前会话与今日 Token 用量及缓存命中率，并提供一键开关的 **Windows 右下角置顶迷你悬浮窗**。

## 核心特性

- **实时额度与按秒倒计时**
  - 直接通过 Antigravity 本地 `language_server` 回环 RPC（`RetrieveUserQuotaSummary`、`GetUserStatus`）读取 5 小时与每周剩余额度。
  - 前端按秒跳动显示距离下次重置的倒计时。
- **标签页标题实时同步**
  - 自动将 Gemini 5 小时与每周剩余百分比同步显示在右侧面板标签页标题上（如 `Quota 91%·87%`），切换到其他标签页时也能一眼瞄到。
- **消耗增量、速率、ETA 与微型趋势图**
  - 在本地轻量记录历史采样点，展示较上次变动、本次会话累计消耗、近期消耗速率（`约 -X%/时`）、早于重置时的预计耗尽预警（ETA），以及内联 SVG 趋势折线图（Sparkline）。
- **Token、缓存命中率与估算速度统计**
  - 解析 Antigravity 本地对话日志（`transcript.jsonl`），实时展示：
    - **当前会话**：累计 Token、输出 Token、缓存命中率（含进度条）、当前上下文体积与对话轮数。
    - **最近一轮**：所用模型、输出量、缓存命中率与端到端估算速度（`~tok/s`）。
    - **今日汇总**：当天所有活跃会话的累计 Token、总输出与平均缓存命中率。
- **一键开关 Windows 右下角迷你悬浮窗 & 双环悬浮球（可选）**
  - 点击面板右上角 **「悬浮窗」** 按钮，即可在屏幕右下角呼出圆角半透明置顶小窗（可自由拖拽，随 Sidecar 退出自动清理）。
  - 支持在 **完整浮窗** 与 **双圆环悬浮球** 之间一键切换：收纳为小球后，外环显示 5 小时额度、内环显示每周额度、圆心显示 5 小时百分比；鼠标悬停自动展开查看完整详情与 Token/缓存/速度，移开自动缩回，点图钉或单击小球即可固定回完整浮窗。
- **桌面通知与个性化设置**
  - 支持自定义黄/红预警阈值、按模型组勾选显示或隐藏、自定义轮询间隔（15s / 30s / 60s / 暂停）、紧凑模式、低额度桌面预警（带防打扰冷却）以及额度重置回满提醒。
- **内置多语言（`自动` / `简体中文` / `English`）**
  - 面板、Windows 悬浮窗与桌面通知均支持即时无刷新切换语言。

## 安装方式

Antigravity 2.0 会自动从 `~/.gemini/config/plugins/<plugin-name>/` 发现全局插件（注意：AGY 扫描器会跳过符号链接与目录联接，请使用实体目录拷贝或 `git clone`）。

### Windows（PowerShell）

```powershell
git clone https://github.com/muyibuyiya/antigravity-quota-hud.git "$env:USERPROFILE\.gemini\config\plugins\quota-hud"
```

### macOS / Linux

```bash
git clone https://github.com/muyibuyiya/antigravity-quota-hud.git ~/.gemini/config/plugins/quota-hud
```

### 在 Antigravity 2.0 中启用

1. 打开 Antigravity 2.0 的 **Customizations（自定义）** 页面，启用 **Quota HUD**。
2. 在右侧辅助面板（`+` 菜单或 Sidecar 视图）中打开 **Quota HUD**。
3. *（Windows 用户）* 点击面板右上角 **「悬浮窗」** 即可按需开启右下角置顶迷你小窗。

## 架构与隐私安全

- **零外部依赖**：后端仅使用 Node.js 内置模块与 AGY 自带的 `sidecar_sdk`，Windows 悬浮窗基于系统自带 WPF，无需 `npm install`。
- **100% 本地运行**：仅通过本地回环地址（`127.0.0.1` / `localhost`）调用宿主提供的 `language_server` 接口，并只读解析 `~/.gemini/antigravity/brain/` 下的本地日志。
- **无云端上报、不触碰凭证**：不发起任何外部网络请求，不读取或保存任何 OAuth 凭证；本地仅在 `ANTIGRAVITY_EXECUTABLE_DATA_DIR` 下保存你的界面偏好与匿名百分比采样点。

## 目录结构

```text
quota-hud/
├── plugin.json                        # AGY 插件清单
├── assets/logo.svg                    # 插件图标
├── sidecars/quota-hud/
│   ├── sidecar.json                   # Sidecar 右侧面板入口配置
│   ├── main.mjs                       # HTTP 服务、RPC 客户端与主控逻辑
│   ├── telemetry.mjs                  # 本地 transcript.jsonl Token/缓存解析器
│   ├── history.mjs                    # 设置持久化、速率计算与趋势图数据
│   ├── notifier.mjs                   # Windows 原生桌面通知（多语言）
│   ├── overlay.mjs                    # 悬浮窗进程生命周期管理
│   ├── overlay-win.ps1                # Windows WPF 置顶迷你悬浮窗
│   └── public/
│       ├── index.html
│       ├── styles.css
│       ├── i18n.js                    # 中英文多语言词典
│       └── app.js
├── README.md                          # 英文文档
├── README.zh-CN.md                    # 中文文档
└── LICENSE                            # MIT 开源协议
```

## 开源协议

[MIT](./LICENSE)
