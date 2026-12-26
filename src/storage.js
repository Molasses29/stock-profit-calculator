  /* ================= 费率 ================= */
  var FEE_FIELDS = ["commBuy", "commSell", "stamp", "transfer", "minComm"];
  function paintFees() { FEE_FIELDS.forEach(function (k) { $("#f-" + k).value = state.fees[k]; }); }
  /* 实时行情相关控件回填（导入备份后需要重新同步） */
  function paintSettings() {
    $("#qinterval").value = String(state.settings.interval);
    $("#autoq").checked = !!state.settings.auto;
    applyAutoRefresh();
  }
  FEE_FIELDS.forEach(function (k) {
    var el = $("#f-" + k);
    el.addEventListener("input", function () {
      var v = num(this.value);
      state.fees[k] = (isFinite(v) && v >= 0) ? v : 0;
      save(); refreshAll();
    });
    el.addEventListener("blur", function () {
      var v = num(this.value);
      state.fees[k] = (isFinite(v) && v >= 0) ? v : 0;
      this.value = state.fees[k];
      save(); refreshAll();
    });
  });

  /* ================= 存储 ================= */
  function save() {
    renderRecovery();
    var warning = $("#save-warning");
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      warning.hidden = true;
      return true;
    } catch (e) {
      warning.hidden = false;
      warning.textContent = "本地保存失败，可能是存储空间不足或浏览器限制。请先导出 JSON 备份；未保存的改动和恢复记录在关闭页面后可能丢失。";
      return false;
    }
  }
  function copyData(value) { return JSON.parse(JSON.stringify(value)); }
  function rememberRecovery(type, label, data) {
    var previous = state.recovery;
    state.recovery = [{ id: uid("r"), at: new Date().toISOString(), type: type, label: label, data: copyData(data) }].concat(previous).slice(0, 10);
    /* 先保存恢复点，失败则由调用方取消删除或覆盖。 */
    if (!save()) {
      state.recovery = previous;
      renderRecovery();
      alert("无法保存恢复点，本次操作已取消。请先导出 JSON 备份，并检查浏览器的本地存储空间。");
      return false;
    }
    return true;
  }
  function rememberRemoval(type, items, label, extra) {
    if (!items.length) return true;
    return rememberRecovery(type, label, Object.assign({ items: items }, extra || {}));
  }
  function userSnapshot() {
    return { stocks: state.stocks, hist: state.hist, watch: state.watch,
      fees: state.fees, settings: state.settings, alertState: state.alertState, lastBackupAt: state.lastBackupAt };
  }
  function renderRecovery() {
    var list = $("#recovery-list");
    $("#recovery-count").textContent = state.recovery.length;
    list.textContent = "";
    if (!state.recovery.length) { list.textContent = "暂无需要恢复的操作。"; return; }
    state.recovery.forEach(function (entry) {
      var row = document.createElement("div"), text = document.createElement("span"), btn = document.createElement("button");
      row.className = "recovery-item";
      text.textContent = prettyTime(entry.at) + " · " + entry.label;
      btn.type = "button"; btn.className = "btn sm"; btn.textContent = "恢复";
      btn.dataset.recovery = entry.id;
      row.appendChild(text); row.appendChild(btn); list.appendChild(row);
    });
  }
  function restoreRecovery(id) {
    var entry = state.recovery.find(function (x) { return x.id === id; });
    if (!entry) return;
    var data = entry.data;
    if (entry.type === "replace") {
      if (!confirm("恢复覆盖导入前的数据？\n\n这会替换当前全部持仓、交易记录、观察池、费率与设置。当前数据也会自动保存为一个恢复点。")) return;
      if (!rememberRecovery("replace", "恢复前的完整数据", userSnapshot())) return;
      state.stocks = normalizeStocks(data.stocks, true);
      state.hist = data.hist.map(normalizeHist);
      state.watch = normalizeWatch(data.watch);
      state.fees = normalizeFees(data.fees);
      state.settings = Object.assign({}, DEF_SETTINGS, copyData(data.settings));
      state.settings.alert = normalizeAlert(state.settings.alert);
      state.settings.kline = normalizeKlineAlert(state.settings.kline);
      state.alertState = copyData(data.alertState);
      state.lastBackupAt = data.lastBackupAt || "";
    } else {
      var dest;
      if (entry.type === "lot") {
        var stock = findStock(data.stockId);
        if (!stock) { alert("对应持仓已不存在，请先恢复这支持仓，再恢复批次。可先恢复覆盖导入前的数据，或从 JSON 备份找回。"); return; }
        dest = data.kind === "buy" ? stock.buys : stock.sells;
      } else dest = state[entry.type];
      if (!Array.isArray(dest) || !Array.isArray(data.items)) return;
      data.items.forEach(function (item) {
        /* 合并恢复只补回缺失项，保留用户之后的新增与修改。 */
        var exists = dest.some(function (x) { return x.id === item.id ||
          (entry.type === "watch" && toQuoteCode(x.code) === toQuoteCode(item.code)); });
        if (!exists) dest.push(entry.type === "hist" ? normalizeHist(item) : entry.type === "stocks" ? normalizeStocks([item], true)[0] : copyData(item));
      });
    }
    state.recovery = state.recovery.filter(function (x) { return x.id !== id; });
    save();
    paintFees(); paintSettings(); paintAlertSettings(); paintKlineSettings();
    renderTable(); renderHist(); renderWatchPanel();
    paintBackupStatus("已恢复：" + entry.label, "ok");
  }
  $("#recovery-list").addEventListener("click", function (e) {
    var btn = e.target.closest("button[data-recovery]");
    if (btn) restoreRecovery(btn.dataset.recovery);
  });
  function normalizeTradeLog(list) {
    return (Array.isArray(list) ? list : []).filter(function (r) { return r && (r.kind === "buy" || r.kind === "sell") && num(r.price) > 0 && num(r.qty) > 0; }).map(function (r, i) {
      var out = { kind: r.kind, at: tradeTime(r.at), order: num(r.order) > 0 ? num(r.order) : i + 1 };
      ["price", "qty", "amount", "fee", "cost", "net", "gross", "balance", "basis", "unitCost"].forEach(function (k) { out[k] = num(r[k]); });
      return out;
    });
  }
  function normalizeHist(h) {
    return {
      id: uid("h"), date: h.date || todayStr(), name: h.name || "", code: String(h.code || ""), dir: h.dir === "short" ? "short" : "long",
      accounting: h.accounting === "ordered" ? "ordered" : h.forced ? "forced" : "legacy", tradeLog: normalizeTradeLog(h.tradeLog),
      buy: h.buy || "", sell: h.sell || "", qty: h.qty || "",
      buyQty: num(h.buyQty), sellQty: num(h.sellQty),
      buyLots: num(h.buyLots) || 1, sellLots: num(h.sellLots) || 1,
      buyAmount: num(h.buyAmount), sellAmount: num(h.sellAmount),
      buyFee: num(h.buyFee) || 0, sellFee: num(h.sellFee) || 0, fees: num(h.fees) || 0,
      cost: num(h.cost) || 0, net: num(h.net) || 0, rate: num(h.rate),
      /* 强制清盘的标记（口径与逐笔清盘不同，需要保留以便记录里区分显示） */
      forced: !!h.forced, forcePrice: num(h.forcePrice) || 0, forceQty: num(h.forceQty) || 0,
      /* 存档当时的交易计划快照（用于按策略归因 / 算 R 倍数，旧记录缺省值为空） */
      planWhy: String(h.planWhy || ""), planTag: String(h.planTag || ""),
      planStop: num(h.planStop) || 0, planTarget: num(h.planTarget) || 0,
      commBuyAtSave: num(h.commBuyAtSave), commSellAtSave: num(h.commSellAtSave),
      stampAtSave: num(h.stampAtSave), transferAtSave: num(h.transferAtSave),
      minCommAtSave: num(h.minCommAtSave) || 0
    };
  }
  function mkLots(list, offset) {
    return (Array.isArray(list) ? list : []).map(function (l, i) {
      return { id: uid("l"), price: l.price === undefined ? "" : l.price, qty: l.qty === undefined ? "" : l.qty,
        at: String(l.at || ""), order: l.order === undefined ? (offset || 0) + i + 1 : l.order };
    });
  }
  function normalizeWatch(arr) {
    var out = [], seen = {};
    (Array.isArray(arr) ? arr : []).forEach(function (w) {
      if (!w || typeof w !== "object") return;
      var code = String(w.code || "").trim();
      if (!code || !toQuoteCode(code)) return;
      var c = toQuoteCode(code);
      if (seen[c]) return;
      seen[c] = true;
      out.push({ id: String(w.id || uid("w")), code: code, name: String(w.name || ""),
        sec: String(w.sec || "").trim(), closed: !!w.closed });
    });
    return out;
  }
  /* 交易计划（每支头寸一份）：把「事前想清楚了没有」落到数据上，
     是后面 R 倍数、止损提醒、按策略归因的共同输入。
     stop 是初始风险的分母（入场均价到止损的价差），没填 stop 就什么都算不出来。 */
  var DEF_PLAN = { why: "", tag: "", stop: "", target: "", capital: "", riskPct: "" };
  function normalizePlan(p) {
    p = p && typeof p === "object" ? p : {};
    return {
      why: String(p.why || "").slice(0, 200),
      tag: String(p.tag || "").trim().slice(0, 24),
      stop: String(p.stop || ""), target: String(p.target || ""),
      capital: String(p.capital || ""), riskPct: String(p.riskPct || "")
    };
  }
  function planOf(s) { return normalizePlan(s && s.plan); }
  function normalizeStocks(arr, preserveIds) {
    var seen = new Set();
    return arr.map(function (s) {
      /* 本地重载保留 ID，让按持仓 ID 保存的提醒闩锁继续生效。
         导入使用新 ID；旧数据缺失、重复或不适合 DOM 选择器的 ID 自动补齐。 */
      var id = preserveIds && typeof s.id === "string" && /^[a-zA-Z0-9_-]+$/.test(s.id) ? s.id : "";
      if (!id || seen.has(id)) {
        do { id = uid("s"); } while (seen.has(id));
      }
      seen.add(id);
      return {
        id: id, name: s.name || "", code: s.code || "", cur: s.cur || "",
        dir: s.dir === "short" ? "short" : "long",
        sec: String(s.sec || "").trim(),
        plan: normalizePlan(s.plan),
        expanded: !!s.expanded,
        buys: mkLots(s.buys, s.dir === "short" && Array.isArray(s.sells) ? s.sells.length : 0),
        sells: mkLots(s.sells, s.dir !== "short" && Array.isArray(s.buys) ? s.buys.length : 0)
      };
    });
  }

  function load() {
    var raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) { return false; }
    try {
      if (raw) {
        var d = JSON.parse(raw);
        if (!d || !Array.isArray(d.stocks)) return false;
        state.recovery = Array.isArray(d.recovery) ? d.recovery.filter(function (x) {
          return x && typeof x.id === "string" && typeof x.label === "string" && x.data &&
            ["stocks", "hist", "watch", "lot", "replace"].indexOf(x.type) >= 0;
        }).slice(0, 10) : [];
        state.fees = normalizeFees(d.fees);
        state.settings = Object.assign({}, DEF_SETTINGS, d.settings || {});
        state.settings.alert = normalizeAlert(state.settings.alert);
        state.settings.kline = normalizeKlineAlert(state.settings.kline);
        /* 提醒闩锁也恢复：否则每次刷新页面都会因为"仍在线上"再弹一次 */
        var da = d.alertState && typeof d.alertState === "object" ? d.alertState : {};
        state.alertState = { p: !!da.p, l: !!da.l, pm: normLatchMap(da.pm),
          k: { low: normLatchMap(da.k && da.k.low), high: normLatchMap(da.k && da.k.high) } };
        state.lastBackupAt = d.lastBackupAt || "";
        state.stocks = normalizeStocks(d.stocks, true);
        state.hist = Array.isArray(d.hist) ? d.hist.map(normalizeHist) : [];
        state.pair = normalizePair(d.pair);
        /* 侧栏商品只缓存最近一次取到的价格（属于行情快照，不进备份 JSON） */
        var dc = d.comm && typeof d.comm === "object" ? d.comm : null;
        state.comm = {
          updatedAt: (dc && typeof dc.updatedAt === "string") ? dc.updatedAt : "",
          q: (dc && dc.q && typeof dc.q === "object") ? dc.q : {}
        };
        /* 观察池是用户数据（进备份 JSON）；K线缓存是行情快照（同商品，不进备份） */
        state.watch = normalizeWatch(d.watch);
        var dk = d.kline && typeof d.kline === "object" ? d.kline : null;
        state.kline = {
          updatedAt: (dk && typeof dk.updatedAt === "string") ? dk.updatedAt : "",
          d: (dk && dk.d && typeof dk.d === "object") ? dk.d : {}
        };
        return true;
      }
      // 无 v4 数据：逐级向前兼容迁移
      for (var i = 0; i < KEY_OLD.length; i++) {
        var old = localStorage.getItem(KEY_OLD[i]);
        if (!old) continue;
        var o = JSON.parse(old);
        state.fees = normalizeFees(o.fees);
        state.settings = Object.assign({}, DEF_SETTINGS);
        state.lastBackupAt = "";
        state.hist = Array.isArray(o.hist) ? o.hist.map(normalizeHist) : [];
        if (Array.isArray(o.stocks)) {                       // v3 结构
          state.stocks = normalizeStocks(o.stocks);
        } else if (Array.isArray(o.rows)) {                  // v2 单价格结构
          state.stocks = o.rows.map(function (r) {
            var buys = [], sells = [];
            if (r.buy || r.qty) buys.push({ id: uid("l"), price: r.buy || "", qty: r.qty || "" });
            if (r.sell) sells.push({ id: uid("l"), price: r.sell || "", qty: r.qty || "" });
            if (buys.length === 0) buys.push({ id: uid("l"), price: "", qty: "" });
            if (sells.length === 0) sells.push({ id: uid("l"), price: "", qty: "" });
            return { id: uid("s"), name: r.name || "", code: "", cur: r.cur || "", dir: "long", expanded: false, buys: buys, sells: sells };
          });
        } else continue;
        return true;
      }
      return false;
    } catch (e) { return false; }
  }
