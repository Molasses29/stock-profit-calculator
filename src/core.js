  var KEY = "stock-pl-calculator-v4";
  var KEY_OLD = ["stock-pl-calculator-v3", "stock-pl-calculator-v2"];
  var $ = function (s) { return document.querySelector(s); };
  var tbody = $("#tbody");
  var hbody = $("#hbody");

  var DEF_FEES = { commBuy: 0.01, commSell: 0.01, stamp: 0.05, transfer: 0, minComm: 0 };
  /* 盈亏提醒：profit / loss 都是"幅度"（正数），0 表示该方向不提醒；
     plan = 是否启用「止损 / 目标到线提醒」（默认开，只对填了止损或目标的头寸生效） */
  var DEF_ALERT = { on: false, profit: 0, loss: 0, plan: true };
  /* 分位提醒：low / high 是 15 日分位的百分比阈值（0~100） */
  var DEF_KLINE = { on: false, low: 25, high: 75 };
  function normalizeAlert(o) {
    o = o && typeof o === "object" ? o : {};
    return {
      on: !!o.on,
      profit: Math.max(0, num(o.profit) || 0),
      loss: Math.max(0, num(o.loss) || 0),
      plan: o.plan !== false            // 止损/目标提醒默认开
    };
  }
  function normalizeKlineAlert(o) {
    o = o && typeof o === "object" ? o : {};
    function clamp(v, d) { var n = num(v); return isFinite(n) ? Math.min(100, Math.max(0, n)) : d; }
    return { on: !!o.on, low: clamp(o.low, DEF_KLINE.low), high: clamp(o.high, DEF_KLINE.high) };
  }
  var DEF_SETTINGS = { auto: false, interval: 30, alert: DEF_ALERT, kline: DEF_KLINE };
  /* 闩锁表（按行情代码存布尔）：分位提醒触发过一次就不再弹，回到线内 5 个百分点才重新武装 */
  function normLatchMap(x) {
    var out = {};
    if (x && typeof x === "object") Object.keys(x).forEach(function (k) { out[k] = !!x[k]; });
    return out;
  }

  /* 侧栏的国际大宗商品。接口代码用腾讯行情，注意这类品种的返回格式是「逗号分隔」，
     和 A股/港股/美股 的「~ 分隔」完全不同，解析要走 fetchCommodities。
     hf_CL 接口里的名字是「纽约原油」，即 NYMEX WTI 轻质原油。 */
  var COMMODITIES = [
    { key: "hf_CL",  label: "WTI 原油",  sub: "NYMEX" },
    { key: "hf_OIL", label: "布伦特原油", sub: "ICE" },
    { key: "hf_XAU", label: "伦敦金现",  sub: "XAU/USD" }
  ];

  var state = { fees: Object.assign({}, DEF_FEES), settings: Object.assign({}, DEF_SETTINGS),
                stocks: [], hist: [], recovery: [], lastBackupAt: "", comm: { updatedAt: "", q: {} },
                watch: [],
                /* 两股涨跌差：只存两个代码（用户配置，进备份 JSON） */
                pair: { a: "", b: "" },
                /* K线缓存（行情快照，同 state.comm，故意不进备份 JSON） */
                kline: { updatedAt: "", d: {} },
                /* 提醒的「已触发」闩锁：触发过一次就不再重复弹窗，回到线内才重新武装。
                   只存本地，故意不进备份 JSON（属于运行状态，不是用户数据）。
                   pm = 止损/目标提醒的闩锁，键形如 "<股票id>:s"（止损）/"<股票id>:t"（目标） */
                alertState: { p: false, l: false, k: { low: {}, high: {} }, pm: {} } };
  /* 深拷一层，避免 settings.alert / settings.kline 与默认对象共用同一个引用 */
  state.settings.alert = normalizeAlert(state.settings.alert);
  state.settings.kline = normalizeKlineAlert(state.settings.kline);
  var seq = 0;
  var uid = function (p) { return (p || "x") + (++seq) + Date.now().toString(36); };

  var nf = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  var EPS = 1e-6;

  /* ================= 工具 ================= */
  function num(v) {
    if (v === null || v === undefined) return NaN;
    var s = String(v).replace(/[,，\s%]/g, "");
    if (s === "" || s === "-") return NaN;
    var n = Number(s);
    return isFinite(n) ? n : NaN;
  }
  function normalizeFees(fees) {
    var out = {};
    Object.keys(DEF_FEES).forEach(function (k) {
      var v = num(fees && fees[k]);
      out[k] = isFinite(v) && v >= 0 ? v : DEF_FEES[k];
    });
    return out;
  }
  function money(n, withSign) {
    if (!isFinite(n)) return "—";
    var sign = withSign ? (n > 0 ? "+" : (n < 0 ? "-" : "")) : "";
    return sign + "¥" + nf.format(Math.abs(n));
  }
  function yuan(n) { return isFinite(n) ? "¥" + nf.format(n) : "—"; }
  /* 每股价格保留 3 位小数（含费成本 / 开仓均价常有多位精度，与券商 App 展示习惯一致） */
  function price3(n) { return isFinite(n) ? "¥" + n.toFixed(3) : "—"; }
  /* 强制清盘里的均价展示：最多 4 位小数（均价常除不尽），末尾多余的 0 去掉，
     但至少保留 2 位 —— 否则 ¥145.0000 会显示成 ¥145，看起来不像价格。 */
  function pexact(n) {
    if (!isFinite(n)) return "—";
    var t = n.toFixed(4).replace(/0+$/, "");
    var i = t.indexOf(".");
    if (i < 0) return t + ".00";
    return t.length - i - 1 < 2 ? n.toFixed(2) : t;
  }
  function pct(n) {
    if (!isFinite(n)) return "—";
    return (n > 0 ? "+" : "") + (n * 100).toFixed(2) + "%";
  }
  function fmtQty(n) {
    if (!isFinite(n)) return "0";
    return nf.format(Math.round(n * 10000) / 10000).replace(/\.00$/, "");
  }
  function cls(n) {
    if (!isFinite(n) || Math.abs(n) < 0.005) return "flat";
    return n > 0 ? "up" : "down";
  }
  function r2(x) { return roundedProduct(x, 100) / 100; }
  function qtyEq(a, b) { return Math.abs(a - b) < EPS; }
  function todayStr() {
    var d = new Date(), p = function (x) { return (x < 10 ? "0" : "") + x; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }
  function esc(s) { return '"' + String(s === undefined || s === null ? "" : s).replace(/"/g, '""') + '"'; }
  function nameHtml(s) { return s ? String(s).replace(/[<>&]/g, "") : '<span style="color:#b3bcc9">未命名</span>'; }
  function isShort(s) { return s.dir === "short"; }
  function dirName(s) { return isShort(s) ? "空头" : "多头"; }
  function dirPill(dir, asButton) {
    var sh = dir === "short";
    var title = sh ? "做空：先卖出开仓、后买入平仓（点击切换为多头）" : "做多：先买入建仓、后卖出平仓（点击切换为空头）";
    var t = sh ? "空" : "多";
    if (asButton) return '<button class="dir ' + (sh ? "short" : "long") + '" title="' + title + '">' + t + '</button>';
    return '<span class="dir ' + (sh ? "short" : "long") + '" title="' + (sh ? "做空" : "做多") + '">' + t + '</span>';
  }
