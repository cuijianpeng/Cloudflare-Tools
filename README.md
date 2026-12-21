# Cloudflare-Tools

用于获取与优选 Cloudflare 免费代理节点的工具集合，包含跨平台桌面端应用 **WARP Node Scanner**（`warp-gui/`）以及 Windows / macOS 命令行一键脚本（`script/`）。

🌐 **在线主页（GitHub Pages）：** [https://cuijianpeng.github.io/Cloudflare-Tools/](https://cuijianpeng.github.io/Cloudflare-Tools/)  
📺 **视频教程：** [YouTube - 阿尔忒弥斯实验室](https://youtu.be/orRbGeCv9-Y)

---

## 目录结构

```text
Cloudflare-Tools/
├── warp-gui/                     # 跨平台桌面端 WARP Node Scanner（Tauri 2 + React + TypeScript）
├── script/                       # 命令行一键优选脚本
│   ├── windows.bat               # Windows 一键脚本
│   └── Warp_MASQUE_Endpoint_macOS.sh  # macOS（Intel / Apple Silicon）一键脚本
├── docs/                         # GitHub Pages 静态主页
├── .github/workflows/            # 自动构建多平台客户端 & 部署 GitHub Pages
└── CFNext-混淆Pages版.zip         # Cloudflare Pages 混淆版部署包
```

---

## 方式一：桌面端 WARP Node Scanner（推荐）

基于 **Tauri 2 + React + Vite** 构建的图形界面工具，无需手动敲命令。

### 主要功能

- **账号模式**：支持 `普通 WARP`（自动匿名注册）与 `Zero Trust`（团队名一键登录窗口绑定，或手动粘贴 Token）。
- **连接协议**：支持 `自动回退`、`MASQUE (QUIC)`、`AWG`、`WireGuard`，下拉框一键切换。
- **扫描参数**：支持自定义注册代理（留空自动读取）、预设档位选择**抽样数量 (`-n`)** 与**导出数量**。
- **结果可视化**：展示最低延迟、可用节点数、当前协议、最优机房/识别地区、实时测速进度与日志。
- **一键导出**：自动生成 `warp-multi.yaml`，支持一键复制单节点 IP 或完整 Mihomo YAML 配置。
- **外观体验**：内置浅色 / 深色主题切换并自动记忆偏好。

### 下载与构建

项目已配置 GitHub Actions 自动构建以下平台安装包：

| 平台 | 构建目标 | 产物格式 |
| --- | --- | --- |
| Windows | `windows-x64` | `.exe` / `.msi` |
| macOS (Apple Silicon) | `macos-arm64` | `.dmg` |
| macOS (Intel) | `macos-x64` | `.dmg` |
| Linux | `linux-x64` | `.AppImage` / `.deb` |

- 前往 [GitHub Actions · Build WARP Node Scanner](https://github.com/cuijianpeng/Cloudflare-Tools/actions/workflows/build-warp-gui.yml) 下载最新构建产物（Artifacts）。
- 推送 `v*` 标签或手动触发 `workflow_dispatch` 即可自动构建。

### 本地开发

```bash
cd warp-gui
npm ci
npm run dev          # 仅预览前端界面
npx tauri dev        # 启动 Tauri 桌面端开发模式
npx tauri build      # 构建当前平台安装包
```

---

## 方式二：命令行一键脚本

如果你更喜欢轻量脚本，可以直接使用 `script/` 目录下的脚本，运行完成后会在同目录生成 `warp-multi.yaml`，直接导入 Clash / Mihomo 兼容客户端即可。

### Windows

1. 下载 [`script/windows.bat`](script/windows.bat)；
2. 新建一个**纯英文名称**的文件夹（避免中文路径兼容性问题）；
3. 将 `windows.bat` 放入该文件夹并双击运行；
4. 运行完成后，在同目录获取 `warp-multi.yaml`。

### macOS

支持 **Intel（x86_64）** 和 **Apple Silicon（arm64，M1/M2/M3/M4 等）**，脚本会自动检测 CPU 架构并下载对应的 `warpscout`。

1. 下载 [`script/Warp_MASQUE_Endpoint_macOS.sh`](script/Warp_MASQUE_Endpoint_macOS.sh)；
2. 新建一个**纯英文名称**的文件夹并放入脚本；
3. 右键文件夹选择“在终端打开”，执行：

```bash
chmod +x ./Warp_MASQUE_Endpoint_macOS.sh
./Warp_MASQUE_Endpoint_macOS.sh
```

4. 运行完成后，在同目录获取 `warp-multi.yaml`。

---

## 其他资源

- `CFNext-混淆Pages版.zip`：仓库根目录附带的 Cloudflare Pages 混淆版部署包。

---

## 开启 GitHub Pages 说明

仓库已包含 [`docs/index.html`](docs/index.html) 与自动部署工作流 [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml)。

首次启用只需在 GitHub 仓库页面设置一次：

1. 打开仓库 **Settings → Pages**；
2. **Build and deployment → Source** 选择 **`GitHub Actions`**；
3. 推送 `main` 分支（或到 **Actions → Deploy GitHub Pages** 手动点击 `Run workflow`），完成后即可访问：
   [https://cuijianpeng.github.io/Cloudflare-Tools/](https://cuijianpeng.github.io/Cloudflare-Tools/)

---

## 特别鸣谢

本工具的核心节点扫描与注册能力基于以下开源项目：

- [warpscout](https://github.com/vernette/warpscout)

感谢 `warpscout` 项目的开发者和贡献者。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
