  /* ================= 实时行情（腾讯免费接口，浏览器直接跨域可用） ================= */
  /* 把用户填的代码规范成行情接口认识的写法 */
  function toQuoteCode(raw) {
    if (raw === null || raw === undefined) return "";
    var s = String(raw).trim().toLowerCase().replace(/\s+/g, "");
    if (s === "") return "";
    if (/^(sh|sz|bj|hk|us)[0-9a-z.\-]+$/.test(s)) return s;          // 已带前缀
    if (/^\d{3,5}$/.test(s)) return "hk" + ("00000" + s).slice(-5);   // 港股（3~5 位）
    if (/^\d{6}$/.test(s)) {
      /* 北交所 920xxx 是 2024-08 起启用的新代码段，必须排在「9 → 沪市」前面判，
         否则会被当成沪市代码（920002 → sh920002），实时价与K线全都取不到。 */
      if (/^920/.test(s)) return "bj" + s;      // 北交所新代码段
      if (/^[569]/.test(s)) return "sh" + s;    // 沪市 A/B股（900xxx 是沪B）、基金
      if (/^[0123]/.test(s)) return "sz" + s;   // 深市 A/B股、基金
      if (/^[48]/.test(s)) return "bj" + s;     // 北交所存量代码段（43/83/87/88）
      return "sh" + s;
    }
    if (/^[a-z][a-z.\-]{0,9}$/.test(s)) return "us" + s.toUpperCase(); // 美股
    return "";
  }
  function qKey(code) { return String(code === null || code === undefined ? "" : code).toLowerCase(); }
  /* 价格显示：默认 2 位小数；若 2 位会丢精度（如 0.056）则用 3 位 */
  function priceStr(n) {
    if (!isFinite(n)) return "";
    var dec = Math.abs(n * 100 - Math.round(n * 100)) < 1e-9 ? 2 : 3;
    return n.toFixed(dec);
  }
  function nowTimeStr() {
    var d = new Date(), p = function (x) { return (x < 10 ? "0" : "") + x; };
    return p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
  }
  /* 行情缓存：qKey -> {name, price, prevClose, pct, time} */
  var quotes = {};

  /* ============================================================
     取行情原文：优先 fetch，被拦时自动退回 script 标签
     ------------------------------------------------------------
     这个接口返回的本来就是 JS 赋值语句：
         v_sh600519="1~贵州茅台~600519~1264.96~...";
     所以完全可以用 script 标签加载（它的 src 指向该地址）—— 而**脚本标签不受 CORS 限制**，
     于是「fetch 被跨域策略 / 受限的嵌入页面拦掉」这种情况能自动救回来。
     （file:// 打开的页面 Origin 是 null，有些浏览器/安全软件会拦这类请求。）

     quoteVia 记录这次实际走通的通道，用于在状态栏如实说明：
       "fetch" = 正常 ; "script" = 备用方式 ; "" = 两条都不通（真·网络问题）
     ============================================================ */
  var quoteVia = "";

  function loadQuoteText(url, keys) {
    function viaScript() {
      return new Promise(function (resolve, reject) {
        var el = document.createElement("script");
        el.charset = "gbk";                 // 接口是 GBK，不声明中文名会乱码
        el.src = url;
        var settled = false;
        function finish(err) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (el.parentNode) el.parentNode.removeChild(el);
          if (err) { reject(err); return; }
          /* 脚本把值挂在 window.v_xxx 上，拼回与 fetch 一致的文本格式再交给解析 */
          var txt = "";
          keys.forEach(function (k) {
            var v = window["v_" + k];
            if (typeof v !== "string") v = window["v_" + String(k).toLowerCase()];
            if (typeof v !== "string") v = window["v_" + String(k).toUpperCase()];
            if (typeof v === "string") {
              txt += 'v_' + k + '="' + v + '";';
              try { delete window["v_" + k]; } catch (e) {}
            }
          });
          if (!txt) { reject(new Error("备用方式没取到数据")); return; }
          quoteVia = "script";
          resolve(txt);
        }
        var timer = setTimeout(function () { finish(new Error("加载超时")); }, 8000);
        el.onload = function () { finish(null); };
        el.onerror = function () { finish(new Error("脚本加载失败")); };
        document.head.appendChild(el);
      });
    }

    if (typeof fetch !== "function") return viaScript();
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res.arrayBuffer();
    }).then(function (buf) {
      /* 接口返回 GBK 编码，必须显式用 gbk 解码，否则中文名乱码 */
      quoteVia = "fetch";
      return new TextDecoder("gbk").decode(buf);
    }).catch(function () {
      return viaScript();                   // fetch 这条路走不通，改用脚本标签
    });
  }

  function parseQuoteLines(txt, fn) {
    var out = {};
    txt.split(";").forEach(function (line) {
      var m = line.match(/v_([\w.\-]+)="([^"]*)"/);
      if (!m) return;
      fn(out, qKey(m[1]), m[2]);
    });
    return out;
  }

  function fetchQuotes(codes) {
    var url = "https://qt.gtimg.cn/q=" + codes.join(",");
    return loadQuoteText(url, codes).then(function (txt) {
      return parseQuoteLines(txt, function (out, key, body) {
        var f = body.split("~");
        var price = num(f[3]);
        if (!(price > 0)) return;               // 停牌 / 代码无效
        out[key] = {
          name: f[1] || "", price: price, prevClose: num(f[4]),
          pct: num(f[32]), time: f[30] || ""
        };
      });
    });
  }

  /* 国际大宗商品（原油 / 贵金属）：同一域名，但返回是逗号分隔，字段位置也不同。
     实测字段：0=现价 1=涨跌幅% 2=买价 3=卖价 4=最高 5=最低 6=行情时间
               7=昨收 8=今开 12=日期 13=名称 */
  function fetchCommodities() {
    var keys = COMMODITIES.map(function (m) { return m.key; });
    var url = "https://qt.gtimg.cn/q=" + keys.join(",");
    return loadQuoteText(url, keys).then(function (txt) {
      return parseQuoteLines(txt, function (out, key, body) {
        var c = body.split(",");
        var price = num(c[0]);
        if (!(price > 0)) return;              // 休市 / 代码无效
        out[key] = {
          name: c[13] || "", price: price, pct: num(c[1]), prevClose: num(c[7]),
          open: num(c[8]), high: num(c[4]), low: num(c[5]),
          time: c[6] || "", date: c[12] || ""
        };
      });
    });
  }

  /* ---------- 侧栏商品的渲染与刷新 ---------- */
  function renderCommodities() {
    var box = $("#commRows");
    if (!box) return;
    box.innerHTML = COMMODITIES.map(function (m) {
      var q = state.comm.q[m.key];
      var price = q ? q.price : NaN, pct = q ? q.pct : NaN;
      var tip = m.label + "（" + (q && q.name ? q.name : m.sub) + "）";
      if (q) {
        tip += "　昨收 " + nf.format(q.prevClose) + "　今开 " + nf.format(q.open) +
          "　最高 " + nf.format(q.high) + "　最低 " + nf.format(q.low) +
          (q.time ? "　行情时间 " + q.time : "");
      }
      tip += "　· 腾讯行情免费接口，仅供参考";
      return '<div class="comm-row" title="' + tip.replace(/"/g, "&quot;") + '">' +
        '<div class="cl"><span class="cn">' + m.label + '</span><span class="cs">' + m.sub + "</span></div>" +
        '<div class="cv"><span class="cp">' + (isFinite(price) ? nf.format(price) : "—") + "</span>" +
        '<span class="cc ' + (isFinite(pct) ? cls(pct) : "flat") + '">' +
        (isFinite(pct) ? (pct > 0 ? "+" : "") + pct.toFixed(2) + "%" : "—") + "</span></div>" +
        "</div>";
    }).join("");
    paintCommNote();
  }

  function paintCommNote(text, isErr) {
    var note = $("#commNote");
    if (!note) return;
    if (text) {
      note.textContent = text;
      note.className = "comm-note" + (isErr ? " warnc" : "");
      return;
    }
    var any = COMMODITIES.some(function (m) { return state.comm.q[m.key]; });
    if (!any) {
      note.textContent = "尚未刷新 · 点右侧 ⟳ 取价";
      note.className = "comm-note";
      return;
    }
    note.textContent = "上次更新 " + isoHhmm(state.comm.updatedAt) + "（点 ⟳ 刷新）";
    note.className = "comm-note";
  }
  function isoHhmm(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return "—";
    var p = function (x) { return (x < 10 ? "0" : "") + x; };
    return p(d.getHours()) + ":" + p(d.getMinutes());
  }

  var commRefreshing = false;
  function refreshCommodities() {
    if (commRefreshing) return;
    commRefreshing = true;
    paintCommNote("刷新中…", false);
    fetchCommodities().then(function (res) {
      var hit = 0;
      COMMODITIES.forEach(function (m) {
        var q = res[qKey(m.key)];
        if (q) { state.comm.q[m.key] = q; hit++; }
      });
      if (hit) state.comm.updatedAt = new Date().toISOString();
      save();
      renderCommodities();
      if (hit === COMMODITIES.length) {
        paintCommNote("更新于 " + nowTimeStr() +
          (quoteVia === "script" ? " · 备用取数方式" : ""), false);
      } else if (hit) {
        paintCommNote("更新于 " + nowTimeStr() + " · " + hit + "/" + COMMODITIES.length + " 个取到", true);
      } else {
        paintCommNote("未取到数据（接口可能被拦截）", true);
      }
    }).catch(function (e) {
      /* 失败只改提示文案，保留上一次的价格，不要把面板清空 */
      paintCommNote("刷新失败：" + ((e && e.message) ? e.message : e) + "（保留上次价格）", true);
      renderCommodities();
    }).then(function () { commRefreshing = false; });
  }

  function setVisibleInput(stockId, field, value) {
    var tr = tbody.querySelector('tr.stock-row[data-id="' + stockId + '"]');
    if (!tr) return;
    var el = tr.querySelector('[data-k="' + field + '"]');
    if (el && el.value !== value) el.value = value;
  }

  /* ============================================================
     高低位看板 + 观察池
     ------------------------------------------------------------
     用途：周频高低切换时，判断「相近板块里谁在高位、谁在低位」。
     每支股票（含观察池里的候选）显示：现价在近 N 日高低区间里的位置（分位）、
     距 N 日最高/最低的百分比、现价与 MA5/MA10/MA30 的关系。

     数据源：新浪财经日K（scale=240）。**该接口没有 CORS 头**，
     浏览器 fetch 必被拦，所以走脚本标签通道（返回 var <名>=(数组)）。

     覆盖范围（2026-10-12 实测，改这段前请重测）：
       · 沪 / 深（sh/sz）：✓ 正常，含 ma_price5/10/30
       · 北交所 920xxx 段：✓ 正常（2024-08 起启用的新代码段）
       · 北交所存量代码段 43/83/87/88xxxx：✗ 拿不到可靠历史 ——
         新浪只给到 2025-09-30 就停更，且价格与现价严重不符（实测 430047 新浪末条 25.24，
         腾讯现价 8.17）；腾讯 fqkline 对该段直接返回空数组；网易历史接口 502。
         所以这些代码**明确判为不支持**，宁可显示「暂无历史K线源」也不用错数据算分位。
       · 港股 / 美股：✗ 接口返回 null。
     实时价（腾讯 qt.gtimg.cn）对北交所各段都正常，所以这些股票只是没有分位，
     现价 / 涨跌幅照样能看。

     窗口 KLINE_WINDOW = 15 个交易日（用户定的口径）；取数多取一些（KLINE_FETCH），
     以后改窗口只改这一个数字。分位 =（现价 − 区间最低）÷（区间最高 − 最低）× 100，
     现价用实时价（比最后收盘价新）；突破区间高/低点时按 100/0 显示并标注「创N日新高/新低」。
     K线缓存存 state.kline（行情快照，同 state.comm，故意不进备份 JSON）。
     ============================================================ */
  var KLINE_WINDOW = 15;
  var KLINE_FETCH = 60;
  var KLINE_TTL = 5 * 60 * 1000;        // 5 分钟内不重复拉同一支
  var kRefreshing = false;

  var jsonpSeq = 0;
  function loadJsonp(makeUrl, timeoutMs) {
    return new Promise(function (resolve, reject) {
      var name = "plk" + (++jsonpSeq) + "_" + String(Date.now()).slice(-6);
      var el = document.createElement("script");
      el.charset = "gbk";
      el.src = makeUrl(name);
      var settled = false;
      function finish(err) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (el.parentNode) el.parentNode.removeChild(el);
        if (err) { reject(err); return; }
        var v = window[name];
        try { delete window[name]; } catch (e2) {}
        if (v === undefined || v === null) { reject(new Error("接口没返回数据")); return; }
        resolve(v);
      }
      var timer = setTimeout(function () { finish(new Error("加载超时")); }, timeoutMs || 9000);
      el.onload = function () { finish(null); };
      el.onerror = function () { finish(new Error("脚本加载失败")); };
      document.head.appendChild(el);
    });
  }

  function fetchKline(qcode) {
    return loadJsonp(function (name) {
      return "https://money.finance.sina.com.cn/quotes_service/api/jsonp_v2.php/var%20" +
        name + "=/CN_MarketData.getKLineData?symbol=" + qcode +
        "&scale=240&datalen=" + KLINE_FETCH;
    }).then(function (arr) {
      var bars = (Array.isArray(arr) ? arr : []).map(function (b) {
        return { day: String(b.day || ""), open: num(b.open), high: num(b.high),
          low: num(b.low), close: num(b.close), ma5: num(b.ma_price5),
          ma10: num(b.ma_price10), ma30: num(b.ma_price30) };
      }).filter(function (b) { return b.close > 0 && b.day; });
      if (bars.length === 0) throw new Error("没取到K线数据");
      return bars;
    });
  }

  /* 能不能算 15 日分位（=有没有可靠的历史日K）。
     沪/深 + 北交所 920 段可以；北交所存量代码段与港股/美股都不行。
     判定依据与实测记录见文件上方「高低位看板」那段注释。 */
  function klineSupported(qcode) {
    var c = String(qcode || "");
    if (/^(sh|sz)\d{6}$/.test(c)) return true;
    if (/^bj920\d{3}$/.test(c)) return true;
    return false;
  }
  /* 不支持时给人话解释（看板里直接显示这句） */
  function klineWhy(qcode) {
    var c = String(qcode || "");
    if (/^bj\d/.test(c)) return "北交所老代码段暂无历史K线源";
    if (/^hk\d/.test(c)) return "港股不支持历史K线";
    if (/^us/.test(c)) return "美股不支持历史K线";
    return "该代码不支持历史K线";
  }
