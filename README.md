# CodeGuide

CodeGuide 是一个在 VS Code 里播放交互式代码导览的扩展。它读取 `*.walk.yaml` / `*.walk.yml` 文件，在原生代码编辑器中定位并高亮讲解范围，同时在右侧打开讲解面板。每一步可以包含正文、优先级或事实卡片、“为什么”说明和默认折叠的理解检查题。

第一版专注于**读取和播放导览**。录制器、GitHub MR 模式、AI 生成和评论线程不在当前版本范围内。

## 效果演示

![CodeGuide HTML 原型交互演示](media/demo.gif)

上面的循环 GIF 由 `outputs/codeguide-mockup.html` 的实际交互画面录制：从第 2 步的蓝、青绿、琥珀三类高亮开始，依次演示悬浮摘要、悬浮大纲、跳转到校验步骤、展开理解检查题，以及继续切换到下游消费者步骤。

## 安装 VSIX

仓库中已经构建好可安装包：

```text
outputs/codeguide-0.1.0.vsix
```

在 VS Code 中安装：

1. 打开扩展视图（`Cmd+Shift+X` / `Ctrl+Shift+X`）。
2. 点击扩展视图右上角的 `...`，选择 **Install from VSIX...**。
3. 选择 `outputs/codeguide-0.1.0.vsix`，按提示重新加载窗口。

也可以从命令行安装：

```bash
code --install-extension outputs/codeguide-0.1.0.vsix
```

安装后，Activity Bar 会出现 **CodeGuide** 图标。

## 打开演示项目

演示工作区位于 `examples/config-pipeline/`，包含一份五步导览以及它引用的全部源码和测试文件：

```text
examples/config-pipeline/
├── config.walk.yaml
├── src/
│   ├── cli.ts
│   ├── server.ts
│   ├── database.ts
│   ├── http/server.ts
│   └── config/
│       ├── loader.ts
│       └── schema.ts
└── tests/config.test.ts
```

在 VS Code 中打开 `examples/config-pipeline` 这个文件夹，点击 Activity Bar 的 CodeGuide 图标，再点击“配置是怎样生效的”即可开始。第 2 步“先看清配置的合并顺序”会同时展示蓝、青绿、琥珀三类原生高亮、右侧讲解、优先级链路和检查题。

## 使用 Skill 生成导览文件

仓库内置可复用的 Codex Skill `codeguide-walk-author`，源码位于 `skills/codeguide-walk-author/`。它分析真实源码、设计教学顺序并生成可以被 CodeGuide 直接播放的 `*.walk.yaml`，不会修改被讲解项目的业务源码。

### 安装或更新 Skill

从仓库安装到用户级 Skill 目录：

```bash
mkdir -p ~/.codex/skills
cp -R skills/codeguide-walk-author ~/.codex/skills/
```

也可以解压 Release 中的 `codeguide-walk-author.zip` 到 `~/.codex/skills/`。安装后，在 Codex 中通过 `$codeguide-walk-author` 调用。

### 生成一个新的导览

在目标仓库中打开 Codex，说明要讲解的模块、调用链、目标读者和期望输出位置。例如：

```text
使用 $codeguide-walk-author 分析 src/config 下的配置加载链路，
为第一次接触项目的新人生成一份 5 步左右的 CodeGuide 导览，
输出到 docs/config-loading.walk.yaml。要求解释默认值、优先级、校验边界和测试。
```

也可以只描述学习目标：

```text
使用 $codeguide-walk-author 为这个仓库的请求处理主链路生成代码阅读路线，
重点讲清入口、状态变化、错误处理和最终输出，写入项目根目录的 request-flow.walk.yaml。
```

Skill 会按以下过程工作：

1. 确认工作区根目录、讲解范围和输出文件，未指定时选择最有价值的入口和合理默认值。
2. 阅读真实定义、调用点、类型、配置和相关测试，只引用实际存在的文件、符号与行为。
3. 设计“建立地图 → 跟随数据或控制流 → 理解关键决策 → 观察结果 → 用测试或调用点验证”的教学顺序。
4. 为每个重点选择 `file + symbol + text` 锚点，填写 `label`、`note`、正文、图示、原因卡片和理解检查题。
5. 运行离线校验器，修正缺失文件、错误符号、文本不匹配或歧义后交付导览文件。

### 更新已有导览

代码重构后，可以让 Skill 更新现有导览而不是重新编写：

```text
使用 $codeguide-walk-author 检查 docs/config-loading.walk.yaml。
loadConfig 已经拆分，请根据当前真实源码更新失效锚点和讲解，保留仍然正确的步骤与格式。
```

### 离线校验生成的导览

