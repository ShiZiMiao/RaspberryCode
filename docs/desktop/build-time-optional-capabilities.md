# 桌面构建期可选能力

## 目标

以下能力由构建期配置决定是否启用，未配置时一律关闭：

| 能力 | 配置项 | 关闭时的行为 |
| --- | --- | --- |
| ARMS RUM 上报 | `RASPBERRYCODE_ARMS_RUM_ENDPOINT` | 主进程与渲染进程的 ARMS SDK 以 `enable: false` 初始化，不产生上报 |
| 事件上报（数仓） | `RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT` | 遥测事件在发送前直接返回 |
| 分享 / 远程控制设备注册 | `RASPBERRYCODE_SHARE_REGISTRATION_TOKEN` | 首次分享/远控无法自动注册设备：`createRemoteControlLink` 报 `remote control is not configured`，被控 relay 不连接 |

这样同一份源码可以产出"默认不上报、不联网远控"的构建，也可以产出启用这些能力的正式构建，
不需要在源码里写死上报地址或 bootstrap token。

> 历史说明：「自动更新」（`RASPBERRYCODE_AUTO_UPDATE` / `__RASPBERRYCODE_AUTO_UPDATE_ENABLED__`）曾是第三项
> 构建期能力；客户端自动更新随订阅体系一并拆除，该开关已无消费方，配置项一并移除。

## 配置来源与优先级

1. 构建进程的环境变量。显式设置为空字符串表示关闭。
2. `config/private/build-defaults.json`。只存在于本机/内部仓库，开源导出不包含（已在 `.gitignore` 忽略）。
3. 以上都没有时关闭。

分享注册 token 在首次使用时由桌面端调用 `/api/v1/devices/register` 换取设备密钥；它只用于设备注册，
不直接作为分享 API 凭据（设备密钥由 `ICredentialService` 持久化）。构建期之外仍可用运行时环境变量
`RASPBERRYCODE_SHARE_REGISTRATION_TOKEN` 兜底。

## 所有者与数据流

```
环境变量 / config/private/build-defaults.json
        │ scripts/build-time-config.mjs（唯一解析入口）
        ▼
desktop tsup（main、host、preload）与 desktop vite（renderer）的 define
        │ __RASPBERRYCODE_ARMS_RUM_ENDPOINT__ / __RASPBERRYCODE_TELEMETRY_REPORT_ENDPOINT__
        │ __RASPBERRYCODE_SHARE_REGISTRATION_TOKEN__
        ▼
@raspberrycode/shared env 常量 ── 运行时代码只读这些常量
```

- 未注入 define 的环境（测试、其他 bundle）得到关闭值；vitest 为测试注入固定的事件上报端点，以便验证上报链路。
- 分享注册 token 的消费方在 host（session 服务与 relay），artifacts 在 `out/host`；
  `pnpm release:gate` 会核验 host 产物确实带上了该值，避免发布版远控静默不可用。
- Agent 的 OTLP 遥测沿用既有机制，由打包环境的 `RASPBERRYCODE_PACKAGED_AGENT_OTEL_*` 注入，不在本文件范围内。

## 验收

1. 存在私有默认配置时，构建结果与改造前一致：ARMS、事件上报均启用，地址不变，分享/远控可用。
2. 没有私有默认配置、也没有环境变量时，三项均关闭：无上报，分享/远控报 `remote control is not configured`。
3. 环境变量优先于私有默认配置，显式空字符串可以关闭单项能力。
4. `pnpm release:gate` 在分享注册 token 为空、或 host 产物未带上该值时拒绝发版。
5. 类型检查、Lint 与相关单测通过。
