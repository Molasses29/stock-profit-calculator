  /* ================= 导出 ================= */
  function download(name, text) {
    var blob = new Blob(["\uFEFF" + text], { type: "text/csv;charset=utf-8;" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function feeParamsLines() {
    var f = state.fees;
    return ["",
      [esc("费率设置"), esc("买入佣金"), esc("卖出佣金"), esc("印花税(卖出)"), esc("过户费(双向)"), esc("最低佣金(元)")].join(","),
      ["", esc(f.commBuy + "%"), esc(f.commSell + "%"), esc(f.stamp + "%"), esc(f.transfer + "%"), esc(f.minComm)].join(","),
      [esc("成本结转方法"), esc("加权平均法（最低佣金按每一笔成交计提）")].join(",")];
  }

  /* ============================================================
     备份与恢复（JSON）
     localStorage 只能防"关掉网页"，防不住换浏览器 / 清缓存 / 换电脑，
     所以提供一个可复制的 JSON 备份，随时能完整还原。
     ============================================================ */
  function downloadRaw(name, text, mime) {
    /* 注意：JSON 不能加 BOM，所以这里不复用带 BOM 的 download() */
    var blob = new Blob([text], { type: (mime || "application/json") + ";charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function stampStr(d) {
    d = d || new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + "_" +
      pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }
  function prettyTime(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + " " +
      pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }
  function escHtml(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[<>&]/g, "");
  }
  function paintBackupStatus(text, cls) {
    var el = $("#bstatus");
    if (text) { el.textContent = text; el.className = "bstatus" + (cls ? " " + cls : ""); return; }
    el.textContent = state.lastBackupAt ? ("上次备份 " + prettyTime(state.lastBackupAt)) : "尚未备份";
    el.className = "bstatus" + (state.lastBackupAt ? " ok" : "");
  }

  function buildBackup() {
    return {
      app: "股票收益计算器",
      schema: "stock-pl-calculator",
      version: 5,
      exportedAt: new Date().toISOString(),
      fees: state.fees,
      settings: state.settings,
      stocks: state.stocks,
      hist: state.hist,
      watch: state.watch,
      pair: state.pair
    };
  }

  $("#export-json").addEventListener("click", function () {
    var data = buildBackup();
    state.lastBackupAt = data.exportedAt;
    save();
    paintBackupStatus();
    downloadRaw("股票收益计算器_备份_" + stampStr() + ".json", JSON.stringify(data, null, 2));
  });

  /* 记录指纹：合并导入时用来判断"这笔是不是已经有了" */
  function hFingerprint(h) {
    return [h.date || "", String(h.name || "").trim(), h.dir === "short" ? "S" : "L",
      num(h.buy).toFixed(4), num(h.sell).toFixed(4), num(h.qty), num(h.net).toFixed(2),
      (h.tradeLog || []).map(function (r) { return [r.at, r.order, r.kind, r.price, r.qty].join(":"); }).join(";")].join("|");
  }

  /* 解析并校验备份对象；失败时抛出可读错误 */
  function parseBackup(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      throw new Error("内容不是一个 JSON 对象。");
    }
    var rawStocks = Array.isArray(obj.stocks) ? obj.stocks : null;
    var rawHist = Array.isArray(obj.hist) ? obj.hist : null;
    if (!rawStocks && !rawHist) {
      throw new Error("既没有 stocks（持仓）也没有 hist（已完成记录）字段，不像是本工具导出的备份。");
    }
    var hist = (rawHist || []).map(normalizeHist);
    var rawWatch = Array.isArray(obj.watch) ? normalizeWatch(obj.watch) : null;
    return {
      stocks: rawStocks ? normalizeStocks(rawStocks) : null,
      hist: hist,
      watch: rawWatch,
      pair: obj.pair ? normalizePair(obj.pair) : null,
      fees: obj.fees ? normalizeFees(obj.fees) : null,
      settings: obj.settings ? Object.assign({}, DEF_SETTINGS, obj.settings) : null,
      meta: {
        app: obj.app || "",
        exportedAt: obj.exportedAt || "",
        version: obj.version || "",
        buyLots: rawStocks ? rawStocks.reduce(function (a, s) { return a + ((s.buys || []).length); }, 0) : 0,
        sellLots: rawStocks ? rawStocks.reduce(function (a, s) { return a + ((s.sells || []).length); }, 0) : 0,
        histNet: r2(hist.reduce(function (a, h) { return a + (num(h.net) || 0); }, 0)),
        histFee: r2(hist.reduce(function (a, h) { return a + (num(h.fees) || 0); }, 0))
      }
    };
  }

  var pendingImport = null;

  function setPreview(html, kind) {
    var el = $("#impPreview");
    el.innerHTML = html;
    el.className = "imppreview on" + (kind ? " " + kind : "");
  }

  function resetImportUI() {
    $("#impText").value = "";
    $("#impFile").value = "";
    pendingImport = null;
    $("#impMerge").disabled = true;
    $("#impReplace").disabled = true;
    var pv = $("#impPreview");
    pv.innerHTML = "";
    pv.className = "imppreview";
  }

  function doParse() {
    var txt = String($("#impText").value || "").trim();
    pendingImport = null;
    $("#impMerge").disabled = true;
    $("#impReplace").disabled = true;
    if (!txt) {
      setPreview("请先选择备份文件，或把 JSON 内容粘贴到上面的输入框。", "err");
      return;
    }
    var obj;
    try {
      obj = JSON.parse(txt);
    } catch (e) {
      setPreview("JSON 解析失败：" + escHtml(e.message) +
        "<br>请确认复制的是完整内容（从第一个 <code>{</code> 到最后一个 <code>}</code>）。", "err");
      return;
    }
    var inc;
    try {
      inc = parseBackup(obj);
    } catch (e2) {
      setPreview(escHtml(e2.message), "err");
      return;
    }
    pendingImport = inc;

    var seen = {};
    state.hist.forEach(function (h) { seen[hFingerprint(h)] = 1; });
    var dup = 0;
    inc.hist.forEach(function (h) { if (seen[hFingerprint(h)]) dup++; });

    var rows = [];
    rows.push('<div class="kv"><span>来源</span><span>' + (escHtml(inc.meta.app) || "未知") +
      (inc.meta.version ? "（v" + escHtml(String(inc.meta.version)) + "）" : "") + '</span></div>');
    if (inc.meta.exportedAt) {
      rows.push('<div class="kv"><span>导出时间</span><span>' + escHtml(prettyTime(inc.meta.exportedAt)) + '</span></div>');
    }
    rows.push('<div class="kv"><span>持仓</span><span>' + (inc.stocks
      ? (inc.stocks.length + " 支 · 买入批次 " + inc.meta.buyLots + " / 卖出批次 " + inc.meta.sellLots)
      : "不含持仓数据") + '</span></div>');
    rows.push('<div class="kv"><span>已完成记录</span><span>' + inc.hist.length + " 笔 · 累计 " +
      money(inc.meta.histNet, true) + " · 费用 " + yuan(inc.meta.histFee) + '</span></div>');
    rows.push('<div class="kv"><span>与现有记录重复</span><span>' + dup + ' 笔（合并时自动跳过）</span></div>');

    var tail = inc.stocks
      ? '<p style="margin:10px 0 0">解析成功，请选择下面的导入方式。</p>'
      : '<p style="margin:10px 0 0">这份备份不含持仓数据，只能用「仅合并已完成记录」导入。</p>';
    setPreview(rows.join("") + tail, "ok");
    $("#impMerge").disabled = inc.hist.length === 0;
    $("#impReplace").disabled = !inc.stocks;
  }

  function openImport() {
    resetImportUI();
    $("#impMask").classList.add("on");
    setTimeout(function () { $("#impText").focus(); }, 30);
  }
  function closeImport() { $("#impMask").classList.remove("on"); }

  function applyImport(mode) {
    if (!pendingImport) { setPreview("请先点「解析内容」。", "err"); return; }
    var inc = pendingImport;
    var added = 0, skipped = 0;

    if (mode === "merge") {
      var seen = {};
      state.hist.forEach(function (h) { seen[hFingerprint(h)] = 1; });
      inc.hist.forEach(function (h) {
        var k = hFingerprint(h);
        if (seen[k]) { skipped++; return; }
        seen[k] = 1;
        state.hist.push(h);
        added++;
      });
    } else {
      if (!inc.stocks) { setPreview("这份备份不含持仓数据，无法覆盖。请改用「仅合并已完成记录」。", "err"); return; }
      if (!confirm("确认用这份备份【覆盖】当前全部数据？\n\n" +
        "覆盖后：\n· 持仓 " + inc.stocks.length + " 支（当前 " + state.stocks.length + " 支）\n" +
        "· 已完成记录 " + inc.hist.length + " 笔（当前 " + state.hist.length + " 笔）\n" +
        "· 费率与设置也会被备份里的值替换\n\n" +
        "覆盖前会自动保存恢复点，可从「误删恢复」找回。仍建议导出 JSON 留作长期备份。")) return;
      if (!rememberRecovery("replace", "覆盖导入前的完整数据", userSnapshot())) return;
      state.stocks = inc.stocks;
      state.hist = inc.hist;
      if (inc.fees) state.fees = inc.fees;
      if (inc.settings) {
        state.settings = Object.assign({}, DEF_SETTINGS, inc.settings);
        state.settings.alert = normalizeAlert(state.settings.alert);
        state.settings.kline = normalizeKlineAlert(state.settings.kline);
      }
      /* 观察池随覆盖一起还原（旧备份没有这个字段就保持现状） */
      if (inc.watch) state.watch = inc.watch;
      if (inc.pair) state.pair = inc.pair;
      added = inc.hist.length;
    }

    save();
    paintFees();
    paintSettings();
    paintKlineSettings();
    paintPairInputs();
    renderTable();
    renderHist();
    renderWatchPanel();
    closeImport();
    paintBackupStatus(mode === "merge"
      ? ("导入完成 · 新增 " + added + " 笔记录" + (skipped ? "，跳过 " + skipped + " 笔重复" : ""))
      : ("导入完成 · 持仓 " + state.stocks.length + " 支 / 记录 " + state.hist.length + " 笔"), "ok");
  }

  $("#import-json").addEventListener("click", openImport);
  $("#impClose").addEventListener("click", closeImport);
  $("#impMask").addEventListener("click", function (e) { if (e.target === this) closeImport(); });
  $("#impParse").addEventListener("click", doParse);
  $("#impMerge").addEventListener("click", function () { applyImport("merge"); });
  $("#impReplace").addEventListener("click", function () { applyImport("replace"); });
  $("#impFile").addEventListener("change", function () {
    var f = this.files && this.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function () { $("#impText").value = String(reader.result || ""); doParse(); };
    reader.onerror = function () {
      setPreview("读取文件失败。可以改用另一种方式：用文本编辑器打开 .json，把内容复制粘贴到上面的输入框。", "err");
    };
    reader.readAsText(f, "utf-8");
  });

  $("#export").addEventListener("click", function () {
    var head = ["方向", "股票名称", "开仓笔数", "平仓笔数", "开仓股数", "平仓股数", "剩余股数",
                "加权买入均价", "加权卖出均价", "含费成本价/开仓均价", "当前价",
                "买入金额", "卖出金额", "买入费用", "卖出费用", "剩余持仓成本/开仓基准", "当前市值",
                "浮动盈亏", "已实现盈亏", "总盈亏", "总收益率(%)"];
    var lines = [head.join(",")];
    var sum = { open: 0, close: 0, cost: 0, mv: 0, f: 0, r: 0, t: 0, base: 0 };

    state.stocks.forEach(function (s) {
      var c = calcStock(s);
      sum.open += c.openQty; sum.close += c.closeQty;
      sum.cost += c.holdBase || 0;
      sum.mv += isFinite(c.marketValue) ? c.marketValue : 0;
      sum.f += isFinite(c.floatNet) ? c.floatNet : 0;
      sum.r += isFinite(c.realized) ? c.realized : 0;
      sum.t += c.hasTotal ? c.total : 0;
      sum.base += c.baseAmount;
      lines.push([
        esc(c.isShort ? "空头" : "多头"), esc(s.name),
        c.isShort ? c.sellLots : c.buyLots,
        c.isShort ? c.buyLots : c.sellLots,
        fmtQty(c.openQty), fmtQty(c.closeQty), fmtQty(c.remainQty),
        isFinite(c.avgBuyPrice) ? c.avgBuyPrice.toFixed(4) : "",
        isFinite(c.avgSellPrice) ? c.avgSellPrice.toFixed(4) : "",
        isFinite(c.unitCost) ? c.unitCost.toFixed(4) : "",
        esc(s.cur),
        c.buyAmount.toFixed(2), c.sellAmount.toFixed(2),
        c.buyFee.toFixed(2), c.sellFee.toFixed(2),
        isFinite(c.holdBase) ? c.holdBase.toFixed(2) : "",
        isFinite(c.marketValue) ? c.marketValue.toFixed(2) : "",
        isFinite(c.floatNet) ? c.floatNet.toFixed(2) : "",
        isFinite(c.realized) ? c.realized.toFixed(2) : "",
        c.hasTotal ? c.total.toFixed(2) : "",
        isFinite(c.totalRate) ? (c.totalRate * 100).toFixed(2) : ""
      ].join(","));
    });

    lines.push([esc("合计"), "", "", "", fmtQty(sum.open), fmtQty(sum.close), fmtQty(sum.open - sum.close),
      "", "", "", "", "", "", "", "", sum.cost.toFixed(2), sum.mv.toFixed(2),
      sum.f.toFixed(2), sum.r.toFixed(2), sum.t.toFixed(2),
      sum.base > 0 ? (sum.t / sum.base * 100).toFixed(2) : ""].join(","));

    /* 上面的「合计」行只统计持仓表。已存档的已完成交易不在本表内，
       这里把全账户口径写清楚，避免导出后与界面上的「总收益」对不上。 */
    var arch = state.hist.reduce(function (o, x) {
      o.n++; o.net += num(x.net) || 0; o.fee += num(x.fees) || 0; o.cost += num(x.cost) || 0; return o;
    }, { n: 0, net: 0, fee: 0, cost: 0 });
    if (arch.n > 0) {
      lines.push("");
      lines.push([esc("【全账户口径】"), esc("上表合计 = 仅持仓表；已存档交易见「导出记录 CSV」或下方备注")].join(","));
      lines.push([esc("已存档笔数"), esc(arch.n + " 笔"),
        esc("已存档已实现盈亏"), esc(r2(arch.net).toFixed(2)),
        esc("已存档交易费用"), esc(r2(arch.fee).toFixed(2))].join(","));
      lines.push([esc("全部总收益（与界面顶部「总收益」一致）"), esc(r2(sum.t + arch.net).toFixed(2))].join(","));
    }
    var all = aggregate(), complete = !all.noCur && !all.invalid;
    var netAll = r2(all.totalAll - all.forcedFees);
    lines.push([esc("【收益拆分】"), esc("含已存档；强制清盘统一补扣费用；缺价或超卖时毛/净收益留空")].join(","));
    lines.push([esc("毛收益"), complete ? r2(netAll + all.feeAll + all.estFee).toFixed(2) : "",
      esc("已发生费用"), all.feeAll.toFixed(2), esc("预估剩余平仓费"), all.estFee.toFixed(2),
      esc("扣费净收益"), complete ? netAll.toFixed(2) : ""].join(","));
    lines = lines.concat(feeParamsLines());
    download("股票持仓收益_" + todayStr() + ".csv", lines.join("\r\n"));
  });

  /* 月度收益开关：展开时才算、才渲染 */
  $("#month-toggle").addEventListener("click", function () {
    var box = $("#monthBox");
    box.hidden = !box.hidden;
    this.classList.toggle("on", !box.hidden);
    if (!box.hidden) renderMonthly();
  });

  $("#export-hist").addEventListener("click", function () {
    if (state.hist.length === 0) { alert("还没有已完成的交易记录可导出。"); return; }
    var head = ["成交日期", "方向", "股票名称", "开仓笔数", "平仓笔数", "买入均价", "卖出均价", "股数",
                "买入金额", "卖出金额", "买入费用", "卖出费用", "费用合计", "结转/释放成本", "已实现盈亏(记账口径)", "收益率(记账口径%)", "备注", "毛收益", "扣费净收益"];
    var lines = [head.join(",")];
    var s = { bf: 0, sf: 0, cost: 0, net: 0, gross: 0, afterFees: 0 };

    sortedHist().forEach(function (h) {
      var split = histProfit(h);
      s.gross += split.gross; s.afterFees += split.net;
      s.bf += h.buyFee; s.sf += h.sellFee; s.cost += h.cost; s.net += h.net;
      lines.push([esc(h.date), esc(h.dir === "short" ? "空头" : "多头"), esc(h.name),
        h.dir === "short" ? h.sellLots : h.buyLots, h.dir === "short" ? h.buyLots : h.sellLots,
        num(h.buy).toFixed(4), num(h.sell).toFixed(4), fmtQty(num(h.qty)),
        num(h.buyAmount).toFixed(2), num(h.sellAmount).toFixed(2),
        h.buyFee.toFixed(2), h.sellFee.toFixed(2), h.fees.toFixed(2),
        h.cost.toFixed(2), h.net.toFixed(2),
        isFinite(h.rate) ? (h.rate * 100).toFixed(2) : "",
        esc(h.forced ? "强制清盘（原记账盈亏不扣费，扣费净收益已扣费）" : ""),
        split.gross.toFixed(2), split.net.toFixed(2)].join(","));
    });

    lines.push([esc("合计 " + state.hist.length + " 笔"), "", "", "", "", "", "", "",
      "", "", s.bf.toFixed(2), s.sf.toFixed(2), (s.bf + s.sf).toFixed(2), s.cost.toFixed(2),
      s.net.toFixed(2), s.cost > 0 ? (s.net / s.cost * 100).toFixed(2) : "", "",
      r2(s.gross).toFixed(2), r2(s.afterFees).toFixed(2)].join(","));
    lines = lines.concat(feeParamsLines());
    lines.push([esc("说明"), esc("盈亏按存档当时的费率锁定，后续改费率不改变历史记录")].join(","));
    if (state.hist.some(function (h) { return h.forced; })) {
      lines.push([esc("说明"), esc("标「强制清盘」的记录是按实际成交价与数量一次性结清的，" +
        "已实现盈亏 = 各段价差 × 数量（强平前已了结的那部分按记录里的成交均价、其余按清盘价），" +
        "不扣交易费用，也不按 清盘数量 × 加权成本；同口径下做 T 用同样的钱买回更多股时不会失真")].join(","));
    }
    download("已完成交易记录_" + todayStr() + ".csv", lines.join("\r\n"));
  });
