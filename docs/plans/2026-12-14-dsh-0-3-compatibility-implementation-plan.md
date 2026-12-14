# Implementation Plan

> **For agentic workers:** Use `superpowers:executing-plans` or `superpowers:subagent-driven-development` to execute this plan task-by-task after approval. Do not begin Coding before the plan is approved.

**Goal:** 将 `dsh-skills-manager` 的声明、构建验证基线、metadata 持久化 seam 和 Client Remote 事件接合适配到实际可验证的 DSH `0.3.0-rc.1`，同时保持现有 Native Skill Registry、Fetch route、ModuleLoader 和导入安全边界不变。

**Architecture:** 继续由 DSH Native Skill Registry 作为技能真相源，由现有 `connection.fetch.register()` 承载插件管理 API；插件只修正版本/依赖契约、构建链接、旧 Settings namespace 到插件文件的迁移镜像，以及未知 Remote event 的可选订阅。不会创建第二套运行时、transport、registry 或 scope framework。

**Tech Stack:** TypeScript/NodeNext、React 19、Vitest、pnpm、tsdown、DSH `0.3.0-rc.1`、Cordis 4.2.x、Schemastery 3.20.x。

## Global Constraints

- 目标版本按实际可安装的 `0.3.0-rc.1` 执行；npm 当前没有可验证的稳定 `0.3.0`，不得把不存在的稳定版本写入 manifest。
- 插件自身版本 `0.1.0` 不因 DSH 升级自动改成 `0.3.0`。
- 只修改本计划列出的范围；不顺手修复 Project scope 创建、flat/bundle resolver 冲突、managed-root symlink 等已识别但未证明由 0.3 引入的问题。
- 复用 DSH 的 `ctx.skills`、`agentPresets`、connection Fetch registry、Remote assembly 和 ModuleLoader；不自建 Web server、Remote transport、事件 broker 或第二份 Skill model。
- `lib/` 是已跟踪的发布产物；源代码、declaration、source map 改动必须同步重建并更新对应产物，不能手改生成文件。
- `pnpm-workspace.yaml` 只有在实际 pnpm 安装/构建验证证明其内容阻断流程时才另行调整；不提前批准或放宽 build scripts。
- 项目没有 lint script；验证中明确记录 lint 不适用，不新增无依据的 lint gate。

---

## 1. Goal

## 本次修改目标

1. 让 `package.json`、`pnpm-lock.yaml`、开发依赖和 peer 契约明确指向 DSH `0.3.0-rc.1` 兼容线，而不是旧的 `0.1.7-rc.1` 基线。
2. 让 Host/Client 构建脚本能在 0.3 checkout 中解析实际存在的包路径，清除已确认的 `dsh-client-runtime`、`web-react` 和 `dsh-invariants` stale link/external。
3. 让旧版 `ctx.settings.register()` namespace 中的 metadata 在升级到 0.3 无 `register` seam 后仍能从插件自己的 `$DSH_HOME/skills-manager/metadata.json` 读取。
4. 让 0.3 不允许的 `skills/change` Remote event 订阅不会阻断 Settings 页面，同时在旧 Host 支持该事件时保留刷新行为。
5. 用契约测试锁住 0.3 的 manifest、preset lease、metadata seam 和 Remote subscription 行为，并更新兼容性文档和已提交构建产物。

## 不包含的内容

- 不改变 Native Skill Registry/Loader/Runtime 的所有权。
- 不改变 `/api/skills-manager` 的 API envelope、路由路径、POST/buffered 传输和 256 KiB 限制。
- 不重写 `src/skills-view.ts` 的 scope 算法：0.3.0-rc.1 实际签名是 `acquireScope(id?: string): Promise<{ key: ScopeKey } & AsyncDisposable>`，当前无参调用、读取 `.key` 和 `Symbol.asyncDispose` 释放与该签名兼容。
- 不把旧 Project scope 语义、flat/bundle resolution、symlink 护栏缺口伪装成 0.3 迁移要求。
- 不将 Client CJS ModuleLoader wrapper 改成独立浏览器 ESM。

## 成功标准

- 真实 DSH `0.3.0-rc.1` checkout 或发布包可以完成 Host/Client typecheck、build 和 package check。
- 安装后的插件 Host 和 Client 都能激活，Settings → Skills 能加载列表、详情和已有操作。
- 旧 settings namespace → 新无 `register` 文件存储的过渡测试通过，历史扫描/provenance 不丢失。
- 0.3 Remote event allowlist 中没有 `skills/change` 时，页面仍能注册和渲染；旧版本有事件时仍会触发 refresh。
- 所有 focused/full tests、typecheck、build、pack check 的结果可复现并记录；工作树中的源码和 `lib` 产物保持一致。

