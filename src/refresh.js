  var refreshing = false;
  function refreshQuotes(manual) {
    if (refreshing) return;
    var statusEl = $("#qstatus");
    var codes = [], groups = {};
    state.stocks.forEach(function (s) {
      var c = toQuoteCode(s.code);
      if (!c) return;
      if (!groups[c]) { groups[c] = []; codes.push(c); }
      groups[c].push(s);
    });
    /* 观察池的股票也要取实时价（看板的「现价」和涨跌列要用）；
       它们没有持仓成本，只参与显示，不进任何盈亏统计 */
    state.watch.forEach(function (w) {
      var c = toQuoteCode(w.code);
      if (!c) return;
      if (!groups[c]) { groups[c] = []; codes.push(c); }
      groups[c].push(w);
    });
    /* 两股涨跌差面板的两只也一起取价（它们不属于持仓/观察池，没有 groups） */
    pairCodes().forEach(function (c) {
      if (codes.indexOf(c) < 0) codes.push(c);
    });

    if (codes.length === 0) {
      statusEl.textContent = "没有可刷新的股票代码";
      statusEl.className = "qstatus";
      refreshCommodities();          // 持仓没填代码时，侧栏商品照样刷新
      if (manual) {
        alert("还没有可刷新的股票代码。\n\n请在「代码」栏填入：\n· A股 6 位代码，如 600519、000001、300750\n· 带前缀的其他市场，如 hk00700、usAAPL、bj430047\n\n填好后点「刷新现价」即可。\n\n（右侧国际大宗商品不受影响，已单独刷新）");
      }
      return;
    }

    var pairRequest = pairCodes().length ? beginPair(true) : null;
    refreshing = true;
    statusEl.textContent = "刷新中…";
    statusEl.className = "qstatus loading";
    /* 商品与股票并行请求：商品失败不影响股票状态栏，反之亦然 */
    refreshCommodities();
    /* K线每天才变一次：只在手动刷新时跟着拉（自动刷新用缓存，免得高频打接口） */
    if (manual) refreshWatchKlines(false);

    fetchQuotes(codes).then(function (res) {
      var hit = 0, miss = [], namesFilled = 0;
      /* 写入行情缓存（合并，取不到的代码保留上次的行情） */
      Object.keys(res).forEach(function (k) { quotes[k] = res[k]; });
      codes.forEach(function (code) {
        var q = res[qKey(code)];
        if (!q) { miss.push(code); return; }
        hit++;
        /* 两股涨跌差的两只没有 groups（它们不是持仓/观察池），这里要容错 */
        (groups[code] || []).forEach(function (s) {
          if (toQuoteCode(s.code) !== code) return;
          var v = priceStr(q.price);
          s.cur = v;
          if (!String(s.name || "").trim() && q.name) { s.name = q.name; namesFilled++; }
          setVisibleInput(s.id, "cur", v);
          setVisibleInput(s.id, "name", s.name || "");
        });
      });
      save();
      refreshAll();
      renderWatchPanel();          // 看板的「现价」列要用刚取到的实时价
      finishPair(pairRequest, res);
      statusEl.textContent = "更新于 " + nowTimeStr() + " · " + hit + " 只成功" +
        (miss.length ? " · 未取到 " + miss.join("、") : "") +
        (namesFilled ? " · 补全名称 " + namesFilled + " 个" : "") +
        (quoteVia === "script" ? " · 已改用备用取数方式" : "");
      statusEl.className = "qstatus " + (miss.length ? "err" : "ok");
      /* 取到新价格后检查提醒线（闩锁保证不会每次刷新都弹） */
      checkAlerts();
      checkPlanAlerts();          // 止损 / 目标线用的是刚取到的价
    }).catch(function (e) {
      finishPair(pairRequest, null);
      /* 两条取数通道都失败 —— 这时候基本可以断定是网络 / 代理 / 安全软件的问题，
         而不是页面环境限制（那种情况备用方式能救回来）。 */
      statusEl.textContent = "刷新失败：" + ((e && e.message) ? e.message : e) +
        "（fetch 与备用方式都不通：检查网络 / 代理 / 安全软件，或是否离线）";
      statusEl.title = "正常取数走 fetch；被跨域或环境限制拦掉时会自动改用 script 标签" +
        "（该接口返回的本就是 JS 赋值语句，脚本加载不受 CORS 限制）。\n" +
        "两种方式都失败，通常意味着请求根本没发出去：断网、需要代理、或安全软件拦截了 qt.gtimg.cn。";
      statusEl.className = "qstatus err";
    }).then(function () { refreshing = false; });
  }

  /* 自动刷新（页面切到后台时暂停请求，避免无意义流量） */
  var quoteTimer = null;
  function applyAutoRefresh() {
    if (quoteTimer) { clearInterval(quoteTimer); quoteTimer = null; }
    if (!state.settings.auto) return;
    var sec = Math.max(5, num(state.settings.interval) || 30);
    quoteTimer = setInterval(function () {
      if (document.hidden) return;
      refreshQuotes(false);
    }, sec * 1000);
  }
