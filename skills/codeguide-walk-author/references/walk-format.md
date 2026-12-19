# CodeGuide v0.1.0 导览格式与定位规则

本参考对应 CodeGuide `0.1.0` 的实际运行时。权威实现是插件仓库的 `src/core/parser.ts`、`src/core/locator.ts` 与 `schemas/walk.schema.json`。生成或更新 `*.walk.yaml` / `*.walk.yml` 时，以这里的字段为准。

## 1. 版本边界

- `schemaVersion` 必须是数字 `1`；字符串 `"1"`、`2` 等都会失败。
- `scope.kind` 只能是 `project`。不支持 `changeset`、Git 分支、MR、旧版本代码对照。
- 所有对象都拒绝未知字段。不要写 `fingerprint`、`line`、`range`、`context`、`anchors`、`recorded`、`meta` 等字段。样例顶部的“内部指纹”注释描述的是未来设想；v0.1.0 解析器并不接受这些字段。
- 文件名建议使用 `<name>.walk.yaml`，也支持 `<name>.walk.yml`。
- Skill 只编写导览 YAML，不修改插件、被讲解项目的业务源码、原型 HTML 或参考样例。

## 2. 完整结构

```yaml
schemaVersion: 1
id: config-loading
title: 配置是怎样生效的
subtitle: 从入口到测试
estimatedMinutes: 4
scope:
  kind: project
steps:
  - id: entry
    group: 入口 · 先建立地图
    outlineTitle: 配置从哪里进入系统？
    title: 先找到配置进入系统的位置
    category: 入口 · 调用链
    goal: 找到 loadConfig 的调用点与返回值的流向
    locations:
      - id: load
        role: primary
        label: 配置从这里进入系统
        at:
          file: src/cli.ts
          symbol: main
          text: |-
            const config = await loadConfig(argv);
        note: >-
          命令行参数 `argv` 被交给 `loadConfig`；它返回后才传给 `startServer`。
    visual:
      type: facts
      items:
        - label: 输入
          value: argv
          tone: blue
        - label: 输出
          value: AppConfig
          tone: teal
    body: |
      先看 `loadConfig` 的调用点，再追踪它的返回值。
    why:
      title: 为什么入口传的是 argv？
      body: 加载器负责判断应该读取哪一份配置。
    check:
      question: startServer 能拿到半成品配置吗？
      answer: 不能；入口先 await loadConfig 完成。
```

## 3. 顶层字段

| 字段 | 类型 | 约束 |
| --- | --- | --- |
| `schemaVersion` | number | 必填，必须严格等于 `1` |
| `id` | string | 必填，非空；首尾空白会被去除 |
| `title` | string | 必填，非空 |
| `subtitle` | string | 可选；可为空 |
| `estimatedMinutes` | number | 可选；有限数字且 `> 0`，可带小数 |
| `scope` | object | 必填；只允许 `kind`，且 `kind: project` |
| `steps` | array | 必填；至少一个步骤 |

顶层没有其他字段。`schemaVersion` 缺失、版本不兼容、`scope.kind` 不支持时，整份导览失效。

## 4. 步骤字段

`steps[]` 必填：`id`、`title`、`locations`。

| 字段 | 类型 | 约束与用途 |
| --- | --- | --- |
| `id` | string | 必填，非空；所有步骤中必须唯一（去除首尾空白后比较） |
| `group` | string | 可选非空；悬浮大纲分组。省略时为“导览步骤” |
| `outlineTitle` | string | 可选非空；大纲短标题。省略时回退到 `title` |
| `title` | string | 必填非空；讲解面板主标题 |
| `category` | string | 可选非空；标题上方的分类标签 |
| `goal` | string | 可选非空；作者视角的学习目标 |
| `locations` | array | 必填，至少一项；步骤的代码锚点 |
| `visual` | object | 可选；只能是 `facts` 或 `flow` |
| `why` | object | 可选；关键设计决策或误解说明 |
| `check` | object | 可选；理解检查题 |
| `body` | string | 可选；Markdown 正文，缺失时为空字符串 |

步骤空白字段、类型错误或未知键都会被报告。

## 5. 位置与可靠锚点

`locations[]` 必填：`id`、`role`、`label`、`at`。

