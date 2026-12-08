# Studio Offline 本地网页版

这条分支从 `main` 独立建立。引擎使用 TofuPilot 开源 Rust 框架的 YAML 解析、依赖编排、执行和 Plug 服务，网页只跟本机的专用进程通信。既不带官方完整 CLI，也不使用已弃用的 `local-test-workbench` 分支或其可执行文件。

## 从源码启动（Windows、Linux、macOS）

需要 Rust、Python 3.11+ 和浏览器。从仓库根目录执行：

```text
cargo build --locked --release --bin studio-offline-engine
python -m pip install -r studio-offline/requirements.txt
python studio-offline/server.py
```

部分 Linux/macOS 机器把 `python` 换成 `python3`，建议在 Python venv 安装编辑器依赖。浏览器打开后只用本机地址。准备依赖需要联网，运行模拟程序不需要。用 `--no-open` 只打印本机地址。关闭前先结束正在跑的测试、断开插件，再按 Ctrl+C。

打开其他项目：`python studio-offline/server.py 路径/procedure.yaml --python 路径到项目的Python`。只打开可信的测试程序；插件调试及执行会加载项目的 Python 代码。

## 已包含的能力

- 右上角中英文切换；同页查看 Setup、Main、Teardown 和 Plug。
- 主流程单阶段试跑由上游引擎保留 Setup、Teardown 和依赖；支持整套运行、结果和本地 NDJSON 报告。
- 数字限值编辑、步骤上下移动、YAML 源码编辑，先用上游解析器验证，确认文件未被其他程序改过才写回。嵌套阶段在检查器中只读。
- 插件构造及调用参数可以用 JSON 传入。连接、调用、断开都走引擎的本地 Plug 服务。调试期间不占用同一项目的运行会话。
- 不含登录、云部署、Dashboard 客户端、结果上传或遥测。编译按源码嵌入改过的 Python worker 和 Plug 服务，不加载可执行文件旁边的替代 worker。浏览器不加载第三方资源，HTTP 服务固定只绑定回环地址。测试脚本仍可访问其仪器或网络，不是沙箱。

这是独立本地 UI 的预览，不是官方 Studio 二进制，也没有声称与原版逐项对等。完整控件、嵌套流程图形化编辑、真实治具和 Windows/macOS 实机还需验证。源代码及构建入口在本分支，没有发布安装包。

## 回归测试

有 Chromium 和 Python Playwright 时：

```text
python studio-offline/smoke_browser.py --engine target/release/studio-offline-engine
```

Windows 用完整的 `.exe` 路径。测试覆盖中文界面、单步 PASS、改限值后整套 FAIL、带参数插件、报告落盘、拒绝外网请求和缺省云端路由；用模拟电源，不触发真实硬件。
