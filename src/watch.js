  /* 看板里要显示的股票 = 持仓表 + 观察池（持仓的排前面）
     观察池里带 closed 标记的，是「已平仓但想继续盯」的股票（存档时自动留下）。 */

  function watchList() {
    var list = [], seen = {};
    state.stocks.forEach(function (s) {
      var c = toQuoteCode(s.code);
      if (!c || seen[c]) return;
      seen[c] = true;
      list.push({ id: s.id, code: c, name: s.name || "", tag: "持仓", sec: s.sec || "", closed: false });
    });
    state.watch.forEach(function (w) {
      var c = toQuoteCode(w.code);
      if (!c || seen[c]) return;
      seen[c] = true;
      list.push({ id: w.id, code: c, name: w.name || "", sec: w.sec || "",
        tag: w.closed ? "已平仓" : "观察", closed: !!w.closed });
    });
    return list;
  }

  /* 存档（逐笔清盘 / 强制清盘）后把股票留在看板上：
     平仓不等于不再关心它 —— 还要盯着它回落、找机会买回。
     带上板块标签一起转过去，分组和排序才不会散。 */
  function keepOnBoard(s) {
    var code = String((s && s.code) || "").trim();
    var c = toQuoteCode(code);
    if (!c) return false;
    var dup = state.watch.some(function (w) { return toQuoteCode(w.code) === c; });
    if (dup) return false;
    state.watch.push({ id: uid("w"), code: code, name: (s && s.name) || "",
      sec: (s && s.sec) || "", closed: true });
    return true;
  }
  /* 按行情代码找当前价（配对列表的「B 现价」要用） */
  function curPriceOf(code) {
    var q = quotes[qKey(code)];
    return q && q.price > 0 ? q.price : 0;
  }
  /* 按行情代码找个股名称：先看行情接口补的全名，再退回用户填的名字 */
  function nameOf(code) {
    var q = quotes[qKey(code)];
    if (q && q.name) return q.name;
    var hit = null;
    state.stocks.concat(state.watch).some(function (x) {
      if (toQuoteCode(x.code) === code) { hit = x; return true; }
      return false;
    });
    return hit ? (hit.name || code) : code;
  }
  /* 给看板里的一行设置板块标签（持仓改 state.stocks，观察改 state.watch） */
  function setSec(tag, id, val) {
    var pool = tag === "持仓" ? state.stocks : state.watch;
    pool.some(function (x) {
      if (x.id !== id) return false;
      x.sec = String(val || "").trim();
      return true;
    });
    save();
    renderWatchPanel();
  }

  function klineStats(bars, cur) {
    var win = bars.slice(-KLINE_WINDOW);
    if (win.length === 0) return null;
    var hi = -Infinity, lo = Infinity;
    win.forEach(function (b) {
      if (b.high > hi) hi = b.high;
      if (b.low < lo) lo = b.low;
    });
    var last = bars[bars.length - 1];
    var price = cur > 0 ? cur : last.close;
    var range = hi - lo;
    return {
      price: price, usingRealtime: cur > 0,
      hi: hi, lo: lo, days: win.length, lastDay: last.day,
      pos: range > 0 ? Math.max(0, Math.min(100, (price - lo) / range * 100)) : 50,
      pctHi: hi > 0 ? (price / hi - 1) * 100 : NaN,     // 距 15 日最高（负数=还没到）
      pctLo: lo > 0 ? (price / lo - 1) * 100 : NaN,     // 距 15 日最低（正数=高出多少）
      newHigh: price >= hi, newLow: price <= lo,
      ma5: last.ma5, ma10: last.ma10, ma30: last.ma30
    };
  }

  /* 持仓行的 15 日分位槽：一条迷你横条代表近 15 日高低区间，
     开仓均价 = 固定刻度（深灰竖线，不会动），当前价 = 浮动圆点
     （颜色随高低位：≥75 红 / ≤25 绿 / 中间蓝，与高低位看板同一套语义）。
     数值细节（区间、各自分位）收进悬停提示，不占版面。
     没有 K 线缓存、非 A 股、两个价格都无效时返回空串（什么都不显示）。 */
  function klinePosBar(qcode, costPrice, curPrice) {
    if (!klineSupported(qcode)) return "";
    var entry = state.kline.d[qcode];
    var bars = (entry && entry.bars) || [];
    if (!bars.length) return "";
    var stCost = costPrice > 0 ? klineStats(bars, costPrice) : null;
    var stCur = curPrice > 0 ? klineStats(bars, curPrice) : null;
    if (!stCost && !stCur) return "";
    var base = stCost || stCur;
    var tip = "近 " + base.days + " 日区间 " + priceStr(base.lo) + "～" + priceStr(base.hi);
    if (stCost) tip += "；开仓均价 " + priceStr(costPrice) + " 分位 " + stCost.pos.toFixed(0);
    if (stCur) tip += "；当前价 " + priceStr(curPrice) + " 分位 " + stCur.pos.toFixed(0);
    var curCls = stCur ? (stCur.pos >= 75 ? "hi" : (stCur.pos <= 25 ? "lo" : "mid")) : "";
    return '<div class="cbar" title="' + tip + '">' +
      '<div class="cbar-track"></div>' +
      (stCost ? '<i class="cbar-cost" style="left:' + stCost.pos.toFixed(1) + '%"></i>' : "") +
      (stCur ? '<i class="cbar-cur ' + curCls + '" style="left:' + stCur.pos.toFixed(1) + '%"></i>' : "") +
      '</div>';
  }

  function klineAged(entry) {
    if (!entry || !entry.at) return true;
    var t = Date.parse(entry.at);
    return !(isFinite(t)) || (Date.now() - t) > KLINE_TTL;
  }

  function refreshWatchKlines(force) {
    if (kRefreshing) return Promise.resolve();
    var codes = [], i;
    watchList().forEach(function (it) {
      if (!klineSupported(it.code)) return;
      if (!force && !klineAged(state.kline.d[it.code])) return;
      if (codes.indexOf(it.code) < 0) codes.push(it.code);
    });
    renderWatchPanel();
    if (codes.length === 0) return Promise.resolve();

    kRefreshing = true;
    renderWatchNote("刷新中…（" + codes.length + " 支）");
    /* 分批（每批 4 支）串行，避免一次打出一堆请求被接口限流 */
    var idx = 0;
    function step() {
      if (idx >= codes.length) {
        kRefreshing = false;
        state.kline.updatedAt = new Date().toISOString();
        save();
        renderWatchPanel();
        refreshAll();                /* 持仓行的「分位」小字要用新 K 线 */
        renderWatchNote("");
        checkKlineAlerts();          /* 分位提醒的检查时机之一：K 线刚更新完 */
        return Promise.resolve();
      }
      var batch = codes.slice(idx, idx + 4);
      idx += 4;
      return Promise.all(batch.map(function (c) {
        return fetchKline(c).then(function (bars) {
          state.kline.d[c] = { bars: bars, at: new Date().toISOString(), err: "" };
        }).catch(function (e) {
          var old = state.kline.d[c] || { bars: [] };
          state.kline.d[c] = { bars: old.bars || [], at: old.at || "",
            err: (e && e.message) || "取数失败" };
        });
      })).then(function () {
        return new Promise(function (r) { setTimeout(r, 150); });
      }).then(step);
    }
    return step();
  }

  function renderWatchNote(txt) {
    var el = $("#watchNote");
    if (el) el.textContent = txt;
  }

  function renderWatchPanel() {
    var body = $("#watchBody");
    if (!body) return;
    var list = watchList();
    if (list.length === 0) {
      body.innerHTML = '<tr class="empty-row"><td colspan="8"><div class="empty">' +
        '看板是空的：持仓表里填了代码的股票会自动出现；候选股用上方输入框加入观察池。</div></td></tr>';
      return;
    }

    /* 预计算每行的分位数据（组内排序、组头均值都要用） */
    var items = list.map(function (it) {
      var q = quotes[qKey(it.code)] || null;
      var cur = q ? q.price : 0;
      var entry = state.kline.d[it.code];
      var bars = (entry && entry.bars) || [];
      var err = entry && entry.err;
      var st = bars.length ? klineStats(bars, cur) : null;
      return { it: it, q: q, cur: cur, err: err, st: st };
    });

    /* 分组：打了板块标签的按板块聚合（板块名排序），没标的排最后 */
    var groups = [], idx = {};
    items.forEach(function (x) {
      var g = x.it.sec || "";
      if (!idx.hasOwnProperty(g)) { idx[g] = []; groups.push(g); }
      idx[g].push(x);
    });
    groups.sort(function (a, b) {
      if (a === "" && b === "") return 0;
      if (a === "") return 1;
      if (b === "") return -1;
      return a.localeCompare(b, "zh-Hans-CN");
    });
    var hasGroups = groups.some(function (g) { return g !== ""; });

    var out = [];
    groups.forEach(function (g) {
      var arr = idx[g].slice().sort(function (a, b) {
        /* 组内按分位从高到低：高位在上（先卖），低位在下（后买）；没有分位的排最后 */
        var pa = a.st ? a.st.pos : null, pb = b.st ? b.st.pos : null;
        if (pa === null && pb === null) return 0;
        if (pa === null) return 1;
        if (pb === null) return -1;
        return pb - pa;
      });
      if (g !== "") {
        var posArr = arr.filter(function (x) { return x.st; }).map(function (x) { return x.st.pos; });
        var avg = posArr.length ? posArr.reduce(function (a, b) { return a + b; }, 0) / posArr.length : null;
        var avgCls = avg === null ? "" : (avg >= 75 ? "gc-up" : (avg <= 25 ? "gc-lo" : ""));
        out.push('<tr class="wgroup"><td colspan="8"><span class="gname">' + escHtml(g) +
          '</span><span class="ginfo">' + arr.length + ' 支' +
          (avg === null ? "" : ' · 平均分位 <span class="' + avgCls + '">' + avg.toFixed(0) + '</span>') +
          ' · 按分位从高到低（上卖下买）</span></td></tr>');
      } else if (hasGroups) {
        out.push('<tr class="wgroup none"><td colspan="8"><span class="gname">未分组</span>' +
          '<span class="ginfo">点股票名下方的「＋板块」打标签，相近板块会自动聚合到一起</span></td></tr>');
      }
      arr.forEach(function (x) { out.push(watchRowHtml(x)); });
    });
    body.innerHTML = out.join("");
  }

  /* 看板单行（分组后调用；x = {it, q, cur, err, st}） */
  function watchRowHtml(x) {
    var it = x.it, q = x.q, st = x.st;
    /* 板块标签：点开可改（持仓 / 观察 / 已平仓都能打标签） */
    var secBtn = '<button class="wsec" data-id="' + it.id + '" data-tag="' + it.tag +
      '" title="点击设置板块标签（用于相近板块的高低位切换）">' + (it.sec ? escHtml(it.sec) : "＋板块") + '</button>';
    var tagCls = it.tag === "持仓" ? "hold" : (it.closed ? "closed" : "obs");
    var c1 = '<td class="lft"><span class="wtag ' + tagCls + '">' +
      it.tag + '</span>' + nameHtml(it.name || (q ? q.name : "") || it.code) +
      '<span class="wcode-l">' + it.code + '</span>' + secBtn + '</td>';
    /* 没取实时价时用 K 线收盘价兜底，并标注来源，避免出现「分位有数、现价是—」的怪相 */
    var c2 = '<td>' + (x.cur > 0 ? priceStr(x.cur)
      : (st ? priceStr(st.price) + '<span class="hint sub">K线收盘</span>' : '<span class="muted">—</span>')) +
      (q && isFinite(q.pct) ? ' <span class="' + cls(q.pct) + '">' + pct(q.pct / 100) + '</span>' : '') + '</td>';

    if (!st) {
      var why = !klineSupported(it.code) ? klineWhy(it.code)
        : (x.err ? "取数失败：" + x.err : "待刷新");
      return '<tr data-id="' + it.id + '" data-code="' + it.code + '">' + c1 + c2 +
        '<td colspan="6" class="mutedc">' + why + '</td>' +
        (it.tag === "持仓" ? '<td></td>' : '<td class="actc"><button class="ico del wdel" data-tag="' + it.tag + '" title="' + (it.closed ? "从看板移除这支已平仓股票（只是不再盯着它，不影响已完成记录）" : "从观察池移除") + '">✕</button></td>') +
        '</tr>';
    }

    /* 分位条：高（≥75）红、低（≤25）绿、中间灰蓝 —— 红卖绿买，贴合操作意图 */
    var posCls = st.pos >= 75 ? "hi" : (st.pos <= 25 ? "lo" : "mid");
    var posLabel = st.newHigh ? "100（创" + st.days + "日新高）"
      : (st.newLow ? "0（创" + st.days + "日新低）" : st.pos.toFixed(0));
    var maCell = ["5", "10", "30"].map(function (n) {
      var ma = st["ma" + n];
      if (!(ma > 0)) return "";
      var d = (st.price / ma - 1) * 100;
      return '<span class="machip ' + (d >= 0 ? "up" : "down") + '" title="现价距 MA' + n +
        (d >= 0 ? " 高出 " : " 低 ") + Math.abs(d).toFixed(2) + '%">MA' + n +
        (d >= 0 ? "↑" : "↓") + "</span>";
    }).join(" ");

    return '<tr data-id="' + it.id + '" data-code="' + it.code + '">' + c1 + c2 +
      '<td><div class="poswrap"><div class="posbar ' + posCls + '"><i style="width:' +
      st.pos.toFixed(1) + '%"></i></div><span class="posnum ' + posCls + '">' + posLabel + '</span></div></td>' +
      '<td><div class="cell-num">' + priceStr(st.hi) + '</div><span class="hint sub ' +
      cls(st.pctHi) + '">' + (isFinite(st.pctHi) ? pct(st.pctHi / 100) : "—") + '</span></td>' +
      '<td><div class="cell-num">' + priceStr(st.lo) + '</div><span class="hint sub ' +
      cls(st.pctLo) + '">' + (isFinite(st.pctLo) ? pct(st.pctLo / 100) : "—") + '</span></td>' +
      '<td class="macell">' + maCell + '</td>' +
      '<td class="mutedc">' + st.lastDay + '</td>' +
      (it.tag === "持仓" ? '<td></td>' : '<td class="actc"><button class="ico del wdel" data-tag="' + it.tag + '" title="' + (it.closed ? "从看板移除这支已平仓股票（只是不再盯着它，不影响已完成记录）" : "从观察池移除") + '">✕</button></td>') +
      '</tr>';
  }

  function addWatch() {
    var el = $("#watch-code");
    var code = el ? el.value : "";
    var c = toQuoteCode(code);
    if (!c) { alert("请填股票代码。\n· A股 6 位，如 600519、000001\n· 也支持 hk00700 / usAAPL（但历史K线只有A股）"); return; }
    var dup = state.watch.some(function (w) { return toQuoteCode(w.code) === c; }) ||
              state.stocks.some(function (s) { return toQuoteCode(s.code) === c; });
    if (dup) { alert("这只已经在看板里了（持仓或观察池）。"); return; }
    state.watch.push({ id: uid("w"), code: code.trim(), name: "" });
    if (el) el.value = "";
    save();
    renderWatchPanel();
    refreshWatchKlines(true);        // 新加的股票没有缓存，强制拉一次
  }

  function removeWatch(id) {
    if (!rememberRemoval("watch", state.watch.filter(function (w) { return w.id === id; }), "移除观察股")) return;
    state.watch = state.watch.filter(function (w) { return w.id !== id; });
    save();
    renderWatchPanel();
  }

  /* ================= 分位提醒（15日高低位越线弹窗，闩锁 + 5 个百分点回差） ================= */
  function paintKlineSettings() {
    var k = state.settings.kline;
    var on = $("#kalert-on"), lo = $("#kalert-low"), hi = $("#kalert-high");
    if (on) on.checked = !!k.on;
    if (lo) lo.value = k.low;
    if (hi) hi.value = k.high;
  }
  function checkKlineAlerts() {
    var k = state.settings.kline;
    if (!k || !k.on) return;
    var lows = [], highs = [], changed = false;
    watchList().forEach(function (it) {
      if (!klineSupported(it.code)) return;
      var entry = state.kline.d[it.code];
      var bars = (entry && entry.bars) || [];
      if (!bars.length) return;
      var st = klineStats(bars, curPriceOf(it.code));
      if (!st) return;
      var nm = nameOf(it.code) + "（" + it.code + "）";
      /* 闩锁：越线弹一次；回到线内 5 个百分点才重新武装（与盈亏提醒同一套思路） */
      if (st.pos <= k.low) {
        if (!state.alertState.k.low[it.code]) {
          state.alertState.k.low[it.code] = true;
          changed = true;
          lows.push(nm + " 分位 " + st.pos.toFixed(0) + "，进入低位区（≤" + k.low + "）");
        }
      } else if (st.pos > k.low + 5) {
        if (state.alertState.k.low[it.code]) { changed = true; }
        state.alertState.k.low[it.code] = false;
      }
      if (st.pos >= k.high) {
        if (!state.alertState.k.high[it.code]) {
          state.alertState.k.high[it.code] = true;
          changed = true;
          highs.push(nm + " 分位 " + st.pos.toFixed(0) + "，进入高位区（≥" + k.high + "）");
        }
      } else if (st.pos < k.high - 5) {
        if (state.alertState.k.high[it.code]) { changed = true; }
        state.alertState.k.high[it.code] = false;
      }
    });
    /* 闩锁状态有变（触发或重新武装）都要落盘，否则刷新后要么重复弹、要么漏弹 */
    if (changed) save();
    var msgs = highs.concat(lows);
    if (msgs.length) {
      alert("分位提醒\n\n" + msgs.join("\n") +
        "\n\n（基于近 15 日高低区间；回到线内 5 个百分点后会重新提醒）");
    }
  }