| 字段 | 类型 | 约束与用途 |
| --- | --- | --- |
| `id` | string | 必填非空；**同一步骤内**唯一。不同步骤可以复用位置 ID |
| `role` | enum | `primary`、`secondary`、`warning`，必须精确匹配 |
| `label` | string | 必填非空；悬浮摘要标题 |
| `at` | object | 必填；只允许 `file`、`symbol`、`text` |
| `at.file` | string | 必填非空；相对于导览所属工作区目录的路径 |
| `at.symbol` | string | 可选非空；普通或嵌套符号路径 |
| `at.text` | string | 必填非空白；源码中连续存在的片段，推荐 YAML 块标量 `|-` |
| `note` | string | 可选；原生悬浮摘要正文，可使用安全的行内 Markdown |

角色语义：

- `primary`：当前步骤最重要的范围，播放时优先打开其文件并滚动到可见区域。
- `secondary`：相关调用点、输入来源、输出消费者或其他文件中的关联位置。
- `warning`：容易忽略但会改变理解的边界、默认值、错误分支或隐式行为。

### 5.1 `at.file`

- 基准是**包含导览文件的工作区目录**，不是任意当前目录。导览放在工作区根目录最稳妥。
- 使用 `/` 分隔的相对路径，例如 `src/config/loader.ts`。
- 绝对路径、Windows 盘符路径、NUL、`..` 逃出工作区都会被拒绝。
- 文件必须实际存在。多根工作区各自以所属工作区目录解析。
- 同一位置跨文件关联时，为每个文件分别写 `at.file`。

### 5.2 `at.symbol`

- 尽量填写实际存在的声明符号，例如 `loadConfig`、`AppConfigSchema`、`ConfigLoader.load`。
- 定位器从语言的 `executeDocumentSymbolProvider` 结果中按点号逐层匹配名称。
- 对 TypeScript 的 `export const Name = ...`，选择范围应落在该变量声明内。
- 测试文件引用另一个文件导出的函数时，可以继续写被测函数名；如果没有同名声明，定位器会回退到整个文件。更稳妥的做法是省略不存在的符号，或选择该文件中真实存在的测试声明。
- `at.symbol` 是作用域提示，不是证据。不要仅凭名字猜测嵌套关系；用源码、大纲或符号提供者确认。

### 5.3 `at.text`

必须选择能表达完整意图的连续源码：

- 可以跨多行，保留源码真实内容与相对缩进；YAML `|-` 会去掉块末尾换行。
- 定位前会把任意连续空白（空格、Tab、换行、CRLF）折叠为一个空格，并去掉选择片段首尾空白。
- 因此缩进风格可以不同，但非空白字符必须真实、顺序一致；不要改写标识符、标点、字符串内容或注释。
- 仅在目标符号的完整声明范围内匹配。如果目标符号被找到，片段却在符号范围之外，会定位失败。
- 如果目标符号找不到，或者语言没有符号提供者，就回退到整个文件匹配。
- 最终必须恰好有一个匹配。只选 `return null;`、`config.port`、`if (error)` 等短片段很容易产生歧义。
- 推荐选择“一个完整语句或小代码块”，并保证它在整个文件中唯一；这样即使函数改名、符号缺失并触发文件回退，锚点仍然稳定。
- 空白归一化发生在字符串和注释内部；如果两个片段只差空白，仍可能被视为相同。遇到这种情况应扩大选择范围以加入区分性上下文。

### 5.4 定位结果

定位器是纯函数式核心，判定顺序如下：

1. 校验路径并读取文档；文件缺失则 `file-missing`。
2. 若填写 `at.symbol`，尝试找到对应符号的所有范围。
3. 找到符号：只在这些范围里匹配 `at.text`。
4. 符号未找到或没有提供者：在整个文件中匹配。
5. 唯一匹配：返回真实行列范围；零个匹配为 `text-not-found`；多个匹配为 `ambiguous`。
6. 失败时不会猜测最近行，也不会用行号兜底。该位置保持未高亮，讲解面板显示“需要重新定位”、步骤 ID、位置 ID、文件、原因和原始片段。

## 6. 教学辅助块

### 6.1 `visual`

`facts`：标签和值组成的卡片网格。

```yaml
visual:
  type: facts
  items:
    - label: 类型
      value: number
      tone: blue
    - label: 缺失时
      value: default(3000)
      tone: amber
```

