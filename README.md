# 1516截图

整理文档时，可以截下原文或表格，标出要核对的数字，再把图片贴到正在编辑的文档旁。应用使用 Rust 和 Tauri 2，支持 macOS 和 Windows。[查看官网产品页](https://www.1516.cloud/products/snap)

![在展览物料清单中遮盖邮箱、添加核对说明并用箭头指出合计](docs/editor.png)

## 下载安装

从 [GitHub 最新正式版](https://github.com/1516Cloudy/1516CutSreen/releases/latest) 选择安装包。发布说明中提供签名状态和 SHA-256 校验值。

- macOS 13 及以上版本下载 `macOS-universal.dmg` 结尾的文件，支持 Apple 芯片和 Intel。打开磁盘映像，把「1516截图」拖入「应用程序」。
- Windows 10 或 11 的 x64 设备下载 `Windows-x64-setup.exe` 结尾的文件，运行安装程序。缺少 WebView2 运行时的设备需要联网安装该组件。

## 开始使用

1. 点击「区域截图」拖出矩形，或用「窗口截图」点击目标窗口。按 Esc 取消。也可以拖入 PNG、JPEG、WebP 文件，或点击「试用示例」直接练习。
2. 拖动画箭头，切换「文字」后点击图片输入说明，按 Shift + 回车换行。选「打码」后，拖出覆盖敏感信息的实色矩形。可缩放检查遮盖边缘。
3. 用「复制」粘贴进报告，或用「保存」输出 PNG。点「置顶」会在其他窗口上方打开一份独立快照，可拖动、调整大小，也可以同时打开多张。选中贴图后按 Esc 或点击右上角的 × 关闭。
4. 在左侧按名称查找本次截图，点击图片上方的名称可重命名。切换图片会保留各自的标注历史。退出时列表和贴图都会清空，请先保存需要的图片。

| 操作 | macOS | Windows |
| --- | --- | --- |
| 全局框选 | ⇧⌘1 | Ctrl + Shift + 1 |
| 全局截窗口 | ⇧⌘2 | Ctrl + Shift + 2 |
| 箭头、文字、打码 | A、T、M | A、T、M |
| 撤销、重做 | ⌘Z、⇧⌘Z | Ctrl + Z、Ctrl + Shift + Z |
| 打开、复制、保存、置顶 | ⌘O、⌘C、⌘S、⌘P | Ctrl + O、Ctrl + C、Ctrl + S、Ctrl + P |

应用运行时会注册两个全局快捷键。如果按键被占用，仍可点击截图按钮。

- macOS 首次截图需要在「系统设置 → 隐私与安全性」中允许屏幕录制，授权后重新启动应用。开发时系统可能提示给启动应用的终端授权。框选或点击窗口时请松开 Control，避免系统直接把未打码的原图复制到剪贴板。
- Windows 按冻结时的桌面可见内容截取，先把目标窗口放在最前面，以免把遮挡它的内容也截进去。右键也可取消选区。
- 单图上限为 3200 万像素，每边最长 16384 像素。截图时会暂时隐藏编辑器和贴图。

## 隐私与打码

截图和标注在本机处理，应用不会上传图片。macOS 系统截图工具会将 PNG 写入当前用户专用的临时目录，读取后清理。Windows 在内存里截取桌面。应用内可撤销打码，复制、保存、置顶只使用已合成的像素。原文件、先前的贴图和已复制的图片不会随编辑更新。分享前请检查打码范围并重新导出。

## 从源码运行

安装 Git 和 Rust 1.85.1 或更新的稳定版。macOS 13 或更新版本需要 Xcode 命令行工具。Windows 10/11 x64 需要 Visual Studio 的「使用 C++ 的桌面开发」工具、Windows SDK、MSVC 版 Rust 和 WebView2 运行时。

```sh
git clone https://github.com/1516Cloudy/1516CutSreen.git
cd 1516CutSreen
cargo run --locked
```

网页界面随程序编译，无需单独启动前端服务。`cargo build --release --locked` 在 `target/release` 生成可执行文件。要打包桌面应用，安装 Node.js 22 或更新版本，在对应平台执行以下命令。

```sh
# macOS，产物在 target/release/bundle/macos/
npx --yes --package=@tauri-apps/cli@2.13.1 tauri build --bundles app -- --locked

# Windows，产物在 target/release/bundle/nsis/
npx.cmd --yes --package=@tauri-apps/cli@2.13.1 tauri build --bundles nsis -- --locked
```

## 验证

```sh
cargo fmt --check
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
node --test tests/editor.test.mjs
```

可选的界面测试在两个浏览器引擎中读取本地界面，模拟 Tauri 的截图和输出接口，验证标注、打码像素、切换、保存与贴图。测试不会读取真实桌面或改写剪贴板。

```sh
npm install --no-save --package-lock=false playwright@1.62.1
npx playwright install chromium webkit
node tests/ui-smoke.cjs
```

手动检查时，打开一张不含隐私信息的文档，分别用两个全局快捷键截取同一处内容，核对取消截图后列表不变。打码、保存并重新打开 PNG，确认文字已遮住。将贴图拖到文档旁，再切换应用确认置顶效果。

系统截图代码在 `src/capture/`，导出在 `src/outputs.rs`，画布与标注历史在 `ui/editor.js`。应用图标沿用 1516.cloud 工作室的截图产品插画。
