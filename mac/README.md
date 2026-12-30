# iSweep for Mac

查看硬盘空间被什么占了、有哪些第三方后台项；清理缓存，关闭和恢复自己账户下的后台项。**改动只在确认后进行，不联网。**
产品定义见 [docs/macos/产品定义.md](../docs/macos/产品定义.md)，现在的界面（“环”）和它的规矩见 [docs/macos/产品逻辑与设计规则.md](../docs/macos/产品逻辑与设计规则.md)。

```bash
npm ci
npm run mac:setup      # 装 Mac 版单独用的 Electron（在 mac/ 下，和 Windows 版分开）
npm run mac:start      # 构建并启动
npm run mac:test       # 引擎测试（需要 macOS 和 Node 22.6+）
npm run mac:typecheck
npm run mac:package    # 打出 release/mac/ 下的 iSweep.app 和 zip
```

## 发版

版本号在 `mac/package.json`。打包脚本在签名前关掉 Electron 里的调试和脚本开关（`scripts/fuses.mjs`），再以强化运行时做本机签名。打包后的应用带任何启动参数都会直接退出，要用界面自动化测试请用未打包的构建。打包得到 zip 和 dmg 各一个，里面是同一个应用；dmg 用 `diskutil image` 制作（APFS 格式），打包的电脑上没有这个命令时改用 `hdiutil`；只想用现有的应用重新做 dmg，运行 `node mac/scripts/dmg.mjs`。打包后用 `gh release create mac-v<版本> <zip> <dmg> --prerelease --latest=false`。

**Mac 版只能发预发布版。** 本仓库的 Release 同时给 Windows 版做自动更新，客户端只取最新正式版；Mac 版一旦标成正式版，它们就检查不到更新了。发完用 `gh api repos/WyattCode/rigguard/releases/latest --jq .tag_name` 确认仍是 Windows 的 `v*` 版本。

## 读什么

- `engine/space.ts`：只量大小。不进入 `~/Library/Containers` 和 `Group Containers`，跳过聊天软件的缓存文件夹，不跟随链接、不跨卷，硬链接只算一次。读不到写“没有权限”，不写 0。
- `engine/agents.ts`：读 `LaunchAgents`、`LaunchDaemons` 和应用内嵌组件。只运行 `plutil` 和 `launchctl` 的 `list` / `print` / `print-disabled`。
- 渲染进程开启沙盒，只能调用 `app/preload.ts` 里列出的几个接口；界面只传编号，不传路径和命令。

## 改什么

- `engine/clean.ts`：能删的位置全写在这里（崩溃记录和两周没写过的日志、浏览器缓存、开发工具缓存、不可用的模拟器、废纸篓）。文件夹本身保留，路径上有链接就整个不碰。只删确认前量过的那些（按路径和 inode 认），按实际少掉的报告。
- `engine/toggle.ts`：只处理 `~/Library/LaunchAgents`。先把原状态写进记录，再 `launchctl disable` / `bootout`，然后读回核对；读不到原状态就不改。配置文件不动。恢复时即使配置文件不在了，也先解除禁用。
- `engine/records.ts`：记录文件在应用数据目录；损坏时停止一切改动，不覆盖它。清理前先写一条“未完成”记录，写不进去就不删。
- `app/access.ts`：更新后旧的“完全磁盘访问权限”记录会失效。点“清掉旧记录并继续…”时运行 `tccutil reset SystemPolicyAllFiles com.wyattcode.isweep`，只清 iSweep 自己的记录。
- 程序已经不在的启动项配置移到废纸篓，不直接删。外接盘上的程序（包括经链接指过去的）不算“不在”。

## 试用

用编造的主目录启动，界面读不到你的个人文件，也不会执行系统改动。清理只删这个目录里的内容；但“卸载残留的启动项”会把这个目录里的配置文件移进你真实的废纸篓，试用时不要勾它：

```bash
npm run mac:build && ISWEEP_HOME=/path/to/fake-home mac/node_modules/.bin/electron mac/dist/main.cjs
```

## 已知限制

- 关闭和恢复在 macOS 27 上用临时测试项验证过；还没有经过一次真实的注销或重启。
- “缓存和日志”显示的是全部应用缓存，能勾选清理的只有其中的浏览器和开发工具缓存。
- 可用空间不含 macOS 可自动腾出的部分，会比访达显示的小。
- APFS 副本共享存储，各类相加可能大于实际占用，界面会说明。
- 应用内嵌组件的开关状态需要管理员权限才能读，这里不猜，引导到系统设置。
- 在终端里启动时，macOS 的授权提示记在终端名下；打包签名后才记在 iSweep 名下。
- 授权引导卡片（`app/guide.ts`、`ui/Guide.tsx`，位置算法在 `shared/place.ts`）从源码启动时拖出去的是 Electron.app，不是 iSweep；要试真实的授权流程，得用打包后的应用。
- 后台项显示应用自己的图标；找不到对应应用（只有一个启动项配置）时用首字母色块。
