// Anywhere adapter for WeatherKit-WK3 v3.3.8 (upstream Surge bundles).
// The upstream bundle is appended after this prefix, inside process(ctx).
// Surge runtime surface used by the bundles: $request, $response, $argument,
// $environment, $done, $httpClient, console, URL, TextEncoder/TextDecoder.
// No $persistentStore / $notification / timers are used upstream.
async function process(ctx) {
  const __phase = ctx.phase || "request";
  const __headersObj = (pairs) => {
    const out = {};
    for (const pair of pairs || []) {
      const name = pair[0], value = pair[1];
      if (out[name] === undefined) out[name] = value;
      else out[name] += ", " + value;
    }
    return out;
  };
  const __headersPairs = (obj) => {
    const out = [];
    for (const [name, value] of Object.entries(obj || {})) {
      if (value === undefined || value === null || typeof value === "function") continue;
      const lower = name.toLowerCase();
      if (lower === "content-length" || lower === "content-encoding" ||
          lower === "transfer-encoding" || lower === "connection") continue;
      if (Array.isArray(value)) for (const v of value) out.push([name, String(v)]);
      else out.push([name, String(value)]);
    }
    return out;
  };
  const __latin1Decode = (bytes) => {
    let s = "";
    const CHUNK = 8192;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return s;
  };
  const __bodyBytes = (body) => {
    if (body == null) return new Uint8Array(0);
    if (typeof body === "string") return Anywhere.codec.utf8.encode(body);
    if (body instanceof ArrayBuffer) return new Uint8Array(body);
    if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    return Anywhere.codec.utf8.encode(String(body));
  };

  // --- console -> Anywhere.log (WK3 logs are the main diagnostic surface) ---
  const __fmt = (a) => {
    if (typeof a === "string") return a;
    if (a instanceof Error) return a.stack || a.message || String(a);
    try { return JSON.stringify(a); } catch (e) { return String(a); }
  };
  globalThis.console = {
    log: (...a) => Anywhere.log.info(a.map(__fmt).join(" ")),
    info: (...a) => Anywhere.log.info(a.map(__fmt).join(" ")),
    warn: (...a) => Anywhere.log.warning(a.map(__fmt).join(" ")),
    error: (...a) => Anywhere.log.error(a.map(__fmt).join(" ")),
    debug: (...a) => Anywhere.log.debug(a.map(__fmt).join(" "))
  };

  // --- TextEncoder/TextDecoder polyfills (only when missing) ---
  if (typeof globalThis.TextEncoder === "undefined") {
    globalThis.TextEncoder = class {
      encode(text) { return Anywhere.codec.utf8.encode(String(text == null ? "" : text)); }
    };
  }
  if (typeof globalThis.TextDecoder === "undefined") {
    globalThis.TextDecoder = class {
      constructor(label, options) { this.fatal = !!(options && options.fatal); }
      decode(bytes) {
        const b = bytes == null ? new Uint8Array(0)
          : bytes instanceof ArrayBuffer ? new Uint8Array(bytes)
          : ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
          : new Uint8Array(bytes);
        if (this.fatal) {
          // Strict UTF-8 validation; Anywhere's codec never throws.
          let i = 0;
          while (i < b.length) {
            const c = b[i];
            const len = c < 0x80 ? 1 : (c & 0xe0) === 0xc0 ? 2 : (c & 0xf0) === 0xe0 ? 3 : (c & 0xf8) === 0xf0 ? 4 : 0;
            if (!len || i + len > b.length) throw new TypeError("Invalid UTF-8");
            for (let j = 1; j < len; j++) if ((b[i + j] & 0xc0) !== 0x80) throw new TypeError("Invalid UTF-8");
            i += len;
          }
        }
        return Anywhere.codec.utf8.decode(b);
      }
    };
  }

  // --- URL / URLSearchParams polyfills (only when missing; bare JSC has
  // neither, Surge's webview engine and browsers do). Covers the subset
  // WK3 uses: hostname/pathname/search/hash/origin/searchParams/toString.
  if (typeof globalThis.URLSearchParams === "undefined") {
    const __enc = (s) => encodeURIComponent(String(s)).replace(/%20/g, "+");
    const __dec = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, " ")); } catch (e) { return String(s); } };
    globalThis.URLSearchParams = class {
      constructor(init) {
        this._pairs = [];
        if (typeof init === "string") {
          const q = init.startsWith("?") ? init.slice(1) : init;
          if (q) for (const part of q.split("&")) {
            if (!part) continue;
            const eq = part.indexOf("=");
            if (eq < 0) this._pairs.push([__dec(part), ""]);
            else this._pairs.push([__dec(part.slice(0, eq)), __dec(part.slice(eq + 1))]);
          }
        } else if (init && typeof init === "object") {
          for (const [k, v] of Object.entries(init)) this._pairs.push([String(k), String(v)]);
        }
      }
      get(name) { const p = this._pairs.find(([k]) => k === name); return p ? p[1] : null; }
      getAll(name) { return this._pairs.filter(([k]) => k === name).map(([, v]) => v); }
      has(name) { return this._pairs.some(([k]) => k === name); }
      set(name, value) {
        let done = false;
        this._pairs = this._pairs.filter(([k]) => {
          if (k !== name) return true;
          if (done) return false;
          done = true; return true;
        });
        const p = this._pairs.find(([k]) => k === name);
        if (p) p[1] = String(value); else this._pairs.push([String(name), String(value)]);
      }
      append(name, value) { this._pairs.push([String(name), String(value)]); }
      delete(name) { this._pairs = this._pairs.filter(([k]) => k !== name); }
      toString() { return this._pairs.map(([k, v]) => __enc(k) + "=" + __enc(v)).join("&"); }
      entries() { return this._pairs.map((p) => [p[0], p[1]])[Symbol.iterator](); }
      keys() { return this._pairs.map((p) => p[0])[Symbol.iterator](); }
      values() { return this._pairs.map((p) => p[1])[Symbol.iterator](); }
      forEach(cb) { for (const [k, v] of this._pairs) cb(v, k, this); }
      [Symbol.iterator]() { return this.entries(); }
    };
  }
  if (typeof globalThis.URL === "undefined") {
    globalThis.URL = class {
      constructor(url, base) {
        let s = String(url);
        if (base && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s)) {
          const b = new globalThis.URL(String(base));
          s = s.startsWith("//") ? b.protocol + s
            : s.startsWith("/") ? b.origin + s
            : b.origin + b.pathname.replace(/[^/]*$/, "") + s;
        }
        const m = /^([a-zA-Z][a-zA-Z0-9+.-]*:)(\/\/([^/?#]*))?([^?#]*)(\?[^#]*)?(#.*)?$/.exec(s);
        if (!m) throw new TypeError("Invalid URL: " + s);
        this.protocol = m[1].toLowerCase();
        const authority = m[3] || "";
        const at = authority.lastIndexOf("@");
        this.username = at >= 0 ? authority.slice(0, at).split(":")[0] : "";
        this.password = at >= 0 ? (authority.slice(0, at).split(":")[1] || "") : "";
        const hostPort = at >= 0 ? authority.slice(at + 1) : authority;
        const colon = hostPort.lastIndexOf(":");
        const hasPort = colon > hostPort.lastIndexOf("]") && /^\d+$/.test(hostPort.slice(colon + 1));
        this.hostname = (hasPort ? hostPort.slice(0, colon) : hostPort).toLowerCase();
        this.port = hasPort ? hostPort.slice(colon + 1) : "";
        this.host = this.port ? this.hostname + ":" + this.port : this.hostname;
        this._pathname = m[4] || (authority ? "/" : "");
        this.hash = m[6] || "";
        this.searchParams = new globalThis.URLSearchParams(m[5] ? m[5].slice(1) : "");
      }
      get pathname() { return this._pathname; }
      set pathname(v) { v = String(v); this._pathname = v.startsWith("/") || !this.host ? v : "/" + v; }
      get search() { const q = this.searchParams.toString(); return q ? "?" + q : ""; }
      set search(v) { this.searchParams = new globalThis.URLSearchParams(String(v).replace(/^\?/, "")); }
      get origin() { return this.host ? this.protocol + "//" + this.host : "null"; }
      get href() {
        const auth = this.username ? this.username + (this.password ? ":" + this.password : "") + "@" : "";
        return this.protocol + (this.host || auth ? "//" + auth + this.host : "") +
          this._pathname + this.search + this.hash;
      }
      set href(v) { Object.assign(this, new globalThis.URL(String(v))); }
      toString() { return this.href; }
      toJSON() { return this.href; }
    };
  }

  // --- $httpClient on top of Anywhere.http ---
  // WK3 passes timeout in milliseconds (HTTP_TIMEOUT_MS, default 8000) and
  // reads the callback body as text, converting to bytes latin1-style for
  // binary content types. Mirror that: binary content types come back as a
  // latin1 string so bytes survive; everything else is UTF-8 text.
  const __http = (method, options, callback) => {
    (async () => {
      try {
        const headers = Object.assign({}, options.headers || {});
        for (const name of Object.keys(headers)) {
          const lower = name.toLowerCase();
          if (lower === "host" || lower === "content-length" || lower === "connection" ||
              lower === "transfer-encoding" || lower === "accept-encoding" ||
              lower.startsWith("x-surge-")) delete headers[name];
        }
        let body = options.body;
        if (body instanceof ArrayBuffer) body = new Uint8Array(body);
        const timeoutMs = Number(options.timeout) > 0 ? Number(options.timeout) : 8000;
        const resp = await Anywhere.http.request({
          url: options.url,
          method: method.toUpperCase(),
          headers: headers,
          body: body == null ? "" : body,
          timeout: Math.max(1000, Math.min(30000, timeoutMs)),
          redirect: (options.redirect === "error" || options.redirect === "manual" ||
                     options["auto-redirect"] === false) ? "manual" : "follow",
          insecure: options.insecureTls === true ? true : undefined
        });
        const respHeaders = __headersObj(resp.headers);
        const bytes = resp.body || new Uint8Array(0);
        let data;
        if (options["binary-mode"]) data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        else {
          const ct = String(respHeaders["content-type"] || respHeaders["Content-Type"] || "");
          data = /flatbuffer|protobuf|octet-stream/i.test(ct)
            ? __latin1Decode(bytes)
            : Anywhere.codec.utf8.decode(bytes);
        }
        callback(null, { status: resp.status, statusCode: resp.status, headers: respHeaders }, data);
      } catch (e) {
        callback(e && e.message ? e.message : String(e), null, null);
      }
    })();
  };
  globalThis.$httpClient = {
    get: (o, c) => __http("GET", o, c),
    post: (o, c) => __http("POST", o, c),
    put: (o, c) => __http("PUT", o, c),
    delete: (o, c) => __http("DELETE", o, c),
    head: (o, c) => __http("HEAD", o, c),
    patch: (o, c) => __http("PATCH", o, c),
    options: (o, c) => __http("OPTIONS", o, c)
  };

  // --- $argument: Anywhere parameter names cannot contain dots, so the
  // module declares Weather_Replace etc. and we map back to dotted keys.
  const __params = (Anywhere.params && Anywhere.params.all) ? Anywhere.params.all() : {};
  const __argument = {};
  for (const [name, value] of Object.entries(__params)) {
    __argument[name.replace(/_/g, ".")] = value;
  }
  // HTTP_TIMEOUT_MS / LogLevel / DataSets have no dots to restore wrongly:
  // the replace above turns HTTP_TIMEOUT_MS into HTTP.TIMEOUT.MS, fix those.
  for (const key of ["HTTP_TIMEOUT_MS", "LogLevel", "DataSets"]) {
    if (__params[key] !== undefined) {
      delete __argument[key.replace(/_/g, ".")];
      __argument[key] = __params[key];
    }
  }
  globalThis.$argument = __argument;
  globalThis.$environment = { "surge-version": "Anywhere", platform: "Anywhere" };
  globalThis.$script = { name: "WeatherKit-WK3", startTime: Date.now() / 1000 };
  globalThis.$request = {
    url: ctx.url,
    method: ctx.method || "GET",
    headers: __headersObj(ctx.headers),
    body: ctx.body && ctx.body.length ? Anywhere.codec.utf8.decode(ctx.body) : ""
  };
  if (__phase === "response") {
    globalThis.$response = {
      status: ctx.status == null ? 200 : ctx.status,
      statusCode: ctx.status == null ? 200 : ctx.status,
      headers: __headersObj(ctx.headers),
      // Binary-safe: the bundle adapter prefers bodyBytes when present.
      bodyBytes: ctx.body || new Uint8Array(0)
    };
  }

  // --- $done mapping ---
  let __finish;
  const __donePromise = new Promise((resolve) => { __finish = resolve; });
  let __finished = false;
  const __complete = (result) => {
    if (__finished) return;
    __finished = true;
    (async () => {
      try {
        if (result == null || (typeof result === "object" && Object.keys(result).length === 0)) {
          // $done() / $done({}): pass the original message through.
        } else if (__phase === "request" && typeof result.url === "string") {
          // Surge request URL rewrite (airQualityScale EU.EAQI de-versioning).
          // Anywhere scripts cannot rewrite the URL, so fetch the rewritten
          // URL ourselves and short-circuit with its response. On failure,
          // fall through and let the original request proceed.
          try {
            const headers = Object.assign({}, result.headers || __headersObj(ctx.headers));
            for (const name of Object.keys(headers)) {
              const lower = name.toLowerCase();
              if (lower === "host" || lower === "content-length" ||
                  lower === "if-none-match" || lower === "accept-encoding") delete headers[name];
            }
            const resp = await Anywhere.http.request({
              url: result.url,
              method: (ctx.method || "GET").toUpperCase(),
              headers: headers,
              body: ctx.body && ctx.body.length ? ctx.body : "",
              timeout: 15000,
              redirect: "follow"
            });
            Anywhere.respond({
              status: resp.status,
              headers: __headersPairs(__headersObj(resp.headers)),
              body: resp.body || new Uint8Array(0)
            });
          } catch (e) {
            Anywhere.log.warning("[WK3] rewritten-URL fetch failed, passing original: " +
              (e && e.message || e));
          }
        } else {
          const resp = result.response || result;
          if (__phase === "request") {
            Anywhere.respond({
              status: resp.status || 200,
              headers: __headersPairs(resp.headers),
              body: __bodyBytes(resp.body)
            });
          } else {
            // Response phase: only ctx.body is adopted by Anywhere. Status
            // and headers stay as upstream sent them; declarative
            // header-delete rules drop the stale ETag/Content-MD5 that the
            // bundle would have removed, and Anywhere re-frames the body
            // (fresh Content-Length, Content-Encoding dropped).
            if (resp.body !== undefined && resp.body !== null) ctx.body = __bodyBytes(resp.body);
            if (resp.status && ctx.status != null && resp.status !== ctx.status) {
              Anywhere.log.warning("[WK3] bundle wanted status " + resp.status +
                ", Anywhere keeps upstream " + ctx.status);
            }
          }
        }
      } catch (e) {
        Anywhere.log.error("[WK3] $done handling failed: " + (e && e.message || e));
      }
      __finish();
    })();
  };
  globalThis.$done = __complete;
  globalThis.$notification = {
    post: (title, subtitle, body) => {
      Anywhere.log.warning("[WK3] " + [title, subtitle, body].filter(Boolean).join(" "));
    }
  };
  globalThis.$notify = globalThis.$notification.post;
  globalThis.$persistentStore = {
    read: (key) => {
      try {
        const v = Anywhere.store.getString(String(key), true);
        return v === undefined ? null : v;
      } catch (e) { return null; }
    },
    write: (value, key) => {
      try {
        if (value == null) Anywhere.store.delete(String(key), true);
        else Anywhere.store.set(String(key), String(value), true);
        return true;
      } catch (e) { return false; }
    }
  };

  // ===== Upstream WeatherKit-WK3 bundle starts here =====