## 2. Current Understanding

## 当前实现方式

- `src/index.ts` 以 `inject = ['skills']` 进入 Host，只读 DSH Native Skill Registry，并把 `ctx`/`dshHome` 交给 `createMetadataStore()` 和 `installRoutes()`。
- `src/skills-view.ts` 优先使用 `agentPresets.acquireScope()`，失败时回退 global layer；`withSkillsManagerView()` 在 `finally` 中释放 AsyncDisposable lease。
- `src/skills-service.ts` 在一个 scope lease 中执行 registry list/get，读取 managed skill detail，并把写操作限制在 DSH 管理 roots。
- `src/import/*` 只在 UI `import.scan` 触发时扫描外部目录，去重后写入 DSH 管理目录，不覆盖外部源。
- `src/storage.ts` 同时创建插件文件 store；如果检测到旧 `settings.register`，当前实现读写 namespace 并在成功后直接 return，导致旧 namespace 数据没有自动进入文件 store。
- `src/routes.ts` 通过 `connection.fetch.register()` 注册唯一的 `POST /api/skills-manager` buffered route；DSH connection 负责 carrier、trust 和认证。
- `src/client/index.ts` 注册 locale 和 `settings.section`；`SkillsSection.tsx` 通过统一 Client API 列表、编辑、删除、导入和冲突解决，并在连接恢复及 `skills/change` 时刷新。
- `tsdown.config.ts` 输出 `lib/client.js` 的 CJS ModuleLoader factory；构建 helper 还残留旧 checkout 包路径。

## 0.3 已确认事实

- 0.3 目标发布是 `0.3.0-rc.1`；官方运行基线包含 Node `^24.22.3 || >=26.13.1`、Cordis 4.2.0、Schemastery 3.20.0、React/ReactDOM 19.3.1。
- `agentPresets.acquireScope(id?: string)` 仍返回 `{ key, [Symbol.asyncDispose] }`；当前 production call site 无需改签名。
- `ctx.skills.list/get()` 仍接收 `cwd`、`scope`、`signal`；当前 registry 访问路径可复用。
- connection Fetch registry 仍支持 `path`、`methods`、`requestBody: 'buffered'` 和 async disposer；不需要切换到通用 webserver registration。
- 0.3 Remote forwarded-event allowlist 没有 `skills/change`；直接订阅未知 event 需要防御性处理。
- 0.3 SettingsForms 没有旧的 `settings.register()` plugin-data seam；插件自己的文件 metadata 必须成为无该 seam 时的可读来源。
- 0.3 UI primitives 的 Button/Input/Modal/Tooltip/Menu/Pill/Chevron 调用形状与当前源码兼容，不需要替换 UI 组件。

## 已确认影响范围

直接修改集中在：

- `package.json`、`pnpm-lock.yaml`
- `tsdown.config.ts`、`scripts/build-host.mjs`、`scripts/build.sh`
- `src/storage.ts`
- `src/client/compat.ts`、`src/client/SkillsSection.tsx`
- metadata、compat、scope、package metadata 测试
- `README.md`、`README.zh.md`
- 由上述源码变化生成的 `lib/**/*.js`、`lib/**/*.js.map`、`lib/types/**/*.d.ts`、`lib/types/**/*.d.ts.map`

确认无需因本次 0.3 适配修改的模块：

- `src/routes.ts`、`src/client/api.ts` 的现有 Fetch API。
- `src/skills-view.ts`、`src/skills-access.ts` 的 Native scope/list/get 生产逻辑。
- `src/import/scanner.ts`、`importer.ts` 的扫描/去重策略。
- UI primitives 的组件调用和 `src/client/open-skills-folder.ts` 的双路径 capability fallback；目录打开接口需做真实 0.3 smoke verification，但当前调查不足以证明要改代码。

## 3. Implementation Steps

### Step 1

### Target

- `package.json`
- `tests/package-metadata.spec.ts`
- `tests/skills-scope.spec.ts` 的版本相关测试描述/fixture

### Current Behavior

- DSH devDependencies 固定在 `0.1.7-rc.1`。
- peer ranges 从 `>=0.1.0-rc <2` 开始，不能表达本插件已经依赖的 0.3 Client/Remote 组合。
- React peer/dev 和 React 类型包仍为 18.x。
- `dsh.client.inject` 声明了 `ui-renderer`，但 peer/devDependencies 没有对应 direct package；manifest 也没有显式注入 `@deepseek-ai/dsh-api-remotes`。

### Change

