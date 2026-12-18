#!/usr/bin/env python3
"""Build WeatherKit.WK3.amod (Anywhere module) from WeatherKit-WK3 v3.3.8.

Upstream: https://github.com/patrickyanxxxxx/WeatherKit-WK3/releases/tag/v3.3.8
The Surge bundles (wk3-surge-request/response.bundle.js) expect a Surge-like
runtime ($request/$response/$argument/$done/$httpClient). Each bundle is
wrapped in an Anywhere process(ctx) with an adapter prefix (shim-prefix.js)
and embedded base64-encoded as a script rule, per Anywhere's MITM guide.
The five upstream script entries collapse to two Anywhere rules (one request
rule, one response rule) because Anywhere runs at most one script per
message and each bundle already dispatches on the URL path.
"""
import base64
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
UPSTREAM = ROOT / "upstream"
BUILD = ROOT / "build"
OUT = ROOT / "WeatherKit.WK3.amod"

# Combined patterns. Originals (Surge module):
#   request  airQualityScale, weatherAlerts html ids, weatherAlerts api ids
#   response availability, weather
REQUEST_PATTERN = (
    r"^https?://weatherkit\.apple\.com/api/v[12]/"
    r"(?:airQualityScale/|weatherAlerts\?(?:[^#]*&)?ids="
    r"(?:wk3_[^&#]*|-?[0-9]+(?:\.[0-9]+)?,-?[0-9]+(?:\.[0-9]+)?"
    r"|[a-zA-Z0-9][a-zA-Z0-9_-]*-[0-9]{9})(?:&|$))"
)
RESPONSE_PATTERN = (
    r"^https?://weatherkit\.apple\.com/api/(?:v[12]/availability/|v[23]/weather/)"
)

# (type, name, label, description, default, options-or-None)
# type 0 = free text, 1 = picker. Anywhere parameter names allow only
# letters/digits/underscore, so upstream dotted keys use underscores here
# and the shim maps them back. Defaults mirror the v3.3.8 module defaults
# (internal values; the bundle also accepts the Chinese labels).
PARAMETERS = [
    (0, "DataSets", "[数据集] 处理范围",
     "选择要处理的数据，逗号分隔；留空或 [] 全部保留原数据",
     "airQuality,currentWeather,forecastDaily,forecastHourly,forecastNextHour,locationInfo,news,historicalComparisons,weatherAlerts,weatherChanges", None),
    (0, "Weather_Replace", "[天气] 替换范围",
     "普通天气的替换地区；空气质量单独处理，不受此项限制", "CN", None),
    (1, "Weather_Provider", "[天气] 数据源",
     "ColorfulClouds=彩云，WeatherKit=不替换，QWeather=和风；当前/逐日/逐小时仍用 Apple 数据",
     "ColorfulClouds", "[ColorfulClouds, WeatherKit, QWeather]"),
    (1, "Weather_ReplaceDaily", "[天气] 替换逐日预报",
     "仅 WK2 生效，WK3 保持 false", "false", "[false, true]"),
    (1, "Weather_ReplaceHourly", "[天气] 替换逐小时预报",
     "仅 WK2 生效，WK3 保持 false", "false", "[false, true]"),
    (1, "WeatherAlerts_Provider", "[天气预警] 数据源",
     "QWeatherWeb=和风网页补全原生预警，WeatherKit=保留原数据",
     "QWeatherWeb", "[QWeatherWeb, WeatherKit]"),
    (1, "NextHour_Provider", "[未来一小时降水] 数据源",
     "ColorfulClouds=彩云，WeatherKit=不添加，QWeather=和风",
     "ColorfulClouds", "[ColorfulClouds, WeatherKit, QWeather]"),
    (1, "AirQuality_Current_Index_Provider", "[今日空气指数] 数据源",
     "Calculate=iRingo 内置算法，ColorfulCloudsUS=彩云美标，ColorfulCloudsCN=彩云国标，QWeather=和风",
     "Calculate", "[Calculate, ColorfulCloudsUS, ColorfulCloudsCN, QWeather]"),
    (0, "AirQuality_Current_Index_Replace", "[今日空气指数] 替换目标",
     "要替换的原始标准，逗号分隔；留空或 [] 不替换。Apple 返回美标时需加入 EPA_NowCast",
     "HJ6332012", None),
    (1, "AirQuality_Current_Index_ForceCNPrimaryPollutants", "[今日空气指数] 强制主要污染物",
     "国标指数不超过 50 时仍显示主要污染物", "true", "[true, false]"),
    (1, "AirQuality_Current_Pollutants_Provider", "[今日污染物] 数据源",
     "已有 Apple 污染物优先保留，缺失时用此来源",
     "ColorfulClouds", "[ColorfulClouds, QWeather]"),
    (0, "AirQuality_Current_Pollutants_Units_Replace", "[今日污染物单位] 替换目标",
     "需要转换单位的空气质量标准，逗号分隔；[] 不转换", "[]", None),
    (1, "AirQuality_Current_Pollutants_Units_Mode", "[今日污染物单位] 模式",
     "Scale=跟随标准，None=保留原单位，Force 开头=强制转换",
     "Scale", "[Scale, None, ugm3, EU_ppb, US_ppb, Force_ugm3, Force_EU_ppb, Force_US_ppb]"),
    (1, "AirQuality_Comparison_ReplaceWhenCurrentChange", "[对比昨日] 变化时替换",
     "今日指数变化时是否重新计算昨日对比", "false", "[false, true]"),
    (1, "AirQuality_Comparison_Yesterday_IndexProvider", "[昨日空气指数] 数据源",
     "Calculate=内置算法，ColorfulCloudsUS=彩云美标，ColorfulCloudsCN=彩云国标，QWeather=和风",
     "ColorfulCloudsUS", "[ColorfulCloudsUS, Calculate, ColorfulCloudsCN, QWeather]"),
    (1, "AirQuality_Comparison_Yesterday_PollutantsProvider", "[昨日污染物] 数据源",
     "内置算法计算昨日指数所需的污染物来源", "QWeather", "[QWeather]"),
    (1, "AirQuality_Calculate_Algorithm", "[内置算法] 算法",
     "EU_EAQI=欧盟，WAQI_InstantCast_CN=国标，WAQI_InstantCast_US=美标，UBA=德国，CA_AQHI=加拿大，HK_AQHI=香港，None=不转换",
     "EU_EAQI",
     "[EU_EAQI, WAQI_InstantCast_CN, WAQI_InstantCast_US, UBA, CA_AQHI, HK_AQHI, "
     "WAQI_InstantCast_CN_25_DRAFT, AQHI_Multi_CN, AQHI_Multi_CN_HK, "
     "CN_DEATH_AQHI, CN_DEATH_HK_AQHI, None]"),
    (1, "AirQuality_Calculate_AllowOverRange", "[内置算法] 允许指数超标",
     "允许内置国标/美标指数超过 500", "true", "[true, false]"),
    (0, "API_ColorfulClouds_Token", "[API] 彩云天气令牌",
     "自有彩云令牌；留空使用内置公开令牌", "", None),
    (0, "API_QWeather_Host", "[API] 和风天气主机",
     "和风 API 主机名；使用和风来源时填写", "devapi.qweather.com", None),
    (0, "API_QWeather_Token", "[API] 和风天气令牌",
     "和风 API 令牌；网页预警不需要，自己填", "", None),
    (1, "LogLevel", "[调试] 日志等级",
     "出问题时改 DEBUG 看 Anywhere 日志", "INFO", "[INFO, OFF, ERROR, WARN, DEBUG, ALL]"),
    (0, "HTTP_TIMEOUT_MS", "[网络] 单次请求超时（毫秒）",
     "单次网络请求超时，默认 8000 毫秒", "8000", None),
]