Skill 自带无需联网、无需安装依赖的 Node.js 18+ 校验器。在目标工作区根目录执行：

```bash
node ~/.codex/skills/codeguide-walk-author/scripts/validate-walk.cjs path/to/tour.walk.yaml --root .
```

在本仓库直接使用时：

```bash
node skills/codeguide-walk-author/scripts/validate-walk.cjs examples/config-pipeline/config.walk.yaml --root examples/config-pipeline
```

校验器会检查 v0.1.0 严格字段、枚举和重复 ID，检查工作区内文件引用与路径逃逸，按 CodeGuide 的空白归一化规则检查 `at.text` 在整份文件中唯一，并在能解析 TypeScript 包时核对片段是否位于目标符号范围。其他语言可通过 `--symbols` 提供符号范围；无法离线确认的符号会报告警告，需要在编辑器或实际 CodeGuide 播放中确认。

Skill 的完整指令见 `skills/codeguide-walk-author/SKILL.md`，字段与定位规则参考见 `skills/codeguide-walk-author/references/walk-format.md`，最小模板见 `skills/codeguide-walk-author/assets/tour-template.walk.yaml`。

## F5 调试

1. 在 VS Code 中打开本仓库根目录。
2. 执行 `npm install`。
3. 按 `F5`，选择 **Run CodeGuide Extension**。
4. 调试配置会先执行 `npm run build`，然后启动 Extension Development Host 并直接打开 `examples/config-pipeline`。

也可以在终端手动启动：

```bash
code --extensionDevelopmentPath="$PWD" examples/config-pipeline
```

## 构建、测试与打包

需要 Node.js 20 或更高版本。

```bash
npm install
npm run typecheck   # TypeScript 严格模式检查
npm test            # Vitest：解析、定位、安全渲染和演示项目测试
npm run build       # esbuild 打包扩展宿主与 Webview 到 dist/
npm run watch       # 监听源码变化并重建
npm run package     # 检查、测试、构建并生成 VSIX
```

扩展宿主入口是 `dist/extension.js`，Webview 脚本与样式是 `dist/webview.js`、`dist/webview.css`。运行时不访问 CDN，也不依赖工作区中的 `node_modules`。

## 使用导览

- Activity Bar 的 **CodeGuide** 视图列出工作区内所有 `*.walk.yaml` 和 `*.walk.yml`，显示标题、步骤数、预计时长以及未开始、进行中、上次位置或已完成状态。格式错误的文件会显示为警告项，点击可打开对应 YAML。
- 点击导览条目会开始或继续播放。讲解面板打开在代码编辑器右侧；之后跳转代码不会覆盖讲解面板。
- 原生编辑器高亮不会修改源码：
  - **蓝色 `primary`**：当前步骤的重点范围。
  - **青绿色 `secondary`**：与重点关联的其他位置。
  - **琥珀色 `warning`**：容易忽略的细节。
  - 每个范围包含背景、左侧强调线、行首标记、Overview Ruler 标记和原生悬浮摘要。
- 将鼠标停在任一高亮范围上会出现由 `label` 和 `note` 生成的 **Markdown 悬浮摘要**。也可以在编辑器中用“Show Hovers”（`Cmd+K Cmd+I` / `Ctrl+K Ctrl+I`）查看光标处的摘要。
- 讲解面板右上角的“大纲”打开**悬浮大纲**，按 `group` 分组，显示已完成、当前和未开始步骤。点击任意步骤会跳转并关闭大纲。
- “显示答案”展开理解检查题，再次点击“收起答案”折叠。最后一步点击“完成导览”后，面板、状态栏和 Activity Bar 都会显示完成状态。

## 命令与快捷键

命令面板中的 CodeGuide 命令：

| 命令 | 说明 |
| --- | --- |
| `CodeGuide: 打开导览` | 选择一个有效导览开始或继续；只有一个导览时直接打开 |
| `CodeGuide: 继续上次导览` | 恢复上次播放的导览和步骤 |
| `CodeGuide: 下一步` | 完成当前步骤并前进；最后一步会完成整份导览 |
| `CodeGuide: 上一步` | 返回上一步 |
| `CodeGuide: 重新定位当前步骤` | 忽略旧的装饰结果，根据当前文档重新解析符号、文本和所有位置 |
| `CodeGuide: 用当前选区重新定位` | 当步骤显示“需要重新定位”时，用源码编辑器中当前选中的非空片段更新 YAML 锚点并继续 |
| `CodeGuide: 停止导览` | 清除高亮、关闭讲解面板并保存进度 |

面板快捷键只在**键盘焦点位于 CodeGuide Webview 内**时生效；在源码编辑器中输入 `o` 或方向键不会触发导览，也不会劫持正常编辑：