1. 将现有 DSH devDependencies 统一改为 `0.3.0-rc.1`，Cordis 使用 4.2.x，Schemastery 使用 3.20.x。
2. 将 DSH peer ranges 收敛到 `>=0.3.0-rc.1 <0.4`，保持 `dsh-host-webserver`、`dsh-settings` 的 optional 属性不变。
3. 将 `react`、`react-dom` 切换到 `^19.3.1`，`@types/react` 使用 `~19.3.1`，`@types/react-dom` 使用实际已发布的 `~19.3.0`；在 manifest 中补上 `react-dom` peer 以匹配 bundle external/runtime 约定。
4. 增加 `@deepseek-ai/dsh-api-remotes` 和 `@deepseek-ai/dsh-client-ui-renderer` 的 peer/dev dependency，版本与 0.3.0-rc.1 对齐；在 `dsh.client.inject` 中显式加入 `@deepseek-ai/dsh-api-remotes`，保留现有 renderer 注入。
5. 不修改插件自身 `version`、Host `inject` 或 Client `inject = ['slots', 'locale', 'connection', 'remote']` 源码。
6. 更新 package metadata test，断言 0.3 依赖、Remote injection、renderer direct dependency、React 19 和不再声明 `dsh-client-runtime`。

### Reason

版本声明、peer resolution、实际运行时注入和开发类型树必须描述同一套 DSH 组合；仅替换某个版本数字会留下 Remote/renderer 漏洞和 React peer 冲突。

### Risk

peer 范围收窄可能暴露旧环境仍能安装但不能运行的问题；React 19 类型可能暴露现有 JSX 类型错误；新增 direct Remote dependency 会改变 pnpm peer resolution。

### Verification

- 先执行新增/更新的 `tests/package-metadata.spec.ts`，确认 manifest assertions 失败于旧内容。
- 完成修改后执行该测试并确认通过。
- 用 npm registry/0.3 checkout 检查所有声明包实际存在，不能使用不存在的 stable `0.3.0`。

### Step 2

### Target

- `pnpm-lock.yaml`

### Current Behavior

lockfile importer 和 package graph 仍解析 DSH `0.1.7-rc.1`、React 18 及旧 peer 组合。

### Change

在 Step 1 的 `package.json` 稳定后，使用 pnpm 11 重新解析 lockfile；采用不执行生命周期脚本的锁文件更新方式。检查并清除旧 DSH 0.1.7 importer entries、React 18 peer remnants、重复的未发布 `dsh-client-runtime` 依赖，以及缺失的 `dsh-api-remotes`/`ui-renderer` resolution。保留项目现有 lockfile 格式，不手工重排无关包。

### Reason

仅修改 manifest 而不重建 lockfile 会让 frozen install、git install 和 CI 使用另一套依赖树，无法证明 0.3 适配。

### Risk

pnpm 可能因 React 19 或 DSH prerelease peer 产生多份依赖；若 lockfile 解析出未预期的旧 peer，应先定位直接依赖原因，不通过扩大 ranges 静默绕过。

### Verification

- `pnpm install --lockfile-only --ignore-scripts`
- `pnpm install --frozen-lockfile --ignore-scripts`（在隔离的真实 0.3 验证环境执行）
- 复查 `pnpm-lock.yaml` importer 和 peer suffix，确认没有旧 0.1.7/React 18 残留。
- 确认 React/ReactDOM runtime 解析到 19.3.1 兼容线，`@types/react-dom` 解析到已发布的 19.3.0 类型线，不要求类型包与 runtime 的补丁版本相同。

### Step 3

### Target

- `tsdown.config.ts`
- `scripts/build-host.mjs`
- `scripts/build.sh`

### Current Behavior

- `tsdown.config.ts` 把已停止发布的 `@deepseek-ai/dsh-client-runtime/client` 列为 external。
- 两个 Host build helper 的 checkout link 表包含 `packages/client/runtime`、`packages/client/web-react` 和 `packages/runtime-diagnostics/invariants`；这些路径在 0.3 checkout 中不存在，缺失时脚本直接 throw/exit。
- `build-host.mjs` 与 bash helper 的 link 表并不完全一致，容易出现一个脚本可执行、另一个在 stale path 失败。

### Change