- `type`、`items` 必填；`items` 非空。
- 每项只允许 `label`、`value`、`tone`；前两者必填非空。
- 不允许在 `facts` 上写 `caption` 或 `result`。

`flow`：从左到右表示优先级、数据流或责任链。

```yaml
visual:
  type: flow
  caption: 优先级从左到右升高
  result: merged
  items:
    - label: defaults
      tone: neutral
    - label: 文件 raw
      tone: teal
    - label: 环境变量
      tone: blue
```

- `type`、`items` 必填；`items` 非空。
- 每项只允许 `label`、`tone`；`label` 必填非空。
- 顶层可选 `caption`、`result`，填写时必须是非空字符串。
- 不要把 `value` 放进 flow 节点。

`tone` 只能是 `neutral`、`blue`、`teal`、`amber`。只有图示确实降低理解成本时才添加，不要为了装饰给每一步都加卡片。

### 6.2 `why`

```yaml
why:
  title: 为什么不能直接读环境变量？
  body: 三层来源仍需经过同一条合并与校验链路。
```

只允许 `title`、`body`，两者必填非空。用于解释一个关键设计决策、隐含约束或常见误解。

### 6.3 `check`

```yaml
check:
  question: 如果交换 defaults 和 raw 的顺序会怎样？
  answer: 默认值会覆盖文件配置，优先级规则被改变。
```

只允许 `question`、`answer`，两者必填非空。问题必须能由前文和真实代码回答；答案要引用实际可见的行为，不能靠常识猜测。

### 6.4 Markdown

`body`、`why.body`、`check.question`、`check.answer`、`note` 可使用 Markdown 的行内代码、加粗、列表等安全子集。讲解 Webview 中的 `body`、`why.body`、`check.question`、`check.answer` 还支持工作区本地图片：

```yaml
body: |
  先看整体数据流：

  ![配置从默认值合并到环境变量覆盖](docs/config-flow.png "配置优先级")

  图后继续解释关键边界。
```

- 图片源使用 Markdown 标准语法 `![替代文本](工作区相对路径 "可选标题")`。
- 路径以包含导览文件的工作区根目录为基准，可以使用 `.png`、`.jpg`、`.jpeg`、`.gif`、`.webp`、`.svg`、`.avif`。
- 文件必须真实存在、位于工作区内且扩展名受支持。路径包含空格时写成 `%20`，例如 `docs/system%20flow.png`。
- 扩展宿主只授权导览实际引用的本地文件，并转换成 Webview 资源 URI。远程 URL、`data:` URI、绝对路径、`..` 逃逸、symlink 逃逸、缺失文件、不支持的类型不会加载，页面显示“图片不可用”占位。
- 原始 HTML `<img>` 仍被禁用。图片按讲解面板宽度自适应并保持比例，第一版没有宽高或点击放大语法。
- `note` 是原生悬浮摘要，不经过 Webview 本地图片授权映射；不要依赖在 `note` 中嵌入工作区图片。

- 不支持也不依赖原始 HTML：`<script>`、`<img>`、`<div>` 等会作为不可信内容被禁用或转义。
- CodeGuide 禁用 Markdown 链接；不要在讲解中依赖 `[文字](url)`。Markdown 图片只支持上述工作区本地文件，不支持远程图片或 `data:` 图片。
- 用反引号标记真实源码标识符，例如 `` `loadConfig` ``、`` `raw: unknown = {}` ``。
- 不要把大段源码复制进正文；正文解释关系、原因和观察顺序。

## 7. 常见错误

