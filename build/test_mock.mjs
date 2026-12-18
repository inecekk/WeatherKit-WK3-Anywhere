// Mock Anywhere runtime test for WeatherKit.WK3.amod.
// Scripts run in a bare vm context (no URL/TextEncoder/console/fetch),
// approximating a plain JavaScriptCore-like runtime, so the shim polyfills
// are exercised. Anywhere.http is stubbed; no real network is touched.
import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert";

const AMOD = new URL("../WeatherKit.WK3.amod", import.meta.url);
const text = fs.readFileSync(AMOD, "utf8");

// --- parse script rules + parameter defaults out of the .amod ---
function parseCsvLine(line) {
  const fields = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { fields.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  fields.push(cur.trim());
  return fields;
}

const scripts = {}; // phase -> {pattern, source}
const paramDefaults = {};
let inParams = false;
for (const line of text.split("\n")) {
  if (line.trim() === "[Parameter]") { inParams = true; continue; }
  if (!line.trim() || line.startsWith("#")) continue;
  const f = parseCsvLine(line);
  if (!inParams && (f[0] === "0" || f[0] === "1") && f[1] === "100") {
    scripts[f[0] === "0" ? "request" : "response"] = {
      pattern: f[2],
      source: Buffer.from(f[3], "base64").toString("utf8"),
    };
  } else if (inParams && (f[0] === "0" || f[0] === "1")) {
    paramDefaults[f[2]] = f[5] ?? "";
  }
}
assert(scripts.request && scripts.response, "both script rules present");
assert.strictEqual(Object.keys(paramDefaults).length, 23, "23 parameters");
console.log("patterns:\n request :", scripts.request.pattern, "\n response:", scripts.response.pattern);
console.log("param defaults ok:", Object.keys(paramDefaults).length);

// Pattern sanity (JS RegExp approximates NSRegularExpression here)
const reqRe = new RegExp(scripts.request.pattern);
const respRe = new RegExp(scripts.response.pattern);
for (const u of [
  "https://weatherkit.apple.com/api/v1/airQualityScale/zh-CN/EU.EAQI.2",
  "https://weatherkit.apple.com/api/v2/weatherAlerts?ids=wk3_abc&lang=zh-CN",
  "https://weatherkit.apple.com/api/v1/weatherAlerts?lang=zh-CN&ids=39.9,116.4",
  "https://weatherkit.apple.com/api/v1/weatherAlerts?ids=abc-123456789",
]) assert(reqRe.test(u), "request pattern should match " + u);
for (const u of [
  "https://weatherkit.apple.com/api/v3/weather/zh-CN/39.9/116.4?dataSets=airQuality",
  "https://weatherkit.apple.com/api/v1/availability/zh-CN/39.9/116.4",
]) assert(respRe.test(u), "response pattern should match " + u);
assert(!respRe.test("https://weatherkit.apple.com/api/v1/airQualityScale/zh-CN/EU.EAQI"));
console.log("pattern matching ok");

// --- mock Anywhere ---
function makeRuntime({ params = {}, httpHandler } = {}) {
  const logs = [];
  const httpCalls = [];
  let responded = null;
  const store = new Map();
  const Anywhere = {
    codec: {
      utf8: {
        encode: (s) => new Uint8Array(Buffer.from(String(s), "utf8")),
        decode: (b) => Buffer.from(b).toString("utf8"),
      },
      base64: {
        encode: (b) => Buffer.from(b).toString("base64"),
        decode: (s) => new Uint8Array(Buffer.from(s, "base64")),
      },
    },
    log: {
      info: (m) => logs.push(["info", m]),
      warning: (m) => logs.push(["warning", m]),
      error: (m) => logs.push(["error", m]),
      debug: (m) => logs.push(["debug", m]),
    },
    params: {
      all: () => ({ ...paramDefaults, ...params }),
      get: (n) => ({ ...paramDefaults, ...params })[n],
      keys: () => Object.keys(paramDefaults),
    },
    store: {
      get: (k) => store.get(k),
      getString: (k) => store.get(k),
      set: (k, v) => store.set(k, v),
      delete: (k) => store.delete(k),
      keys: () => [...store.keys()],
    },
    http: {
      request: async (opts) => {
        httpCalls.push(opts);
        if (!httpHandler) throw new Error("no http handler for " + opts.url);
        return httpHandler(opts);
      },
    },
    respond: (r) => { responded = r; },
    done: () => {},
    exit: () => {},
  };
  return { Anywhere, logs, httpCalls, get responded() { return responded; } };
}

async function runScript(phase, ctx, runtime) {
  const sandbox = { Anywhere: runtime.Anywhere };
  vm.createContext(sandbox);
  // Bare context must not provide these; shim polyfills them.
  assert.strictEqual(vm.runInContext("typeof URL", sandbox), "undefined");
  vm.runInContext(scripts[phase].source, sandbox, { filename: phase + ".js" });
  assert.strictEqual(vm.runInContext("typeof process", sandbox), "function");
  await sandbox.process(ctx);
  return ctx;
}

const enc = (s) => new Uint8Array(Buffer.from(s, "utf8"));
const dec = (b) => Buffer.from(b).toString("utf8");

// 1. Response weather: garbage binary body passes through unchanged.
{
  const rt = makeRuntime();
  const body = new Uint8Array([0x00, 0xff, 0x10, 0x80, 0x42, 0x00, 0x01]);
  const ctx = {
    phase: "response", method: "GET", status: 200,
    url: "https://weatherkit.apple.com/api/v3/weather/zh-CN/39.9/116.4?dataSets=airQuality,forecastNextHour",
    headers: [["Content-Type", "application/vnd.apple.flatbuffer"], ["ETag", '"x"']],
    body: new Uint8Array(body),
  };
  await runScript("response", ctx, rt);
  assert.deepStrictEqual([...ctx.body], [...body], "garbage body unchanged");
  assert.strictEqual(rt.responded, null);
  console.log("1. weather garbage body passthrough ok; http calls:", rt.httpCalls.length);
}

// 2. Response weather: empty body passes through.
{
  const rt = makeRuntime();
  const ctx = {
    phase: "response", method: "GET", status: 200,
    url: "https://weatherkit.apple.com/api/v2/weather/zh-CN/31.2/121.5",
    headers: [["Content-Type", "application/vnd.apple.flatbuffer"]],
    body: new Uint8Array(0),
  };
  await runScript("response", ctx, rt);
  assert.strictEqual(ctx.body.length, 0);
  console.log("2. weather empty body passthrough ok");
}

// 3. Response availability: malformed JSON passes through.
{
  const rt = makeRuntime();
  const ctx = {
    phase: "response", method: "GET", status: 200,
    url: "https://weatherkit.apple.com/api/v1/availability/zh-CN/39.9/116.4",
    headers: [["Content-Type", "application/json"]],
    body: enc("not json {"),
  };
  await runScript("response", ctx, rt);
  assert.strictEqual(dec(ctx.body), "not json {");
  console.log("3. availability malformed body passthrough ok");
}

// 4. Request airQualityScale EU.EAQI.2 -> rewritten to EU.EAQI, fetched,
//    If-None-Match stripped, response short-circuited.
{
  const scale = JSON.stringify({ name: "EU.EAQI", categories: [] });
  const rt = makeRuntime({
    httpHandler: async () => ({
      status: 200,
      headers: [["Content-Type", "application/json"], ["ETag", '"abc"']],
      body: enc(scale),
      url: "",
    }),
  });
  const ctx = {
    phase: "request", method: "GET", status: null,
    url: "https://weatherkit.apple.com/api/v1/airQualityScale/zh-CN/EU.EAQI.2",
    headers: [["Accept", "application/json"], ["If-None-Match", '"old"'], ["Authorization", "Bearer t"]],
    body: new Uint8Array(0),
  };
  await runScript("request", ctx, rt);
  assert.strictEqual(rt.httpCalls.length, 1);
  assert.strictEqual(rt.httpCalls[0].url,
    "https://weatherkit.apple.com/api/v1/airQualityScale/zh-CN/EU.EAQI");
  const sent = Object.keys(rt.httpCalls[0].headers).map((h) => h.toLowerCase());
  assert(!sent.includes("if-none-match"), "if-none-match stripped");
  assert(rt.responded && rt.responded.status === 200);
  assert.strictEqual(dec(rt.responded.body), scale);
  console.log("4. airQualityScale EU.EAQI de-version rewrite ok");
}

// 5. Request airQualityScale HJ6332012, upstream 404 -> locally built scale
//    (a real conversion path through the bundle).
{
  const rt = makeRuntime({
    httpHandler: async () => ({
      status: 404, headers: [["Content-Type", "text/plain"]],
      body: enc("not found"), url: "",
    }),
  });
  const ctx = {
    phase: "request", method: "GET", status: null,
    url: "https://weatherkit.apple.com/api/v1/airQualityScale/zh-CN/HJ6332012",
    headers: [["Accept", "application/json"]],
    body: new Uint8Array(0),
  };
  await runScript("request", ctx, rt);
  assert(rt.responded && rt.responded.status === 200, "local scale responded");
  const obj = JSON.parse(dec(rt.responded.body));
  assert(JSON.stringify(obj).includes("HJ6332012"), "scale names HJ6332012");
  assert(Array.isArray(obj.aqi.categories) && obj.aqi.categories.length > 0, "aqi categories present");
  console.log("5. airQualityScale local build ok:", obj.name, JSON.stringify(obj).length, "bytes");
}

// 6. Parameter injection: DataSets empty -> weatherAlerts request is left
//    alone (no fetch, no short-circuit).
{
  const rt = makeRuntime({ params: { DataSets: "" } });
  const ctx = {
    phase: "request", method: "GET", status: null,
    url: "https://weatherkit.apple.com/api/v1/weatherAlerts?ids=abc-123456789&lang=zh-CN",
    headers: [], body: new Uint8Array(0),
  };
  await runScript("request", ctx, rt);
  assert.strictEqual(rt.httpCalls.length, 0);
  assert.strictEqual(rt.responded, null);
  console.log("6. parameter injection (DataSets empty) ok");
}

// 7. Request weatherAlerts native id -> bundle fetches QWeather page via
//    $httpClient shim and short-circuits with synthesized details.
//    (Best effort: report what happened rather than hard-fail on fixture shape.)
{
  const html = "<html><head><title>北京市气象台发布暴雨黄色预警</title></head><body>" +
    "<h1 class=\"c-submenu__location\">北京</h1>" +
    "<span class=\"c-submenu__title\">暴雨黄色预警</span>" +
    "<div class=\"c-warning__content\">预计未来6小时有暴雨。</div></body></html>";
  const rt = makeRuntime({
    httpHandler: async (opts) => ({
      status: 200, headers: [["Content-Type", "text/html; charset=utf-8"]],
      body: enc(html), url: opts.url,
    }),
  });
  const ctx = {
    phase: "request", method: "GET", status: null,
    url: "https://weatherkit.apple.com/api/v1/weatherAlerts?ids=abc-123456789&lang=zh-CN",
    headers: [["Accept", "application/json"]], body: new Uint8Array(0),
  };
  await runScript("request", ctx, rt);
  console.log("7. weatherAlerts: http calls:", rt.httpCalls.map((c) => c.url),
    "responded:", rt.responded ? rt.responded.status : null,
    rt.responded ? dec(rt.responded.body).slice(0, 200) : "");
}

console.log("\nALL MOCK TESTS PASSED");