1. 从 `CLIENT_EXTERNALS` 删除已停止发布的 `@deepseek-ai/dsh-client-runtime/client`；继续 externalize React、Cordis、connection、ui-slots 和 ui-primitives。
2. 从两个 checkout link 表删除经完整官方 0.3 checkout 验证不存在的 `@deepseek-ai/dsh-client-runtime`、`@deepseek-ai/dsh-client-web-react` 和 `@deepseek-ai/dsh-invariants` entries。
3. 两个 helper 都链接源码依赖的实际 0.3 package paths：保留已有 core/vendor links、Connection (`packages/client/connection`)、Locale (`packages/client/locale`)、UI primitives/settings/slots，并添加 API Remotes (`packages/api/remotes`) 和 UI renderer (`packages/client/ui-renderer`)；package name 和 path 以 checkout manifest 为准。
4. 让 mjs 与 bash helper 的 DSH package link map 保持一致；保留各 helper 的既有 tsc 探测和 `@types/node` 处理差异，不重构自动发现、symlink 或标准 schema 处理。
5. 保持 `window.__ModuleLoader__.load({ id: 'dsh-skills-manager', factory })`、CJS closure、`lib/client.js`、source map 和 no-splitting 行为。

### Reason

构建脚本是发布契约的一部分；stale link 会在编译前失败，而 stale external 会让产物引用用户环境不存在的包。

### Risk

误删真实 checkout link 会破坏 TypeScript 的 transitive type resolution；遗漏实际依赖 link 会让 build 使用旧的 npm/lib 残留。只依据完整 tag checkout 中 package manifest 的 name/path 与源码 import 调整；不链接 `dsh-invariants`、Runtime 或 Web React 等不存在的目标。

### Verification

- 设置 `DSH_CHECKOUT` 指向 0.3.0-rc.1 checkout。
- 分别执行 `node scripts/build-host.mjs` 和 `bash scripts/build.sh`（在支持 bash 的环境）。
- 对比两个 helper 的 DSH package link map；每个 target 均须存在，scoped DSH package link 的 `package.json.name` 与 link name 一致；保留 `cordis`、`cosmokit`、`schemastery` 现有 bare-name aliases。
- 确认 helper 移除 stale Runtime/Web React/Invariants destinations，不删除其它 package 或 checkout node_modules。
- 执行 `pnpm run typecheck:client`、`pnpm run build:client`，确认 `lib/client.js` 仍包含 ModuleLoader wrapper。
- 执行 `pnpm run pack:check`。

### Step 4

### Target

- `src/storage.ts`
- `tests/metadata-store.spec.ts`

### Current Behavior

`createMetadataStore()` 总是创建文件 store，但检测到旧 `settings.register()` 时：

- `get()` 优先读取 namespace；
- `save()` 成功 `namespace.replace()` 后直接 return；
- 无 namespace 时才读取/写入 `metadata.json`。

因此旧版本保存过 namespace metadata、随后升级到 0.3 无 `register` 时，文件 store 没有可读的历史数据。

### Change

1. 保留旧 namespace 对旧 Host 的兼容读取，但为文件 store 增加内部“是否已有有意义 metadata payload”的判断，区分空默认值和已有 `lastScan`、provenance、完成标志或兼容历史字段。
2. 在 `MetadataStore.ready()` 中先等待文件 store 初始化；如果 namespace 可用且 namespace 中有有效 metadata，而文件仍为空，则把 normalized namespace value 写入文件一次，完成 forward migration/mirror。
3. 在 `save()` 中 namespace 和文件都参与持久化：优先尝试旧 namespace；无论 namespace 成功还是失败，都尝试写入文件；namespace 失败时文件仍是可用结果，两个 seam 都失败时保留可诊断的错误。
4. 0.3 无 `settings.register` 时继续直接使用文件 store，不引入 SettingsForms `describe/update/configure` 的伪 namespace。
5. 不改变 Metadata V2 schema、`lastScan` whole replacement、provenance history 或 `metadataFilePath()`。
6. 扩展测试：
   - 旧 namespace 初始含有 `sample`，创建 store 并 ready/save 后，第二个无 register store 能从同一 `dshHome` 文件读取历史值；
   - namespace 成功保存时文件也有同样值；
   - namespace replace 抛错时文件仍保存；
   - 现有 corrupt/missing/concurrent file tests 继续通过。

### Reason

这是从旧 Settings seam 到 0.3 文件 seam 的确定性持久化缺口；没有镜像，用户升级后会看到空的扫描/导入历史。

### Risk

双写可能出现一个 seam 成功、另一个失败；迁移判断错误可能覆盖较新的文件 metadata。实现必须让已有非空文件优先于旧 namespace，并只在文件为空时导入 namespace，避免回滚新数据。

### Verification

- 先运行新增 seam-transition test，确认当前实现无法从 namespace 过渡到 file。
- 完成实现后运行 `pnpm exec vitest run tests/metadata-store.spec.ts --reporter=dot`。
- 检查同一临时 DSH home 下的 `metadata.json` 内容和第二个无 register store 的 `get()` 结果。

### Step 5

### Target

- `src/client/compat.ts`
- `src/client/SkillsSection.tsx`
- `tests/compat.spec.ts`

