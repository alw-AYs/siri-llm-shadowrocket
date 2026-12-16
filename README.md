# siri-llm · Shadowrocket 版

把 Siri 的通用问答和画图改成用你自己的大模型（基于 [githubdulong/Script → BabyBackup/siri-llm](https://github.com/githubdulong/Script/tree/master/BabyBackup/siri-llm) 1.6.2，MIT），新增 Shadowrocket 适配。支持 Siri 对话、写作工具「撰写」、视觉智能、画图、追问和网页设置面板。

## 安装（Shadowrocket）

1. 打开 HTTPS 解密并信任证书。
2. Shadowrocket → 配置 → 模块 → 右上角 `+`，粘贴下面链接添加模块：

   ```
   https://raw.githubusercontent.com/pop0629/siri-llm-shadowrocket/main/siri-llm/Siri.LLM.rocket.module
   ```

3. 模块详情里改参数（`#!arguments`），或在设置面板里改：iOS 设置 → 千问 → 反馈与申诉。

`[MITM]` 已 `%APPEND%` 三个主机名，脚本路径指向本仓库 `siri-llm/dist/` 下的 `.js`。

## 文件

- `siri-llm/Siri.LLM.rocket.module` —— Shadowrocket 模块（模块参数表 + 4 个 http-request 脚本 + MITM）
- `siri-llm/dist/SiriLLM.{request,account,image,web}.js` —— 打包后的脚本
- `siri-llm/src/`、`siri-llm/test/` —— 源码与测试（`test/shadowrocket-*.test.mjs` 是新增的）

## 与上游的差别

- `src/platform.mjs` 用 `typeof $rocket !== "undefined"` 识别 Shadowrocket
- `src/deps.mjs`：Shadowrocket 的 `$persistentStore` 删除键写空串；`$httpClient` 的字符串错误包成 Error
- `src/module.mjs` + `build.mjs`：新增 `renderRocket()` 生成 `.rocket.module`
- `src/web-client.mjs`：设置面板的 Shadowrocket 文案

参数与 Surge 版一致：`Provider`、各家 `XxxKey/XxxModel`、`RelayURL/RelayKey/RelayModel/RelayFormat`、`ImageProvider/ImageModel`、`EnableChat/EnableCompose/EnableVision/EnableAccount`、`Timeout`、`Policy`、`LogLevel` 等；密钥必须是开发者平台的 API Key。

## 测试

```bash
cd siri-llm && npm ci && chmod +x node_modules/@esbuild/linux-arm64/bin/esbuild
node --test test/shadowrocket-runtime.test.mjs test/shadowrocket-module.test.mjs
```

已通过模拟 Shadowrocket 环境验证，**未在真机上验证**。