| 按键 | 作用 |
| --- | --- |
| `O` | 打开或关闭悬浮大纲 |
| `Esc` | 关闭悬浮大纲 |
| `→` | 下一步；完成后不重复触发 |
| `←` | 上一步 |

左下角状态栏会同步显示 `CodeGuide · 2/5`、`导览已完成` 或 `需要重新定位`。

## 导览文件格式

正式样例是 `outputs/config.walk.yaml`，演示工作区里的 `config.walk.yaml` 与之完全一致。`schemas/walk.schema.json` 提供 JSON Schema，扩展也为 `*.walk.yaml` / `*.walk.yml` 提供实时诊断和字段补全。

最简结构如下：

```yaml
schemaVersion: 1
id: my-tour
title: 我的代码导览
estimatedMinutes: 3
scope:
  kind: project
steps:
  - id: entry
    group: 入口
    outlineTitle: 找到入口
    title: 先找到程序的入口
    category: 调用链
    goal: 理解请求从哪里进入系统
    locations:
      - id: call
        role: primary
        label: 从这里进入
        at:
          file: src/main.ts
          symbol: main
          text: |-
            const result = run(input);
        note: >-
          参数 `input` 在这里交给 `run`。
    visual:
      type: facts
      items:
        - label: 输入
          value: string
          tone: blue
        - label: 输出
          value: Result
          tone: teal
    why:
      title: 为什么从这里开始？
      body: 所有调用最终都会经过这里。
    check:
      question: `run` 返回之前入口还会继续吗？
      answer: 不会，入口正在等待 `run` 完成。
    body: |
      先看重点行的调用关系。
```

顶层字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `schemaVersion` | 是 | 当前只支持数字 `1`；其他版本会提示不兼容 |
| `id` | 是 | 导览标识 |
| `title` | 是 | 导览标题 |
| `subtitle` | 否 | 副标题 |
| `estimatedMinutes` | 否 | 大于 0 的预计分钟数 |
| `scope.kind` | 是 | 第一版只支持 `project` |
| `steps` | 是 | 至少一个步骤 |

步骤字段：`id`、`group`、`outlineTitle`、`title`、`category`、`goal`、`locations`、`visual`、`why`、`check`、`body`。必填的是 `id`、`title`、`locations`；省略 `group` 时使用“导览步骤”，省略 `outlineTitle` 时使用 `title`。

位置字段：`id`、`role`、`label`、`at.file`、`at.symbol`、`at.text`、`note`。`role` 只能是 `primary`、`secondary` 或 `warning`；`at.file` 和 `at.text` 必填，`at.symbol` 可省略。

`visual` 支持两种类型：

- `type: facts`：`items` 中每项包含 `label`、`value` 和可选 `tone`，用于显示事实卡片。
- `type: flow`：`items` 中每项包含 `label` 和可选 `tone`，从左到右显示优先级链路，可带 `caption` 和 `result`。
- `tone` 只能是 `neutral`、`blue`、`teal`、`amber`。

`why` 包含 `title` 和 `body`。`check` 包含 `question` 和 `answer`；答案在播放时默认折叠。`body`、`why.body`、`check.question` 和 `check.answer` 支持 Markdown 与工作区本地图片；`note` 只用于原生悬浮摘要。原始 HTML 和 Markdown 链接仍然被禁用，所有 YAML 文本和属性都作为数据进行转义。

### 本地图片与 Markdown

讲解正文、原因卡片、检查题问题和答案可以使用 Markdown 图片语法：

```yaml
body: |
  先看整体数据流：

  ![配置从 defaults 经文件合并到环境变量覆盖](docs/config-flow.png "配置优先级")

  图片下方继续说明为什么环境变量位于最后。
```

- 图片路径与 `at.file` 一样，以包含导览文件的工作区目录为基准；推荐使用 `docs/architecture.png`、`assets/flow.svg` 这样的相对路径。
- 支持 `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.svg`、`.avif`。
- 支持明确的替代文本 `alt` 和可选标题 `title`。路径包含空格时使用 `%20`，例如 `docs/system%20flow.png`。
- 扩展宿主只授权导览中实际引用、位于工作区内且真实存在的本地文件，然后转换为 Webview 资源 URI。路径越界、通过 symlink 逃出工作区、文件缺失、扩展名不支持、远程 URL、`data:` URI 和原始 HTML `<img>` 都不会加载；对应位置会显示“图片不可用”占位和替代文本。
- 图片会按讲解面板宽度自适应并保持比例，不提供单独设置宽高的第一版语法。

远程图片、`data:` URI 和原始 HTML 属于明确的拒绝项，而不是加载失败后自动回退到远程资源。

