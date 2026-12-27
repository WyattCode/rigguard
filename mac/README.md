# iSweep for Mac（只读版）

查看硬盘空间被什么占了、有哪些第三方后台项。**不删除、不关闭任何东西，不联网。**
产品定义和界面定稿见 [docs/macos/产品定义.md](../docs/macos/产品定义.md)。

```bash
npm ci
npm run mac:start      # 构建并启动
npm run mac:test       # 引擎测试（需要 macOS 和 Node 22.6+）
npm run mac:typecheck
```

## 读什么

- `engine/space.ts`：只量大小。不进入 `~/Library/Containers` 和 `Group Containers`，跳过聊天软件的缓存文件夹，不跟随链接、不跨卷，硬链接只算一次。读不到写“没有权限”，不写 0。
- `engine/agents.ts`：读 `LaunchAgents`、`LaunchDaemons` 和应用内嵌组件。只运行 `plutil` 和 `launchctl` 的 `list` / `print` / `print-disabled`。
- 渲染进程开启沙盒，只能调用 `app/preload.ts` 里列出的几个接口；“在访达中显示”只接受编号，不接受路径。

## 已知限制

- 可用空间不含 macOS 可自动腾出的部分，会比访达显示的小。
- APFS 副本共享存储，各类相加可能大于实际占用，界面会说明。
- 应用内嵌组件的开关状态需要管理员权限才能读，这里不猜，引导到系统设置。
- 在终端里启动时，macOS 的授权提示记在终端名下；打包签名后才记在 iSweep 名下。
