# WARP Node Scanner

跨平台 Cloudflare WARP 节点优选桌面端工具，基于 **Tauri 2 + React + TypeScript** 构建。

🌐 **项目主页：** [https://cuijianpeng.github.io/Cloudflare-Tools/](https://cuijianpeng.github.io/Cloudflare-Tools/)

---

## 功能特性

- **账号模式**：下拉切换 `普通 WARP`（自动匿名注册）与 `Zero Trust`（支持输入团队名一键登录绑定，或手动粘贴 Token）。
- **连接协议**：下拉切换 `自动回退`、`MASQUE (QUIC)`、`AWG`、`WireGuard`。
- **扫描参数**：支持自定义注册代理（留空自动读取），下拉预设档位选择**抽样 (`-n`)**（`3 / 5 / 10 / 15 / 20 / 30 / 50`）与**导出数量**（`4 / 6 / 8 / 12 / 16`）。
- **可视化结果**：展示最低延迟、可用节点数、当前协议、最优机房/识别地区、实时测速进度条与日志。
- **一键导出**：自动生成 `warp-multi.yaml`，支持一键复制单节点 IP 或完整 Mihomo / Clash YAML 配置。
- **外观体验**：内置浅色 / 深色主题切换并自动记忆偏好。

---

## 下载安装

前往 [GitHub Actions · Build WARP Node Scanner](https://github.com/cuijianpeng/Cloudflare-Tools/actions/workflows/build-warp-gui.yml) 下载最新构建产物（Artifacts）：

| 平台 | 构建目标 | 产物格式 |
| --- | --- | --- |
| Windows | `windows-x64` | `.exe` / `.msi` |
| macOS (Apple Silicon) | `macos-arm64` | `.dmg` |
| macOS (Intel) | `macos-x64` | `.dmg` |
| Linux | `linux-x64` | `.AppImage` / `.deb` |

### macOS 提示“已损坏，无法打开”怎么办？

由于免费开源构建未配置付费 Apple Developer 签名与公证，浏览器下载的 `.app` 会被 macOS 加上 `com.apple.quarantine` 隔离属性。将 `WARP Node Scanner.app` 拖入「应用程序」后，在终端执行一次以下命令即可正常打开：

```bash
xattr -cr "/Applications/WARP Node Scanner.app"
```

---

## 本地开发

```bash
cd warp-gui
npm ci
npm run dev          # 仅预览前端界面
npx tauri dev        # 启动 Tauri 桌面端开发模式
npx tauri build      # 构建当前平台安装包
```

---

## GitHub Pages

静态主页位于 [`docs/index.html`](docs/index.html)，由 [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) 自动部署。

首次启用只需在仓库 **Settings → Pages → Build and deployment → Source** 中选择 **`GitHub Actions`**。

---

## 致谢与协议

- 核心节点扫描与注册能力基于 [warpscout](https://github.com/vernette/warpscout)。
- 本项目基于 [MIT License](LICENSE) 开源。
