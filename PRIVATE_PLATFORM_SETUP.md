# v1.1.1 私有平台配置与升级

**覆盖安装前请先迁移配置。** 智慧光伏登录地址、WE 站点和电表标识、锦浪电站排除项仅保存在各自设备上。请勿把配置文件、台账、会话或账号放进 Git 仓库或公开附件。没有 WE 配置时会提示缺少配置，保留已有底码历史。

## Windows 从旧版升级

1. 退出工作台。备份当前安装目录、`%APPDATA%\com.solarops.workbench` 和 `%LOCALAPPDATA%\com.solarops.workbench`。备份包含敏感信息，请保存在受保护的本机目录。
2. 解压 v1.1.1 的源码包，在包含 `scripts` 文件夹的项目根目录打开 PowerShell。以下命令读取当前用户的旧版安装目录，使用旧版内置 Node 进行迁移。仅当你确认这是本人安装的可信原版时执行。工具只读两个采集脚本，已有配置不一致时会停止。

```powershell
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\光伏运维工作台'
$old = (Get-ItemProperty -LiteralPath $key).InstallLocation.Trim('"')
& (Join-Path $old 'resources\node\node.exe') .\scripts\migrate-platforms.mjs $old
if ($LASTEXITCODE -ne 0) { throw "请核对旧版路径，暂勿覆盖安装" }
```

3. 确认显示迁移成功或配置一致，再运行新安装包。若已经升级，请把上方的 `$old` 设为旧版程序备份目录，重新执行迁移并重启客户端。
4. 原账号保存在原目录。首次测试时请核对台账和历史记录，在工作台输入图形验证码。后台自动采集要求工作台保持运行、电脑不休眠。需要人工验证的平台需单独更新。

## 新设备或手动配置

Windows 在 `%APPDATA%\com.solarops.workbench\collector-data\data\platforms.local.json` 读取配置。独立采集服务读取 `SOLAR_DATA_DIR` 下的 `data/platforms.local.json`。只使用你确认过的官方地址。HTTP 存在明文传输风险，优先使用平台正式支持的 HTTPS 入口。

以下是合成示例，地址和标识无实际业务用途。未使用的字段可以省略。所有 ID 必须使用字符串以保留精度。每个站点的电表 ID 不能重复。排除项按站名中的文字匹配。

```json
{
  "zhihuiUrl": "https://example.invalid/",
  "weStations": [
    {
      "id": "01",
      "name": "示例站",
      "points": [
        { "name": "示例表", "deviceName": "模拟设备", "id": "001" }
      ]
    }
  ],
  "ginlongExclude": ["示例排除项"]
}
```

Android 在「账号与本地设置」中选择导入本机配置，核对界面显示的登录目标后再确认。导入会替换该设备先前的平台参数。配置文件只应通过可信方式传输，不要写入账号或密码。导入后可在相应平台开启内置浏览器直采。锦浪排除项由 Windows 采集服务使用。
