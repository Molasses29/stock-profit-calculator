  /* ================= 已完成记录 ================= */
  function sortedHist() {
    return state.hist.map(function (h, i) { return { h: h, i: i }; })
      .sort(function (a, b) {
        if ((a.h.date || "") !== (b.h.date || "")) return (a.h.date || "") < (b.h.date || "") ? 1 : -1;
        return b.i - a.i;   // 同日：后存档的排前面
      })
      .map(function (x) { return x.h; });
  }
  function lotsHint(n) { return (n > 1) ? '<span class="hint">' + n + ' 笔均价</span>' : ""; }

  function histRowHtml(h) {
    var split = histProfit(h);
    var tag = h.forced
      ? '<span class="ftag" title="强制清盘：按实际成交的价格与数量一次性结清，盈亏 = 各段价差 × 数量（已了结的按记录均价、其余按清盘价），不扣费用">强制清盘</span>'
      : "";
    return '<tr data-id="' + h.id + '">' +
      '<td class="lft"><div class="hist-name">' + dirPill(h.dir, false) + nameHtml(h.name) + tag + '</div></td>' +
      '<td><input type="date" class="hdate" data-k="date" value="' + String(h.date || "") + '"></td>' +
      '<td class="mutedc">¥' + nf.format(num(h.buy)) + lotsHint(h.buyLots) + '</td>' +
      '<td class="mutedc">¥' + nf.format(num(h.sell)) + lotsHint(h.sellLots) + '</td>' +
      '<td>' + fmtQty(num(h.qty)) + '</td>' +
      '<td class="fee" data-tip="buy">¥' + nf.format(h.buyFee) + '</td>' +
      '<td class="fee" data-tip="sell">¥' + nf.format(h.sellFee) + '</td>' +
      '<td>¥' + nf.format(h.fees) + '</td>' +
      '<td><span class="cell-num net ' + cls(h.net) + '">' + money(h.net, true) + '</span>' +
        '<span class="profit-detail">毛 ' + money(split.gross, true) + ' · 净 ' + money(split.net, true) + '</span></td>' +
      '<td><span class="cell-num rate ' + cls(h.net) + '">' + pct(h.rate) + '</span></td>' +
      '<td><button class="ico del" title="删除这条记录">✕</button></td>' +
    '</tr>';
  }

  function renderHist() {
    var list = sortedHist();
    if (list.length === 0) {
      hbody.innerHTML = '<tr class="empty-row"><td colspan="11"><div class="empty">' +
        '还没有已了结的交易。<br>多头<b>全部卖出</b>（或空头<b>全部买回</b>）后，点持仓行尾的「<b>✓</b>」即可整支存档到这里。</div></td></tr>';
    } else {
      hbody.innerHTML = list.map(histRowHtml).join("");
      Array.prototype.forEach.call(hbody.querySelectorAll("tr[data-id]"), function (tr) {
        var h = null;
        for (var i = 0; i < state.hist.length; i++) { if (state.hist[i].id === tr.dataset.id) { h = state.hist[i]; break; } }
        if (!h) return;
        var mc = (h.minCommAtSave > 0) ? "，最低佣金 " + h.minCommAtSave + " 元" : "";
        tr.querySelector('[data-tip="buy"]').title = "存档时买入佣金 " + h.commBuyAtSave + "% + 过户费 " + h.transferAtSave + "%" + mc;
        tr.querySelector('[data-tip="sell"]').title = "存档时卖出佣金 " + h.commSellAtSave + "% + 印花税 " + h.stampAtSave + "% + 过户费 " + h.transferAtSave + "%" + mc;
      });
    }
    updateSummary();
  }

  hbody.addEventListener("change", function (e) {
    var el = e.target;
    if (!el.classList || !el.classList.contains("hdate")) return;
    var tr = el.closest("tr[data-id]");
    for (var i = 0; i < state.hist.length; i++) {
      if (state.hist[i].id === tr.dataset.id) { state.hist[i].date = el.value || state.hist[i].date; break; }
    }
    save();
    renderHistSum();
  });

  hbody.addEventListener("click", function (e) {
    var del = e.target.closest(".ico.del");
    if (!del) return;
    var tr = del.closest("tr[data-id]");
    var h = null;
    for (var i = 0; i < state.hist.length; i++) { if (state.hist[i].id === tr.dataset.id) { h = state.hist[i]; break; } }
    if (!h) return;
    if (!confirm("删除这条记录？\n\n[" + (h.dir === "short" ? "空" : "多") + "] " + (h.name || "未命名") +
      "　" + (h.date || "") + "\n已实现盈亏 " + money(h.net, true) + "\n\n删除后累计收益会同步减少，可在「误删恢复」中找回。")) return;
    if (!rememberRemoval("hist", [h], "删除交易记录「" + (h.name || "未命名") + "」")) return;
    state.hist = state.hist.filter(function (x) { return x.id !== h.id; });
    save();
    renderHist();
  });

  function renderHistSum(agg) {
    var n = state.hist.length, net = 0, fees = 0, buyFee = 0, sellFee = 0, cost = 0, qty = 0;
    var win = 0, lose = 0, flatN = 0, nLong = 0, nShort = 0;
    state.hist.forEach(function (h) {
      net += h.net; fees += h.fees; buyFee += h.buyFee; sellFee += h.sellFee; cost += h.cost; qty += num(h.qty);
      if (h.net > 0.0000001) win++; else if (h.net < -0.0000001) lose++; else flatN++;
      if (h.dir === "short") nShort++; else nLong++;
    });
    var totalRate = cost > 0 ? net / cost : NaN;
    var winRate = (win + lose) > 0 ? win / (win + lose) : NaN;

    var hNet = $("#h-net");
    hNet.textContent = money(net, true); hNet.className = "hs-v " + cls(net);
    var hTr = $("#h-totalrate");
    hTr.textContent = isFinite(totalRate) ? pct(totalRate) : "—"; hTr.className = "hs-v " + cls(net);
    $("#h-n").textContent = n;
    $("#h-n-sub").textContent = "盈利 " + win + " · 亏损 " + lose + " · 持平 " + flatN +
      (n > 0 ? "（多头 " + nLong + " / 空头 " + nShort + "）" : "");
    $("#h-win").textContent = isFinite(winRate) ? (winRate * 100).toFixed(1) + "%" : "—";
    $("#h-fee").textContent = yuan(fees);

    if (!agg) agg = aggregate();
    $("#h-count-tip").textContent = n === 0
      ? (state.stocks.length ? "还没有已了结的交易（了结后可在此存档）" : "还没有已了结的交易")
      : "已存档 " + n + " 笔 ｜ 持仓表 " + money(agg.total, true) + " ＋ 已存档 " + money(net, true) +
        " = 全部总收益 " + money(r2(net + agg.total), true) + "（与顶部「总收益」一致）";

    $("#h-t-qty").textContent = fmtQty(qty);
    $("#h-t-buyfee").textContent = yuan(buyFee);
    $("#h-t-sellfee").textContent = yuan(sellFee);
    $("#h-t-fee").textContent = yuan(fees);
    var htn = $("#h-t-net");
    htn.textContent = money(net, true); htn.className = cls(net);
    var htr = $("#h-t-rate");
    htr.textContent = isFinite(totalRate) ? pct(totalRate) : "—"; htr.className = cls(net);
    renderMonthly();
  }

  /* ================= 月度收益（已完成记录按月汇总，开关控制显示） =================
     按记录的成交日期归月；净收益柱从 0 轴向两侧伸展（右红盈 / 左绿亏，A股习惯），
     长度按所有月份里 |净收益| 的最大值等比；累计列按时间正序滚动累加（含当月）。 */
  function renderMonthly() {
    var box = $("#monthBox"), body = $("#monthBody");
    if (!box || !body || box.hidden) return;   // 收起时不渲染，省得每次刷新都白算
    var byMonth = {}, order = [];
    function add(date, net, fees, cost, closed) {
      var m = /^\d{4}-\d{2}/.test(String(date || "")) ? String(date).slice(0, 7) : "未知";
      if (!byMonth[m]) { byMonth[m] = { n: 0, win: 0, lose: 0, fees: 0, net: 0, cost: 0 }; order.push(m); }
      var o = byMonth[m];
      if (closed) o.n++;
      o.fees += num(fees) || 0; o.net += num(net) || 0; o.cost += num(cost) || 0;
      if (num(net) > 0.0000001) o.win++; else if (num(net) < -0.0000001) o.lose++;
    }
    function addLog(rows) { rows.forEach(function (r) { add(r.at, r.net, r.fee, r.cost, isFinite(num(r.net))); }); }
    state.stocks.forEach(function (s) {
      var t = tradeTimeline(s);
      if (t.mode === "ordered") addLog(t.rows);
    });
    state.hist.forEach(function (h) {
      if (h.accounting === "ordered" && h.tradeLog.length) addLog(h.tradeLog);
      else add(h.date, h.net, h.fees, h.cost, true);
    });
    if (order.length === 0) {
      body.innerHTML = '<tr class="empty-row"><td colspan="6"><div class="empty">' +
        '还没有可按月统计的交易。补齐持仓成交时间，或存档已了结交易后即可查看。</div></td></tr>';
      return;
    }
    order.sort();                              // YYYY-MM 字典序 = 时间序
    var cum = {}, run = 0;
    order.forEach(function (m) { run += byMonth[m].net; cum[m] = run; });
    order.reverse();                           // 新月份显示在上方
    var maxAbs = 0;
    order.forEach(function (m) { maxAbs = Math.max(maxAbs, Math.abs(byMonth[m].net)); });
    body.innerHTML = order.map(function (m) {
      var o = byMonth[m];
      var rate = o.cost > 0 ? o.net / o.cost : NaN;
      var half = maxAbs > 0 ? Math.abs(o.net) / maxAbs * 50 : 0;
      var bar = '<div class="mbar" title="当月净收益 ' + money(o.net, true) +
        (maxAbs > 0 ? '；柱长按 ' + money(maxAbs, true) + '（最大月）等比' : '') + '">' +
        (Math.abs(o.net) < 0.005 ? "" :
          (o.net > 0
            ? '<i class="pos" style="left:50%;width:' + half.toFixed(1) + '%"></i>'
            : '<i class="neg" style="right:50%;width:' + half.toFixed(1) + '%"></i>')) +
        '</div>';
      return '<tr>' +
        '<td class="mutedc">' + m + '</td>' +
        '<td>' + o.n + '<span class="hint">' + o.win + ' / ' + o.lose + '</span></td>' +
        '<td class="mutedc">' + yuan(o.fees) + '</td>' +
        '<td>' + bar + '</td>' +
        '<td><span class="cell-num net ' + cls(o.net) + '">' + money(o.net, true) + '</span>' +
          (isFinite(rate) ? '<span class="hint sub">收益率 ' + pct(rate) + '</span>' : '') + '</td>' +
        '<td><span class="cell-num net ' + cls(cum[m]) + '">' + money(cum[m], true) + '</span></td>' +
        '</tr>';
    }).join("");
  }
