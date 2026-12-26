  /* ================= 其他按钮 ================= */
  $("#add-long").addEventListener("click", function () { addStock({ focus: true, dir: "long" }); });
  $("#add-short").addEventListener("click", function () { addStock({ focus: true, dir: "short" }); });

  $("#expand-all").addEventListener("click", function () {
    var anyClosed = state.stocks.some(function (s) { return !s.expanded; });
    state.stocks.forEach(function (s) { s.expanded = anyClosed; });
    save();
    renderTable();
    this.textContent = anyClosed ? "全部收起" : "全部展开";
  });

  $("#reset").addEventListener("click", function () {
    if (state.stocks.length === 0) { alert("持仓表已经是空的。"); return; }
    if (!confirm("确定要清空持仓表吗？（已完成交易记录不受影响）\n\n清空后可在「误删恢复」中找回。")) return;
    if (!rememberRemoval("stocks", state.stocks, "清空持仓")) return;
    state.stocks = [];
    save();
    renderTable();
  });

  /* 手工改完输入框（当前价、批次价格/股数）再检查提醒。
     用 change（失焦/回车触发）而不是 input，避免边打字边弹窗。 */
  tbody.addEventListener("change", function (e) {
    var el = e.target;
    if (!el || !el.classList || !el.classList.contains("f")) return;
    checkAlerts();
    checkPlanAlerts();       // 改了止损价 / 目标价 / 当前价，可能当场就越线
  });

  $("#clear-hist").addEventListener("click", function () {
    if (state.hist.length === 0) { alert("还没有任何已完成记录。"); return; }
    var total = 0;
    state.hist.forEach(function (h) { total += h.net; });
    if (!confirm("确定要删除全部 " + state.hist.length + " 条已完成记录吗？\n\n当前累计已实现收益 " +
      money(total, true) + "\n\n清空后可在「误删恢复」中找回。")) return;
    if (!rememberRemoval("hist", state.hist, "清空交易记录")) return;
    state.hist = [];
    save();
    renderHist();
  });

  /* ================= 启动 ================= */
  function boot() {
    if (!load()) {
      state.fees = Object.assign({}, DEF_FEES);
      state.settings = Object.assign({}, DEF_SETTINGS);
      state.stocks = [
        { id: uid("s"), name: "示例 · 贵州茅台（做多）", code: "600519", cur: "1270.00",
          dir: "long", expanded: false,
          buys: [ { id: uid("l"), price: "1200.00", qty: "100" },
                  { id: uid("l"), price: "1230.00", qty: "100" } ],
          sells: [ { id: uid("l"), price: "1290.00", qty: "50" } ] },
        { id: uid("s"), name: "示例 · 融券卖空（做空）", code: "000001", cur: "11.86",
          dir: "short", expanded: true,
          buys: [ { id: uid("l"), price: "11.80", qty: "400" } ],
          sells: [ { id: uid("l"), price: "12.50", qty: "1000" } ] }
      ];
      state.hist = [];
    }
    paintFees();
    paintAlertSettings();
    paintKlineSettings();
    renderRecovery();
    renderTable();
    renderHist();
    renderCommodities();
    renderWatchPanel();
    paintPairInputs();

    /* 实时行情控件 */
    paintSettings();
    paintBackupStatus();
    $("#refresh").addEventListener("click", function () { refreshQuotes(true); });
    $("#commRefresh").addEventListener("click", function () { refreshCommodities(); });
    /* 两股涨跌差：输入框改完（失焦 / 回车）就存盘并立刻取这两只的价 */
    [["a", "pair-a"], ["b", "pair-b"]].forEach(function (p) {
      var el = $("#" + p[1]);
      if (!el) return;
      el.addEventListener("change", function () {
        state.pair[p[0]] = String(el.value || "").trim();
        save();
        refreshPair();
      });
      el.addEventListener("keydown", function (e) {
        if (e.key === "Enter") { e.preventDefault(); el.blur(); }
      });
    });
    var pr = $("#pairRefresh");
    if (pr) pr.addEventListener("click", function () { refreshPair(); });
    $("#watch-add").addEventListener("click", addWatch);
    $("#watch-code").addEventListener("keydown", function (e) {
      if (e.key === "Enter") { e.preventDefault(); addWatch(); }
    });
    $("#watch-refresh").addEventListener("click", function () { refreshWatchKlines(true); });
    $("#watchBody").addEventListener("click", function (e) {
      var del = e.target.closest(".wdel");
      if (del) {
        var tr = del.closest("tr");
        var id = tr ? tr.getAttribute("data-id") : "";
        var isClosed = del.getAttribute("data-tag") === "已平仓";
        if (id && confirm(isClosed
          ? "把这支已平仓股票从看板移除？\n\n只是不再盯着它的高低位，已完成交易记录与盈亏统计都不受影响。"
          : "从观察池移除这支股票？（不影响持仓表和任何记录）")) removeWatch(id);
        return;
      }
      /* 板块标签：点击弹出修改框（持仓 / 观察都可以打） */
      var sec = e.target.closest(".wsec");
      if (sec) {
        var id2 = sec.getAttribute("data-id"), tag = sec.getAttribute("data-tag");
        var cur = "";
        (tag === "持仓" ? state.stocks : state.watch).some(function (x) {
          if (x.id === id2) { cur = x.sec || ""; return true; }
          return false;
        });
        var v = prompt("板块标签（如：PCB、光模块；留空清除）：", cur);
        if (v !== null) setSec(tag, id2, v);
      }
    });
    /* 分位提醒设置：用 change（失焦/回车）而不是 input，避免输数过程中就弹窗 */
    $("#kalert-on").addEventListener("change", function () {
      state.settings.kline.on = !!this.checked;
      save();
      if (state.settings.kline.on) checkKlineAlerts();
    });
    $("#kalert-low").addEventListener("change", function () {
      var v = num(this.value);
      state.settings.kline.low = isFinite(v) ? Math.min(100, Math.max(0, v)) : 25;
      this.value = state.settings.kline.low;
      save();
    });
    $("#kalert-high").addEventListener("change", function () {
      var v = num(this.value);
      state.settings.kline.high = isFinite(v) ? Math.min(100, Math.max(0, v)) : 75;
      this.value = state.settings.kline.high;
      save();
    });
    /* 打开页面时：K线缓存是空的就拉一次（有缓存就先用，等手动刷新再更新）；
       缓存还新鲜就不重拉，但分位提醒要先用缓存查一遍（闩锁保证不会重复弹） */
    (function () {
      var need = false;
      watchList().forEach(function (it) {
        if (klineSupported(it.code) && klineAged(state.kline.d[it.code])) need = true;
      });
      if (need) refreshWatchKlines(false);
      else checkKlineAlerts();
    })();
    $("#autoq").addEventListener("change", function () {
      state.settings.auto = !!this.checked;
      save();
      applyAutoRefresh();
      if (state.settings.auto) refreshQuotes(false);
    });
    $("#qinterval").addEventListener("change", function () {
      state.settings.interval = num(this.value) || 30;
      save();
      applyAutoRefresh();
    });
    applyAutoRefresh();
    if (state.settings.auto) refreshQuotes(false);

    /* 页面从后台切回时，若开了自动刷新就立即补一次 */
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.settings.auto) refreshQuotes(false);
    });

    /* 启动时按已有数据先检查一次提醒；若开了自动刷新则等取到新价后再查，
       避免拿上一次的旧价格弹窗（闩锁会保证不会重复弹） */
    if (!state.settings.auto) { checkAlerts(); checkPlanAlerts(); }
  }

  boot();

  /* ================= PWA：Service Worker 注册 =================
     只在线上的 https（或本机调试的 localhost / 127.0.0.1）注册。
     file:// 双击打开时不注册 —— 保持"单文件、零依赖、离线可用"的原有用法。
     注册失败不影响任何功能（只是少了「断网也能打开」这层缓存）。 */
  if ("serviceWorker" in navigator &&
      (location.protocol === "https:" || location.hostname === "localhost" ||
       location.hostname === "127.0.0.1")) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }
