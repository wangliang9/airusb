# AirUSB Client（Windows / macOS GUI）

AirUSB 的跨平台桌面客户端，使用 Electron 编写，提供统一的中文图形界面：

- 通过 mDNS（`_usbip._tcp`）自动发现局域网中的 AirUSB 设备，也支持手动输入主机名 / IP（例如 `airusb-37fa90.local`）
- 检测 AirUSB 的 USB/IP 端口（TCP 3240）是否在线，并可一键打开 ESPHome 状态页
- 列出 AirUSB 导出的 USB 设备（Bus ID、VID:PID、厂商/产品描述、接口信息）
- 一键导入 / 断开 USB 设备，并显示已附加设备列表
- 记录命令与操作日志，支持自定义后端可执行文件路径
- 支持 Windows 下「以管理员身份重启」以及 macOS 后端安装引导

## 运行原理与平台后端

AirUSB 固件本身是一个标准 USB/IP 服务端（TCP 3240）。客户端在主机系统上调用对应平台的 USB/IP 客户端完成设备附加：

| 平台 | 后端 | 说明 |
| --- | --- | --- |
| Windows | [usbip-win2](https://github.com/vadimgrn/usbip-win2) | 自动查找 `C:\Program Files\USBip\usbip.exe` 或 `PATH` 中的 `usbip.exe`。附加/断开设备通常需要管理员权限。 |
| macOS | [usbip-macos](https://github.com/karstx/usbip-macos) | macOS 没有内置 USB/IP 客户端。请下载并安装 usbip-macos 的**预签名 `usbip.app`** 到「应用程序」目录，客户端会自动检测 `/Applications/usbip.app/Contents/MacOS/usbip-macos`。 |

> macOS 说明：附加设备使用系统 `IOUSBHostControllerInterface`。预签名 `usbip.app` 带有 Apple 授予的 `com.apple.developer.usb.host-controller-interface` entitlement，可直接在客户端中调用其命令行模式完成附加；客户端通过终止该子进程（SIGTERM）来断开设备。
>
> 如果使用自行编译的 `usbip-macos` 二进制，则需要关闭 SIP 并以 root 身份运行，或自行完成 Apple entitlement 签名。
>
> macOS 限制：等时传输设备（大多数 USB 音频/麦克风/摄像头）不受 `IOUSBHostControllerInterface` 支持；UAS 磁盘只能以普通大容量存储模式工作。

## 使用

1. 按项目根目录 [README](../../README.md) 编译并刷入 AirUSB 固件，让开发板连上 2.4GHz Wi-Fi。
2. Windows：安装 `usbip-win2`。macOS：安装 `usbip.app`（usbip-macos）。
3. 启动客户端（建议 Windows 下以管理员身份运行）：
   - 在输入框中填写 `airusb-xxxxxx.local` 或开发板 IP，点击「连接并刷新」；
   - 或点击「发现设备」，从 mDNS 搜索结果中选择。
4. 在「可导入的 USB 设备」中点击「导入」。成功后设备会出现在「已附加的设备」中，并像本地插入的 USB 设备一样被系统驱动识别。
5. 使用完毕后点击「断开」。

## 开发与构建

需要 Node.js 20+（推荐 24）。

```bash
cd clients/airusb-client
npm install
npm test          # 解析器单元测试
npm start         # 本地运行 GUI
npm run build:win # 在 Windows 上生成 NSIS 安装包到 release/
npm run build:mac -- --arm64   # 在 macOS 上生成 Apple Silicon 安装包
npm run build:mac -- --x64     # 在 macOS 上生成 Intel 安装包
```

macOS 应用未做 Apple 公证（ad-hoc / 未签名）时，首次打开可能需要在「系统设置 → 隐私与安全性」中允许，或执行：

```bash
xattr -cr "/Applications/AirUSB Client.app"
```

### GitHub Actions 自动构建

仓库包含 `.github/workflows/build-clients.yml`，在 push / PR / 手动触发时：

- 运行解析器单元测试
- 在 `windows-latest` 上构建 Windows x64 安装包
- 在 `macos-latest` 上分别构建 macOS arm64 与 x64 的 dmg/zip
- 将安装包作为 Actions Artifacts 上传（`AirUSB-Client-Windows`、`AirUSB-Client-macOS-arm64`、`AirUSB-Client-macOS-x64`）

## 注意

- AirUSB 一次只允许一个设备、一台主机连接，仅支持 2.4GHz Wi-Fi。
- USB/IP 没有认证与加密，请仅在可信网络中使用。
- 本项目沿用根目录的 GPL-3.0 许可证。