## 定位规则与代码漂移

定位器不依赖固定行号：

1. 相对路径以包含导览文件的**工作区目录**为基准。绝对路径、`..` 逃逸和工作区外文件被拒绝；多根工作区按各自文件夹独立解析。
2. 插件先调用 `vscode.executeDocumentSymbolProvider` 获取当前文档符号。既支持顶层符号（如 `loadConfig`），也支持嵌套路径（如 `ConfigLoader.load`）。
3. 找到目标符号时，只在该符号的完整范围内匹配 `at.text`；语言没有符号提供者，或者旧符号已被改名/删除时，回退到整个文件。
4. 匹配前把连续空白折叠为一个空格并保留原位置映射，因此多行片段、CRLF/LF、Tab 和空格缩进差异都能映射回真实 `Range`。
5. 只有唯一匹配才会高亮。出现多个相同候选、片段被删除或文件不存在时，步骤进入“需要重新定位”状态：清空该位置的高亮，在讲解面板展示步骤 ID、位置 ID、文件、符号、原因和原始片段，不猜测邻近行号。

编辑器中的源码发生变化后，当前步骤会自动重新定位和刷新装饰；用户只是移动光标不会清除高亮。同一文件中的多个位置同时显示，其他文件中的位置会随可见编辑器变化应用装饰。

### 用选区重新锚定

当面板显示“需要重新定位”时：

1. 打开包含新代码的源码编辑器，选中一段非空且可唯一定位的代码。
2. 点击警告卡片里的“用当前选区重新定位”，或在命令面板运行 `CodeGuide: 用当前选区重新定位`。
3. 插件验证路径位于导览所属工作区内，并先用新片段试定位；仍有歧义时不会修改文件。
4. 成功时只更新对应步骤、位置的 `at.file`、`at.text`（必要时清除已失效的 `at.symbol`），保留 YAML 注释，保存后立即重新定位当前步骤。

## 会话与状态

- 同一时间只播放一个导览；打开新导览会先释放旧会话的面板与装饰。
- 进度通过 `workspaceState` 按导览文件 URI 保存，包括当前步骤 ID、已完成步骤 ID 和是否完成。
- 修改 YAML 后优先按步骤 ID 恢复当前位置；步骤被删除时回退到相近索引，已完成 ID 会被过滤到新步骤集合。
- YAML 临时出现格式错误时，已保存的进度仍保留；面板改为显示具体错误，修正并保存后自动恢复当前步骤。
- 导览文件在工作区中被删除时，当前会话结束并给出提示。关闭讲解面板、执行停止命令或停用扩展都会清理装饰。
- 导览 YAML 变化会同步刷新讲解正文、悬浮大纲、进度、Activity Bar 项和状态栏。

## 安全与主题

- Webview 使用严格 CSP、随机 nonce 和本地资源；`img-src` 只允许 Webview 自身的本地资源来源。不加载远程脚本、样式、字体或图片。
- Markdown 使用 `markdown-it` 的 `html: false` 并禁用链接和原始 HTML。图片只在内置渲染器收到扩展宿主授权的资源映射时输出 `<img>`，并将 `src`、`alt`、`title` 作为属性转义；未授权图片只显示安全的占位节点。
- 扩展宿主只接受 Webview 发来的固定消息类型，并检查索引/字符串类型。
- 原生高亮颜色通过 `contributes.colors` 注册，为 Dark、Light、High Contrast、High Contrast Light 提供默认值，也允许主题覆盖。Webview 样式使用 VS Code 主题变量与 `vscode-dark`、`vscode-light`、`vscode-high-contrast` 等主题类。

## 当前限制

- 不提供可视化录制器；新增步骤需要编辑 YAML，或通过“用当前选区重新定位”更新已存在的位置。
- 不支持 `changeset` / GitHub MR 范围、旧版本代码对照、AI 生成讲解或原生评论线程。
- 讲解面板是代码旁边的原生 WebviewPanel，不会把任意气泡叠在源码字符上；常驻代码旁的信息通过原生装饰和悬浮摘要呈现。
- 代码改变后只按 `file + symbol + text` 定位，不解析跨文件引用或执行程序；语义重构导致符号和原文同时消失时，需要手动重新锚定。
- 一个位置必须唯一匹配；需要定位重复片段中的某一处时，应录制包含足够上下文的更大片段。
- 图片仅支持讲解 Webview 内的工作区本地文件；不支持远程 URL、`data:` 图片、原始 HTML `<img>`、指定宽高或点击放大。
- 第一版只播放 `.walk.yaml` / `.walk.yml`，不支持其他导览格式的自动转换。

## 许可证

MIT，见 `LICENSE`。
