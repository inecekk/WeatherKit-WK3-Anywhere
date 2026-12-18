# WeatherKit-WK3-Anywhere

把 [WeatherKit-WK3 v3.3.8](https://github.com/patrickyanxxxxx/WeatherKit-WK3/releases/tag/v3.3.8)
（Surge 版）转换为 [Anywhere](https://github.com/NodePassProject/Anywhere)
的 `.amod` 模块，给 Apple 自带天气做增强：

- 空气质量指数转换（11 种内置算法，默认欧盟 EAQI）
- 下一小时雨雪分钟预报
- 空气质量昨日对比
- 原生天气预警详情补全

当前、逐日、逐小时天气仍使用 Apple 原始数据。

## 安装

订阅链接（Anywhere 模块订阅里添加）：

```
https://raw.githubusercontent.com/inecekk/WeatherKit-WK3-Anywhere/main/WeatherKit.WK3.amod
```

或点深链直接导入：

```
anywhere://add-module?link=https%3A%2F%2Fraw.githubusercontent.com%2Finecekk%2FWeatherKit-WK3-Anywhere%2Fmain%2FWeatherKit.WK3.amod
```

导入后：

1. 启用模块和里面的 MITM 规则集
2. 安装并完全信任 Anywhere 的 MITM 证书
3. 保持 Anywhere 连接，打开 Apple 天气刷新

## 参数

23 项参数与上游模块一致（Anywhere 参数名不允许点号，模块里用下划线版，
如 `AirQuality_Calculate_Algorithm`）。默认不用改：

- 今日空气指数：内置算法，默认欧盟 EAQI（`EU_EAQI`）
- 想看国标：算法改 `WAQI_InstantCast_CN`；美标改 `WAQI_InstantCast_US`
- 指数替换目标默认 `HJ6332012`（这是 Apple 返回的**原始标准**；
  若 Apple 返回美标且没转换，再加入 `EPA_NowCast`）
- 分钟雨雪、缺失污染物用彩云，预警用和风网页，Token 默认留空；
  改用和风 API 来源时自己填 `API_QWeather_Host` / `API_QWeather_Token`

## 原理

上游 5 条脚本实际只用两个 bundle（request / response），bundle 自己按
URL 路径分发，所以合并成 Anywhere 的请求、响应各一条 script 规则，
脚本 base64 内嵌（Anywhere 不支持远程脚本地址）。
`build/shim-prefix.js` 在 Anywhere API 上模拟 Surge 运行时
（`$request` / `$response` / `$done` / `$httpClient` / `$argument`），
响应体以字节形式处理，WK3 二进制 flatbuffer 不经文本转换。

## 限制

- **未真机验证**：mock 测试通过（`build/test_mock.mjs`），文档依据
  Anywhere 仓库 main 分支的 MITM / Module / Routing 说明；
  真实 WK3 响应的转换效果以真机为准。
- **QUIC 风险**：上游靠拒绝 QUIC 把 HTTP/3 逼回 TCP 才能 MITM，
  Anywhere 路由规则没有协议条件、无法表达。若 Apple 天气走 QUIC
  且当前节点支持 UDP，模块会静默不生效（天气本身正常）。
  不生效时看 Anywhere 日志有没有 `[WK3]` 相关行：完全没有多半是
  QUIC 绕过或 MITM 未启用。
- 脚本内嵌，不跟随上游更新；上游发新版需重跑构建。
- 响应状态码和大部分响应头 Anywhere 脚本改不了（ETag / Content-MD5
  删除用声明式规则补上）；airQualityScale 的 URL 改写由 shim 代发请求。
- 不包含上游实验阶段的一小时降水雷达地图。

## 重建与测试

```sh
# upstream/ 里放目标版本的 Surge bundle 与模块文件
python3 build/build_amod.py   # 生成 WeatherKit.WK3.amod
node build/test_mock.mjs      # mock Anywhere 运行时测试
```

## 出处与许可证

- 上游项目：[patrickyanxxxxx/WeatherKit-WK3](https://github.com/patrickyanxxxxx/WeatherKit-WK3)
  v3.3.8（其本身基于 NSRingo/WeatherKit iRingo 项目），
  `upstream/` 下为其 Surge 版原文件，版权归上游作者。
- 本仓库的转换脚本与模块按 Apache License 2.0 发布，见 [LICENSE](LICENSE)。