### Current Behavior

`SkillsSection.tsx:117-121` 直接执行 `remote.$on('skills/change', ...)`。0.3 Remote allowlist 没有该事件；如果 gateway 对未知 key 抛异常，React effect 会在 Settings section 挂载时失败。

### Change

1. 在 `src/client/compat.ts` 增加一个小型可选订阅 helper，输入具有可选 `$on(event: string, listener)` 的 Remote，输出 disposer 或 `undefined`。
2. helper 先探测 `$on`，调用时捕获同步异常，并校验返回值确实是 function；未知 event、无 `$on` 或无 disposer 都只返回 `undefined`。
3. `SkillsSection.tsx` 改用该 helper，保留现有 listener 的 `void refresh()` 行为和 cleanup；不新增 polling、不改远程事件协议。
4. 在 compat test 中覆盖：合法 event 返回 disposer、缺失 `$on`、未知 event 抛错、返回非函数；确认 helper 不把异常抛到 Settings effect。
5. 保留连接恢复和每次 create/update/delete/import/resolve 后的显式 refresh 作为 0.3 无该事件时的刷新路径。

### Reason

这只修正插件对 Remote allowlist 漂移的容错，不复制 DSH event broker，也不把没有 `skills/change` 的 0.3 伪装为支持该事件。

### Risk

自动 filesystem 变化在不转发 `skills/change` 的 Host 上不会即时刷新；这是上游 event allowlist 的边界。若 helper 误吞非事件实现错误，需要测试只捕获订阅阶段异常，不能捕获 listener 执行错误。

### Verification

- 运行 `pnpm exec vitest run tests/compat.spec.ts tests/client-ui.spec.ts --reporter=dot`。
- 用一个 `$on` 抛错的 mock 挂载 `SkillsSection`，确认没有同步初始化异常。
- 用一个调用 listener 的合法 mock，确认 refresh callback 仍被调度且 cleanup 调用 disposer。

### Step 6

### Target

- `tests/skills-scope.spec.ts`
- `tests/package-metadata.spec.ts`
- 如 Step 5 测试需要，继续修改 `tests/compat.spec.ts`

### Current Behavior

- scope tests 使用“0.1.7 无参 acquireScope → `{ key, [Symbol.asyncDispose] }`”的 mock，测试名称也以旧版本为基线。
- package metadata test 只检查 bundle patch、client export 和 prebuilt 文件，不检查 0.3 dependency/Remote injection。
- 当前 50-test focused suite 没有真实 0.3 install/typecheck/build 覆盖。

### Change

1. 将 lease fixture 明确写成 0.3 可接受的 `acquireScope(id?: string)` 形状，保留默认 id 可省略，并继续断言 scope key、batch lease、异常释放和 release failure 行为。
2. 不因为测试更新而修改 `src/skills-view.ts` production logic；测试目标是锁定已确认的 `{ key, AsyncDisposable }` contract。
3. 扩展 package metadata assertions：0.3.0-rc.1 dependency line、React 19、`dsh-api-remotes` injection、renderer direct dependency、没有 stale runtime declaration。
4. 保留对现有 ModuleLoader wrapper、bundle patch、tracked `lib` 的断言。

### Reason

测试必须区分“0.3 已验证兼容”与“旧 node_modules 0.1.7 基线通过”，同时避免把已经兼容的 scope 代码改坏。

### Risk

测试 fixture 如果过度绑定内部 package class，会让插件失去 capability fallback；只锁定公开方法签名、lease key 和 disposal，不绑定 DSH 私有实现。

### Verification

- 先运行 scope/package focused tests，确认新增断言在旧 manifest/fixture 上按预期失败。
- 完成 Step 1/6 后执行：

```text
pnpm exec vitest run tests/package-metadata.spec.ts tests/skills-scope.spec.ts tests/compat.spec.ts --reporter=dot
```

### Step 7

### Target

- `README.md`
- `README.zh.md`

### Current Behavior

文档仍写当前开发基线为 DSH `0.1.7-rc.1`、React 18，并以 `0.1.0-rc` 作为兼容目标；没有说明实际 0.3 目标是 `0.3.0-rc.1`，也没有说明 Remote assembly direct dependency 和 metadata seam migration。

### Change

同步更新中英文 README：

- 明确当前适配/开发基线为 DSH `0.3.0-rc.1`，稳定 `0.3.0` 尚未作为本次验证目标发布。
- 更新 React 19、Cordis 4.2、Schemastery 3.20 的开发基线。
- 说明 `@deepseek-ai/dsh-api-remotes` 是 Client composition 的 direct dependency。
- 保留 CJS ModuleLoader、prebuilt `lib`、Fetch route、Native Skill Registry 和不自动扫描的行为说明。
- 说明旧 `settings.register` metadata 会镜像到插件文件，以便无该 seam 的新版本继续读取；不宣称已经存在的旧 namespace 在升级后一定能由 DSH 自动恢复。
- 保留 preset scope、目录打开、Chevron capability fallback 的事实描述，并删除不再准确的 0.1.7-only wording。