def wrap_bundle(filename: str) -> str:
    prefix = (BUILD / "shim-prefix.js").read_text(encoding="utf-8")
    bundle = (UPSTREAM / filename).read_text(encoding="utf-8")
    return (
        prefix
        + "  try {\n"
        + bundle
        + "\n  } catch (e) {\n"
        + '    Anywhere.log.error("[WK3] bundle failed: " + (e && e.message || e));\n'
        + "    __complete(null);\n"
        + "  }\n"
        + "  await __donePromise;\n"
        + "}\n"
    )


def csv_field(value: str) -> str:
    if "," in value or '"' in value or value != value.strip():
        return '"' + value.replace('"', '""') + '"'
    return value


def main() -> None:
    lines = [
        "# WeatherKit WK3 — Anywhere 模块 (.amod)",
        "# 由 WeatherKit-WK3 v3.3.8 Surge 模块转换：",
        "# https://github.com/patrickyanxxxxx/WeatherKit-WK3/releases/tag/v3.3.8",
        "# 脚本内嵌于本文件（Anywhere 不支持远程脚本地址），更新需重新生成。",
        "",
        "[Module]",
        "name = WeatherKit WK3",
        "description = Apple 天气增强：空气质量指数转换、下一小时雨雪分钟、昨日对比、原生预警详情。启用模块与 MITM 规则集并信任 MITM 证书后，打开 Apple 天气刷新。",
        "",
        "[Routing]",
        "name = WeatherKit 遥测拦截",
        "# 2 = REJECT on first import",
        "routing = 2",
        "2, weather-analytics-events.apple.com",
        "2, tthr.apple.com",
        "2, tether.edge.apple",
        "",
        "[MITM]",
        "name = WeatherKit WK3",
        "hostname = weatherkit.apple.com",
        "# response: drop stale validators the bundle would have removed",
        f"1, 2, {RESPONSE_PATTERN}, ETag",
        f"1, 2, {RESPONSE_PATTERN}, Content-MD5",
    ]
    for label, phase, pattern, filename in [
        ("request", 0, REQUEST_PATTERN, "wk3-surge-request.bundle.js"),
        ("response", 1, RESPONSE_PATTERN, "wk3-surge-response.bundle.js"),
    ]:
        wrapped = wrap_bundle(filename)
        (BUILD / f"wrapped-{label}.js").write_text(wrapped, encoding="utf-8")
        encoded = base64.b64encode(wrapped.encode()).decode()
        lines.append(f"# {label}: {filename} ({len(wrapped.encode())} bytes wrapped)")
        lines.append(f"{phase}, 100, {csv_field(pattern)}, {encoded}")
    lines += ["", "[Parameter]"]
    for ptype, name, label, desc, default, options in PARAMETERS:
        fields = [str(ptype), "0", name, label, desc, default]
        if options:
            fields.append(options)
        lines.append(", ".join(csv_field(f) for f in fields))
    lines.append("")
    text = "\n".join(lines)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8")
    size = OUT.stat().st_size
    print(OUT, size, "bytes")
    # Anywhere rejects modules whose encoded JSON exceeds 900 KB.
    assert size < 900_000, size
    print("under 900 KB module cap:", size, "< 900000")


if __name__ == "__main__":
    main()
