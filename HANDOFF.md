# iGuard 交接文档

更新日期：2026-12-24。当前版本：**v1.7.1**。

iGuard（旧名 RigGuard）是一个 Windows 11 电脑体检和提速工具：找出开机启动和后台占用的程序，让用户决定关不关，改动可以撤销。技术栈：Electron 33、React 18、TypeScript、Tailwind 3。

- 仓库：https://github.com/WyattCode/rigguard （**公开**，提交任何内容前都当作对外发布）
- 发布页：https://github.com/WyattCode/rigguard/releases
- 分支：只用 `main`

## 当前状态

| 项目 | 内容 |
|---|---|
| 版本 | v1.7.1，标签 `v1.7.1` |
| 安装包 | `iGuard-Setup-1.7.1-x64.exe`，84,962,002 字节 |
| SHA-256 | `4ee3b1eb90a7326ab1dd5b0186d159859bd2c9ba04d38f21fd9c6c77799ab4c0` |
| 自动更新 | 已确认能从 GitHub 下载到 1.7.1，文件与发布的一致 |

1.7.0 界面整体重做（数据磁贴，深浅跟随系统），并修正了结果页的成败判断。1.7.1 换成石墨薄荷配色和新图标。

## 代码在哪里

| 位置 | 内容 |
|---|---|
| `electron/engine/scanner.ts`、`inventory.ts` | 体检：进程、开机启动项、后台程序、缓存、硬件 |
| `electron/engine/executor.ts` | 执行和撤销；执行前写快照和 `rollback.ps1` |
| `electron/engine/config.ts` | 设置、白名单、已拦住的程序 |
| `electron/main.ts`、`background.ts`、`updater.ts` | 窗口、托盘守护、自动更新 |
| `src/lib/diagnose.ts` | 判断规则：建议什么、默认勾不勾、执行结果算不算成功 |
| `src/pages/`、`src/components/` | 界面；通用组件在 `components/ui.tsx` |
| `src/index.css` | 主题变量和全部组件样式 |
| `build/icon.svg`、`icon-small.svg` | 图标源文件（32 像素及以下用 small）；改完运行 `npm run icons` |
| `build/icon-layers/` | 图标分层文件（默认、深色、单色），将来做 Mac 版用 |

用户数据在 `%APPDATA%\iGuard\`：`config.json`、`history.json`、`targets.json`、`snapshots\`。

## 开发和发版

```bash
npm install
npm run start           # 构建后打开
npm run dist            # 安装包、latest.yml、blockmap
```

发版步骤：

1. `npx tsc --noEmit -p tsconfig.json` 和 `-p tsconfig.electron.json` 通过。
2. 提交改动；`npm version x.y.z --no-git-tag-version`，提交 `chore: release vx.y.z`。
3. 打附注标签 `vx.y.z`，推送 `main` 和标签。
4. `npx electron-builder --win nsis --publish never -c.directories.output=release/vx.y.z`
5. 打开打包版，逐页看一遍。
6. `gh release create`，**三个文件都要传**：安装包、`.blockmap`、`latest.yml`。少传 `latest.yml` 自动更新会失效。

注意：

- 发布即推送给已安装 1.6.0 及以上版本的用户（除非他们关了自动更新）。
- `package.json` 里的 `appId` 沿用旧名，不要改，否则新版会装成另一个程序。
- 提交用 GitHub 的 noreply 身份，不要带个人邮箱。
- 版本说明用英文，写清新增、修复、未验证和安装提示。

## 设计和行为约定

- 配色是“石墨薄荷”。薄荷色只表示“能省下来的部分”和主要按钮。
- 薄荷色段和灰色段要靠明暗就能分开（色弱用户看得出），改颜色后转灰度检查一遍。
- 界面只显示量得到的数字。开机秒数需要管理员权限才能读到，所以显示内存占用；体检没有进度数据，所以只显示已用秒数。
- 用系统字体，应用要能离线使用。
- 打开应用不自动体检。
- 可能正在用的程序（有托盘图标、用户取消过勾选、占用高的进程）默认不勾选。聊天软件、驱动和受保护项目不建议处理。
- 结束进程和删除文件不能撤销，界面上要标明。
- 结果页按电脑的实际状态判断（`outcomeOf`），不能用“建议列表里没有了”当作成功。

## 测试方法

仓库里没有测试框架，验证脚本是临时写的，没有入库。可复用的做法：

- **隔离数据**：启动时把环境变量 `APPDATA` 指到空目录，并加 `--user-data-dir`。
- **驱动界面**：加 `--remote-debugging-port=9333`，用 Chrome DevTools 协议点击、截图、查布局。
- **执行和撤销**：在当前用户的 `Run` 注册表项里造两个假启动项，只勾它们，执行、撤销，最后删掉。执行前先确认勾中的只有这两个。
- **不真改电脑走不到的页面**（处理中、结果、失败、无异常）：用假数据单独渲染 `HomePage`。
- 布局要看 1200×800、最小窗口 940×620、缩放 150%，深浅两色。

## 还没有验证的

- 需要管理员权限的改动没有在新界面上执行过：拦住后台程序、性能优化、清理系统目录。
- 安装、覆盖升级、卸载的完整流程。
- 新图标在任务栏和托盘上的实际显示。
- 装给“所有用户”时的自动更新。
- 一种少见的安装方式（脚本直接启动安装器做全新静默安装）在 1.6.0 测试时崩溃过，原因没查出。
- 聊天软件不建议拦住的规则，只用名称测过。

## 已知限制

- 安装包没有代码签名，Windows 会拦一下（点“更多信息”再点“仍要运行”）。
- 1.5.1 及更早版本不会自己更新，要手动装一次。
- 卸载不会恢复已经关掉的项目，卸载前应先在“更改记录”里恢复，并关掉“开机时自动守护”。
- 有默认勾选问题的 1.5.0 安装包仍可下载。

## 建议下一步

0. 修“没在运行”误报：装在 `C:\\Windows` 下的开机程序（如声卡驱动、安全中心托盘）识别不到进程。
1. 在真实电脑上试一次需要管理员权限的拦截和撤销。
2. 找几个不懂技术的人当面试用，看他们卡在哪里。
3. 卸载时询问是否恢复关掉的项目。
4. 给 `diagnose.ts` 的判断规则补上入库的单元测试。
5. 决定是否购买代码签名证书。