### Reason

依赖、构建和运行时行为的版本说明必须与实际 manifest 和验证基线一致，否则用户会按旧文档安装到不兼容组合。

### Risk

文档若写成稳定 0.3 支持会误导用户；所有措辞必须使用 `0.3.0-rc.1`，并将未覆盖的真实 desktop/session path smoke 明确为验证项而非承诺。

### Verification

- 检查中英文 README 的版本、React、Remote、metadata seam 描述一致。
- 执行 `pnpm pack`/`pnpm run pack:check` 时确认两份 README 都在 tarball 中。

### Step 8

### Target

- `lib/**/*.js`
- `lib/**/*.js.map`
- `lib/types/**/*.d.ts`
- `lib/types/**/*.d.ts.map`

### Current Behavior

`lib/` 是 git tracked 的预构建发布内容；如果只改 `src`，git install 仍可能执行旧 Host/Client 代码。

### Change

在源码、测试、manifest、build helper 和 README 修改完成后，使用 0.3 toolchain 执行完整 build，更新所有受影响的 Host/Client JS、source map 和 declarations。禁止手工编辑生成文件；若 clean/build 删除了现有 tracked artifact，必须恢复为完整可发布集合。

### Reason

发布包和 git 安装消费 `lib`，它不是本地缓存，而是本项目的发布契约。

### Risk

不同 TypeScript/tsdown 版本可能导致大量 source map/declaration 改动；必须确认这些变化由版本基线和源码变更产生，而不是把未相关格式变化带入提交。

### Verification

- `pnpm run clean && pnpm run build`
- `pnpm run pack:check`
- 对 `npm pack --dry-run` 或 tarball 内容检查，确认 Host entry、Client entry、types、maps、patch、README、LICENSE 都存在。
- 对生成文件执行 `git diff --stat` 和 targeted diff，确认没有手改 wrapper 或漏掉声明。

## 4. Changed Files Tracking

| File | Action | Reason |
| ---- | ------ | ------ |
| `package.json` | Modify | 将 peers/devDependencies、React、Remote/renderer injection 对齐 0.3.0-rc.1。 |
| `pnpm-lock.yaml` | Modify | 重建 0.3 dependency graph 和 peer resolution。 |
| `tsdown.config.ts` | Modify | 删除 stale `dsh-client-runtime` external，保持 0.3 可用外部包和 ModuleLoader 输出。 |
| `scripts/build-host.mjs` | Modify | 移除/替换 0.3 checkout 不存在的 link，保持 Host build 可执行。 |
| `scripts/build.sh` | Modify | 与 mjs helper 保持 0.3 checkout link 一致。 |
| `src/storage.ts` | Modify | 增加旧 namespace 到 `metadata.json` 的迁移镜像和双写 fallback。 |
| `src/client/compat.ts` | Modify | 增加 Remote event 可选订阅 helper。 |
| `src/client/SkillsSection.tsx` | Modify | 使用安全的可选 `skills/change` subscription。 |
| `tests/metadata-store.spec.ts` | Modify | 覆盖 namespace/file seam transition、双写和 fallback。 |
| `tests/compat.spec.ts` | Modify | 覆盖 Remote event subscription capability probing。 |
| `tests/skills-scope.spec.ts` | Modify | 锁定 0.3 `acquireScope(id?)` lease shape，不改 production scope logic。 |
| `tests/package-metadata.spec.ts` | Modify | 锁定 0.3 manifest、Remote injection、React 19 和 prebuilt 约定。 |
| `README.md` | Modify | 更新英文版本/依赖/兼容性和持久化说明。 |
| `README.zh.md` | Modify | 更新中文版本/依赖/兼容性和持久化说明。 |
| `lib/**/*.js` | Modify | 重建 Host/Client 发布 JavaScript。 |
| `lib/**/*.js.map` | Modify | 同步源码映射。 |
| `lib/types/**/*.d.ts` | Modify | 同步 Host/Client declaration。 |
| `lib/types/**/*.d.ts.map` | Modify | 同步 declaration source maps。 |

本表只记录计划允许的文件；执行过程中如果发现必须增加文件，先按“Plan Adjustment”暂停并等待确认。

### 执行结果 tracking（2026-12-14）

