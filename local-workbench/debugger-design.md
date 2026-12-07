# 插件调试与单 Phase 试跑

对照版本：官方 TofuPilot CLI / Studio 2.17.14（cec6000）。验证在云电脑用模拟插件完成，未连接真实设备。以下本地功能已接入 Web 编排端。

## 插件调试

官方 Studio 中先选插件，再点顶部 Run，右侧进入调试面板。构造配置可以临时覆盖；连接、方法参数、调用结果与用时、日志、断开都在同一个面板。用模拟电源实际连接、调用测量、断开，原 YAML 没变。CLI 验证同一连接内 `read → set_value → read` 从 2.5 读到 4.7；缺少必填参数时拒绝调用。列出方法没有实例化这个测试插件。

本地版直接复用 Rust 引擎：

- `procedure::introspect::introspect_plug_methods` 获取方法签名；优先静态预览，运行时探测需显式操作，因为导入 Python 模块可能执行模块级代码。
- `PlugDefinition::to_resolved_config_json` 生成配置；`ResourceManager::start_manual_plug`、`call_plug_method`、`stop_manual_plug` 管理一次持久会话。不要每次调用都新建实例。
- 只接收 YAML 已声明的插件键、已列出的公开方法与结构化参数。禁止任意文件、端口和脚本入口。编排端调试会话与整套运行/单步试跑互斥；仅编排端提供入口。
- 显示请求参数、返回值、用时、报错和调用历史。超时/停止等待不等于物理动作已撤销。断开时区分进程已退出、已确认清理及清理未确认；不能只凭服务关闭就显示安全释放。模拟测试中，普通 `close()` 未被自动调用，而 `__del__` 收到清理回调。
- 验收：连续调用保留状态，错误后可继续，断开重连状态重置，调试和运行互斥，异常清理不会被误报，操作员部署无调试入口。

## 单 Phase 试跑

官方 Studio：选中 main 中的步骤 → Run → Preview → Run this phase。完成页把 Run phase again 和 Next unit 分开，后者会另启整套流程。官方 CLI 用 `tofupilot run ./procedure.yaml --phase KEY`。模拟工程轨迹：`setup → baseline → target(读取 baseline 测量) → teardown`，无关 main phase 未执行。以 setup 项为目标被拒绝；只有同名必填参数、没有依赖声明时，官方 CLI 拒绝启动并提示加 `depends_on`。

本地版复用 `Orchestrator::submit_procedure(..., only_phases)`。当前启动器在全量测试时保留空列表，在调试时仅传已确认的 Main 步骤键。优先从 `partial_main_phase_set` 生成预览：明确主目标、显式传递依赖、启用的 setup/teardown 和工位。不要为了字面“只跑一行”跳过设备准备和安全收尾。不可把同名 Python 参数当作隐式依赖。现有引擎部分试跑时会缩小实际使用的插件范围，但探测失败可能回退到启动所有插件，不能在 UI 上未加判断就承诺只开一个设备。

建议界面：目标步骤右侧加“试跑此步骤”，预览执行范围和选择工位，再开始。运行中复用执行流，显示提示、日志、测量、限值和步骤结果；报告标明调试，不当成正式整机 PASS。停止或失败也要验证收尾。首轮用模拟插件覆盖传递依赖、跳过无关步骤、结果注入、无效目标、多工位、多次试跑和停止收尾。
