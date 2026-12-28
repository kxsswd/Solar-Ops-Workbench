> **v1.1.1 升级提醒**　使用智慧光伏、WE 计量或锦浪排除项时，请在覆盖安装前阅读[私有平台配置与迁移说明](PRIVATE_PLATFORM_SETUP.md)，先备份并迁移。

# 光伏运维统一工作台（Solar Ops Workbench）

基于 **Tauri v2 + React 19 + TypeScript + Tailwind CSS v4** 构建的多平台光伏电站监控与运维工作台，一套代码托管在 GitHub，自动编译并分发 **Windows 桌面版、Android APK、iOS 免签网页版（PWA）**。

## 多端能力矩阵

| 功能模块 | Windows 桌面版 | Android APK | iOS 免签网页版（PWA） |
| :--- | :---: | :---: | :---: |
| 9 平台运行巡检、电站离线/告警优先排序、逆变器详情 | 支持 | 支持 | 支持 |
| 电站基础台账查询、设备与合同信息、WE 计量底码、合同付款 | 支持 | 支持 | 支持 |
| 电站 Excel 台账导入与一键加密同步至云端 | 支持 | 仅查看同步结果 | 仅查看同步结果 |
| **本地资料库选取文件夹并自动匹配（D01–D28）与原文件直开** | **专属支持** | 仅展示基础资料与齐备度 | 仅展示基础资料与齐备度 |
| 设备本地保存账号密码（公开仓库零硬编码凭据） | 支持 | 支持 | 支持 |

## 快速部署到 GitHub（三端一键产出）

1. **创建公开仓库（Public）** 并上传本压缩包内的全部文件至 `main` 分支。
2. **开启 GitHub Pages（产出 iOS 免签网页版）**：
   - 进入仓库 `Settings → Pages → Build and deployment → Source`，选择 **GitHub Actions**。
   - 推送代码后自动部署，iPhone 用 Safari 打开 `https://<你的用户名>.github.io/<仓库名>/` → 点击底部「分享」→「添加到主屏幕」即可免签全屏使用。
3. **一键编译发布 Windows + Android**：
   - 进入仓库 `Actions → Build & Release Multi-Platform → Run workflow`，填入版本号（如 `v1.0.0`）运行。
   - 完成后在右侧 **Releases** 页面直接下载 `.exe`（Windows）与 `.apk`（Android）。

## 方案 B（混合双模）与隐私加密配置

由于仓库为 Public，所有真实数据在发布前均采用 **PBKDF2 + AES-256-GCM** 端到端加密：

1. **云端定时采集（可选）**：在仓库 `Settings → Secrets and variables → Actions` 新增两个密钥：
   - `SOLAR_CREDENTIALS_JSON`：在软件「设置 → 光伏平台账号密码」录入后点击「一键复制」粘贴即可。
   - `SOLAR_ENCRYPT_PASSPHRASE`：自定义 4 位以上加密口令。
   - 配置后，`.github/workflows/collect-snapshot.yml` 将在每天白天每 15 分钟自动采集并把加密后的 `live-snapshot.enc.json` 推送到 `data` 分支。
2. **三端查看**：在 Windows / Android / iOS 设置页填入 GitHub 用户名、仓库名和相同的「数据加密口令」，点击「拉取最新快照」即可在本地自动解密。
3. **Windows 端 Excel 台账合二为一同步**：
   - 在 Windows 端「电站台账」点击 **导入台账 Excel**（完全兼容原 6 张工作表格式），导入后可点击 **一键同步到手机端**（需在设置中填入本仓库 `Contents: Read and write` 的 GitHub Token）或 **导出加密 JSON** 手动上传至 `data` 分支。
4. **Windows 本地资料库自动匹配**：
   - 在 Windows 端「电站资料」点击 **选取资料库文件夹**，Rust 引擎会按 `ZD-xxx` / 电站简称与 `D01`–`D28` 自动归类匹配全部文件，支持直接调用系统默认软件打开或定位文件夹。

## 后续迁移至自建服务器

未来购买云服务器后，只需将仓库中的 `collector/` 目录部署到服务器并运行 `node local-bridge.mjs`（配合 Nginx/Caddy 开启 HTTPS 与 `SOLAR_API_TOKEN`），然后在三端「设置 → 数据源与同步」切换为 **自建服务器 API** 并填入地址与令牌即可无缝切换，无需重装软件。