- 实际产品 diff 与本表一致；未加入计划外产品文件。
- Step 8 由构建实际更新的 tracked 产物为 `lib/client.js`、`lib/client.js.map`、`lib/storage.js`、`lib/storage.js.map`、`lib/types/client/compat.d.ts`、`lib/types/client/compat.d.ts.map` 和本次 precedence/JSDoc 修复产生的 `lib/types/storage.d.ts`；其它 tracked `lib` 文件与 HEAD 内容相同。
- 最终顺序验证：`pnpm test` 通过 15 个测试文件/105 个测试，host/client typecheck、`pack:check`、73 文件 `npm pack --ignore-scripts --dry-run` 和 `git diff --check` 均通过。`scripts/build.sh` 仍受完整 checkout 缺少 `node_modules/@types/node` 的既有 prerequisite 限制，Node helper 和完整 `pnpm run build` 已通过。

## 5. Verification Checklist

## 主流程验证

- [ ] 在真实 DSH `0.3.0-rc.1` composition 中安装插件，Host 和 Client 均能激活。（未执行 live composition smoke。）
- [ ] Settings → Skills 能列出 Native Skills，并能读取 detail。（未执行 live UI smoke；自动化覆盖 host/client entry 和 client UI contracts。）
- [x] `/api/skills-manager` 的 list/get/create/update/delete/import/conflict route 行为保持现有 envelope 和错误格式。（host/client route contract tests passed；未执行 live carrier smoke。）
- [x] 插件加载时不自动扫描外部 Skill roots。（`tests/host-entry.spec.ts` passed。）
- [x] Client CJS bundle 仍通过 `window.__ModuleLoader__.load()` 注册。（`pack:check` and generated bundle inspection passed。）

## 关联流程验证

- [x] 默认 Agent Preset scope 能列出 preset-owned Skills；lease 在成功、registry error 和释放异常时都能结束。（`tests/skills-scope.spec.ts` passed。）
- [ ] connection disconnect/reconnect 不把 transport failure 固定成 Skill error，重连后触发 refresh。（transport capability tests passed; live reconnect smoke 未执行。）
- [x] 0.3 无 `settings.register` 时从 `metadata.json` 读取旧 namespace 镜像数据。（metadata seam tests passed, including file precedence fix。）
- [x] `remote.session` 缺失时目录打开 control 仍按 capability fallback 隐藏，不阻断插件激活。（`tests/skills-directory.spec.ts` passed。）
- [x] 旧 Host 有 `skills/change` 时仍刷新；0.3 未知 event 抛错时 Settings 页面仍能挂载。（compat guard tests passed。）

## 边界情况验证

- [x] metadata 文件缺失、损坏、并发 save、namespace replace 成功和失败。（metadata tests passed。）
- [x] 非 JSON、错误 Content-Type、未知 method、request body 超过 256 KiB。（route tests cover request validation; live carrier not exercised。）
- [x] preset acquireScope 抛错、lease 无 key、dispose 抛错。（scope tests passed。）
- [ ] 0.3 checkout 不存在 runtime/web-react stale path 时两个 build helper 都不在 link 阶段失败。（Node helper passed; Bash helper remains blocked by checkout missing `node_modules/@types/node`。）
- [ ] 0.3 React 19 runtime 下 Tooltip/Menu/Modal/Settings section 实际渲染。（未执行 live runtime UI smoke。）
- [ ] loopback、trusted browser、disconnect/reconnect 和无 session/default preset 的 smoke flow。（未执行 live smoke。）

## Test

- [x] `pnpm test`（latest run: 15 files, 106 tests passed sequentially。）
- [x] focused：`pnpm exec vitest run tests/package-metadata.spec.ts tests/metadata-store.spec.ts tests/skills-scope.spec.ts tests/compat.spec.ts tests/host-api.spec.ts tests/skills-directory.spec.ts --reporter=dot`（covered by focused and full suites。）
- [x] 新增 seam transition、Remote event guard 和 0.3 manifest assertions 均有明确通过结果。

## Build

- [x] `DSH_CHECKOUT=<0.3 checkout> node scripts/build-host.mjs`（host build completed through `pnpm run build`。）
- [ ] `DSH_CHECKOUT=<0.3 checkout> bash scripts/build.sh`（blocked by verified checkout missing `node_modules/@types/node`; recorded in Step 3 and Step 8 reports。）
- [x] `pnpm run build`（exit 0 with verified checkout。）
- [x] `pnpm run pack:check`（6 required files and ModuleLoader wrapper passed。）
- [x] `npm pack --ignore-scripts --dry-run --json`（73 files listed; prepack dry-run also passed earlier, but it must not run concurrently with tests。）

## Lint