| 错误 | 运行时后果 | 修复 |
| --- | --- | --- |
| `schemaVersion: "1"` 或 `schemaVersion: 2` | 格式版本不兼容 | 使用数字 `1` |
| `scope.kind: changeset` | 第一版不支持该范围 | 使用 `project`，不要声称支持 MR |
| 添加 `line`、`range`、`fingerprint` 等字段 | `不支持的字段` | 只使用本文列出的字段 |
| 两个步骤使用相同 `id` | `重复的步骤 ID` | 步骤 ID 全局唯一 |
| 同一步骤两个位置使用相同 `id` | `重复的位置 ID` | 步骤内位置 ID 唯一 |
| `steps: []` 或 `locations: []` | 至少需要一项 | 提供实际步骤/位置 |
| `role: danger`、`tone: purple` | 枚举错误 | 只用允许值 |
| `visual.type: facts` 的卡片缺少 `value` | 字段缺失 | facts 每项提供 `label` 与 `value` |
| flow 节点写了 `value:` | 未知字段 | flow 节点只用 `label` 和 `tone` |
| `at.file` 以 `/` 开头或包含越界 `..` | 路径被拒绝 | 写工作区内相对路径 |
| `at.text` 写成伪代码或摘要 | 文本不匹配 | 从源码原样复制连续片段 |
| 只选 `return null;` | 多个候选，定位歧义 | 扩大为含上下文的完整语句或代码块 |
| 符号存在但片段实际在符号外 | 不会回退，位置过期 | 修正符号路径或选择该符号内的真实片段 |
| 旧符号被改名且片段在文件内重复 | 回退后仍歧义 | 改选全文唯一的更长片段并更新符号 |
| 在 YAML 中依赖链接或原始 HTML `<img>` | 内容被禁用/转义 | 使用纯 Markdown；图片改用工作区本地 `![alt](docs/flow.png)` |
| 使用远程图片、`data:` 图片、越界路径或不支持的扩展名 | 显示“图片不可用”占位，不加载资源 | 将受支持的图片放入工作区，并用相对路径引用 |

## 8. 离线校验脚本

Skill 自带 `scripts/validate-walk.cjs`，单文件、离线、需要 Node.js 18+，不依赖 Skill 目录下的 `node_modules`。

```bash
node scripts/validate-walk.cjs path/to/tour.walk.yaml --root path/to/workspace
```

选项：

- `--root <dir>`：解析 `at.file` 的工作区根目录。默认是导览文件所在目录；导览若位于工作区子目录，必须显式传入工作区根目录。
- `--symbols <index.json>`：可选的符号范围索引，用于语言无法被离线提取时核对 `at.symbol` 范围。
- `--json`：输出机器可读结果。
- `--help`：查看帮助。

脚本检查：

1. YAML 语法、重复键、严格字段集合、版本、枚举、必填项、非空约束、重复步骤/位置 ID。
2. 所有引用文件存在、为普通文件、路径未逃出根目录且不通过 symlink 逃逸。
3. 每个 `at.text` 按空白归一化后在整份文件中恰好出现一次；这比“仅在符号内唯一”更稳健，可承受符号改名后的文件回退。
4. 对 `.ts`、`.tsx`、`.js`、`.jsx`、`.mts`、`.cts`、`.mjs`、`.cjs`，若当前工作目录能解析 `typescript` 包，自动提取声明/成员范围并检查片段是否位于目标符号内。
5. 对提供了 `--symbols` 的其他语言，使用同一结构检查符号范围。

退出码 `0` 表示没有错误；`1` 表示发现无效格式或不可靠锚点；`2` 表示命令行用法错误。

`anchor.symbol-unverified` 是警告：全文唯一性已确认，但当前环境无法离线核对符号范围。交付前必须通过 `--symbols`、编辑器符号大纲或实际 CodeGuide 播放确认；不能把未验证的符号范围声称为已验证。

`anchor.file-fallback` 是说明而非错误：离线索引没有找到该符号，运行时也会按设计回退到全文唯一匹配。仍应在实际语言提供者下确认行为，尤其是测试文件或动态语言。

`--symbols` JSON 采用与 `src/core/locator.ts` 的 `CodeSymbol` 相同形状：

```json
{
  "src/service.py": [
    {
      "name": "Service",
      "range": {
        "start": { "line": 4, "character": 0 },
        "end": { "line": 38, "character": 0 }
      },
      "children": [
        {
          "name": "load",
          "range": {
            "start": { "line": 10, "character": 4 },
            "end": { "line": 24, "character": 0 }
          }
        }
      ]
    }
  ]
}
```

行号 `line` 从 0 开始；`range.end` 是排他结束位置。顶层也可以直接是 `{ "files": { ... } }`。

脚本不能替代运行中的 VS Code 语言提供者。对非 TS/JS 语言、语言服务器返回的动态符号或宏生成符号，离线索引可能缺失；这时应保留全文唯一的可靠片段，并在 CodeGuide 中实际打开步骤确认没有“需要重新定位”。