- [x] 项目没有 lint script；不新增 lint 命令，不把 lint 结果伪装成通过。

## Typecheck

- [x] `pnpm run typecheck`
- [x] `pnpm run typecheck:client`
- [x] typecheck 使用统一的 DSH 0.3.0-rc.1/Cordis 4.2/Schemastery 3.20/React 19 类型树，没有旧 0.1.7/React 18 混用。
- [x] React/ReactDOM runtime 使用 19.3.1 兼容线，`@types/react-dom` 使用 registry 可用的 19.3.0 类型线。

## Out-of-scope regression record

- [x] 单独记录 Project scope 创建始终写 global、flat/bundle resolver 形态转换、managed-root symlink 和 session path Remote owner 的现状；不把它们作为本次 0.3 适配已修复项。（保留在既有 scope/import/directory tests 和 Step 7 report 的边界记录中；未扩大本次改动。）

## Plan Adjustment

### 2026-12-14：React DOM 类型包补丁版本（已批准）

- **原计划：** React/ReactDOM runtime 和两个 React 类型包都按 19.3.1 版本线声明。
- **新发现：** 配置的 npm 镜像和 npmjs 官方 registry 均没有 `@types/react-dom@19.3.1`，实际可用版本为 `19.3.0`；原声明导致 lockfile-only 安装报 `ERR_PNPM_NO_MATCHING_VERSION`。
- **为什么需要调整：** 类型包和 runtime 独立发布，保持不存在的版本范围会阻断 Step 2 及后续验证；19.3.0 是可安装的 React 19 类型线。
- **批准的调整：** 仅将 `@types/react-dom` 改为 `~19.3.0`，保留 React/ReactDOM runtime `^19.3.1` 和 `@types/react ~19.3.1`，同步修订 manifest 契约测试后重新审查 Step 1。
- **新增修改范围：** 无新增代码文件；修订现有计划范围内的 `package.json`、`tests/package-metadata.spec.ts` 和本计划文档。

### 2026-12-14：0.3 checkout package paths（已批准；完整 ZIP 纠正路径事实）

- **原计划：** 两个 build helper 按旧 checkout link map 链接 Client Connection、Locale、Runtime、Web React，以及其它 DSH client 包；只预期删除 `packages/client/runtime` 和 `packages/client/web-react` 两个 stale path。
- **新发现：** 第一次临时解压目录不完整，误报了多个 source path 缺失；对完整 `dsh-v0.3.0-rc.1` ZIP、GitHub tag tree 和 Contents API 复核后，确认 `vendor/cordis`、`vendor/cosmokit`、`vendor/schemastery`、`packages/client/connection`、`packages/client/locale`、`packages/api/remotes` 以及四个 UI package 目录都存在。只有 `packages/client/runtime`、`packages/client/web-react` 和 `packages/runtime-diagnostics/invariants` 不存在。
- **为什么需要调整：** 两个 helper 确实会因 Runtime、Web React 和 Invariants 的 stale path 在 link 阶段失败；对真实存在的 Connection、Locale、API Remotes 建立 link 不会覆盖错误的 pnpm package，且与完整 checkout manifest 一致。
- **批准的调整：** build helpers 保留并核验官方 checkout 中存在的 core、vendor、Connection、Locale、API Remotes 和 UI package links；新增 `@deepseek-ai/dsh-client-ui-renderer` → `packages/client/ui-renderer`；移除 `@deepseek-ai/dsh-client-runtime` 和 `@deepseek-ai/dsh-client-web-react` stale links；从 Client externals 删除停止发布的 Runtime client entry。published-only/package link 的区分不适用于 Connection、Locale 和 API Remotes，因为完整 0.3 checkout 提供了这些 source directories。
- **新增修改范围：** `tsdown.config.ts`、`scripts/build-host.mjs`、`scripts/build.sh`，以及本段 Plan Adjustment 记录；不新增 transport、自动发现或其它构建抽象。

### 2026-12-14：`dsh-invariants` stale checkout link（已批准）

- **新发现：** 两个 build helper 仍把 `@deepseek-ai/dsh-invariants` 映射到不存在的 `packages/runtime-diagnostics/invariants`；完整 0.3 checkout 没有该目录或 package manifest，插件自身源码也没有直接 import 该包。
- **影响：** 保留当前 link 会让两个 helper 在 link 阶段退出，无法完成计划要求的 0.3 checkout build。
- **批准的调整：** 仅从两个 helper 的 link table 移除 `@deepseek-ai/dsh-invariants` stale entry；不改 manifest、依赖或其它链接。
- **新增修改范围：** 无；仍限于 Step 3 已列出的 `scripts/build-host.mjs` 和 `scripts/build.sh`。
