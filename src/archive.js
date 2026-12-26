  /* ============================================================
     存档（整支了结）
     自动刷新开着时，「当前价」是市场实时价，未必等于你的真实成交价。
     所以存档时单独录入「清盘明细」——可以分多笔、不同价格不同数量，
     这些笔会作为虚拟成交接到"平仓腿"末尾，再走同一套 calcStock —— 不重复实现算法。
     ============================================================ */
  var arcState = null;   // { id, liqQty, tranches: [{id, price, qty}] }

  /* 有效清盘笔 = 价格与数量都填了 */
  function arcValidTranches() {
    if (!arcState) return [];
    return arcState.tranches.filter(function (t) {
      return num(t.price) > 0 && num(t.qty) > 0;
    });
  }
  /* 只填了价格或只填了数量 —— 视为没填完 */
  function arcIncompleteCount() {
    if (!arcState) return 0;
    var n = 0;
    arcState.tranches.forEach(function (t) {
      var hasP = num(t.price) > 0, hasQ = num(t.qty) > 0;
      if (hasP !== hasQ) n++;
    });
    return n;
  }
  /* 清盘明细的合计与校验状态 */
  function arcLiqStat() {
    var valid = arcValidTranches();
    var sumQty = 0, sumAmt = 0;
    valid.forEach(function (t) { sumQty += num(t.qty); sumAmt += num(t.price) * num(t.qty); });
    var need = arcState ? arcState.liqQty : 0;
    return {
      n: valid.length, sumQty: sumQty, sumAmt: r2(sumAmt), need: need,
      left: need - sumQty, incomplete: arcIncompleteCount(),
      ok: Math.abs(need - sumQty) < EPS && arcIncompleteCount() === 0
    };
  }

  /* 把清盘明细当成多笔虚拟成交，接到"平仓腿"上 */
  function arcEffStock(s) {
    var lots = arcValidTranches();
    if (lots.length === 0) return s;
    var c = { id: s.id, dir: s.dir, cur: s.cur, buys: s.buys.slice(), sells: s.sells.slice() };
    lots.forEach(function (t, i) {
      var lot = { id: "__liq" + i + "__", price: String(num(t.price)), qty: String(num(t.qty)),
        at: $("#arcDate").value + "T" + $("#arcTime").value, order: nextTradeOrder(s) + i };
      if (isShort(s)) c.buys.push(lot);   // 空头清盘 = 买回
      else c.sells.push(lot);             // 多头清盘 = 卖出
    });
    return c;
  }

  /* ---------- 清盘明细表 ---------- */
  function liqRowHtml(t) {
    return '<tr data-qid="' + t.id + '">' +
      '<td><input class="f liq" data-k="price" type="number" step="0.001" min="0" placeholder="成交价" value="' +
        String(t.price === undefined || t.price === null ? "" : t.price) + '"></td>' +
      '<td><input class="f liq" data-k="qty" type="number" step="1" min="0" placeholder="股数" value="' +
        String(t.qty === undefined || t.qty === null ? "" : t.qty) + '"></td>' +
      '<td class="liqamt">—</td>' +
      '<td class="actc"><button class="ico del-liq" title="删除这一笔">✕</button></td>' +
    '</tr>';
  }

  function renderLiqRows() {
    var body = $("#arcLiqBody");
    if (!body) return;
    if (!arcState || arcState.tranches.length === 0) {
      body.innerHTML = '<tr class="liq-none"><td colspan="4"><div class="liqempty">' +
        '点右上角「＋ 再添一笔」录入清盘成交（可多笔、不同价格不同数量）</div></td></tr>';
      return;
    }
    body.innerHTML = arcState.tranches.map(liqRowHtml).join("");
  }

  function paintLiqAmounts() {
    if (!arcState) return;
    Array.prototype.forEach.call($("#arcLiqBody").querySelectorAll("tr[data-qid]"), function (tr) {
      var t = null;
      for (var i = 0; i < arcState.tranches.length; i++) {
        if (arcState.tranches[i].id === tr.dataset.qid) { t = arcState.tranches[i]; break; }
      }
      if (!t) return;
      var p = num(t.price), q = num(t.qty);
      var amt = (p > 0 && q > 0) ? p * q : NaN;
      tr.querySelector(".liqamt").textContent = isFinite(amt) ? yuan(amt) : "—";
    });
  }

  function arcAddLiq(qty, noFocus) {
    if (!arcState) return;
    arcState.tranches.push({ id: uid("q"), price: "", qty: qty === undefined ? "" : String(qty) });
    renderLiqRows();
    paintArc();
    if (noFocus) return;
    var rows = $("#arcLiqBody").querySelectorAll("tr[data-qid]");
    var last = rows[rows.length - 1];
    if (last) last.querySelector('[data-k="price"]').focus();
  }

  function kv(k, v) { return '<div class="kv"><span>' + k + '</span><span>' + v + '</span></div>'; }

  function archiveStock(id) {
    var s = findStock(id);
    if (!s) return;
    var sh = isShort(s);
    var label = (s.name || "").trim() || "未命名股票";
    var c = calcStock(s);
    if (c.timeline.error) { alert(c.timeline.error + "\n请先修正流水再存档。"); return; }

    if (!(c.openQty > EPS)) {
      alert(sh ? "「" + label + "」还没有卖出开仓记录，无法存档。"
               : "「" + label + "」还没有买入记录，无法存档。");
      return;
    }
    /* 超卖（平仓多于开仓）时逐笔清盘永远配不平，直接以「强制清盘」模式打开
       —— 这正是这个模式存在的意义（做T 之后数量对不上就属于这类）。 */
    var forceFirst = !!c.over;

    arcState = { id: id, liqQty: c.remainQty > EPS ? c.remainQty : 0, tranches: [] };

    $("#arcTitle").textContent = "存档为已完成交易 · " + label;
    var rows = [];
    if (forceFirst) {
      rows.push('<div class="kv"><span class="warnc">⚠ 数量对不上</span><span class="warnc">' +
        (sh ? "平仓买入 " + fmtQty(c.buyQty) + " 股 > 开仓卖出 " + fmtQty(c.sellQty) + " 股"
            : "卖出 " + fmtQty(c.sellQty) + " 股 > 买入 " + fmtQty(c.buyQty) + " 股") +
        '</span></div>');
      rows.push('<div class="kv"><span class="muted">建议</span><span class="muted">' +
        '用下面的「强制清盘」：直接填你实际成交的价格和数量，盈亏按「价差 × 数量」分两段结算</span></div>');
    }
    rows.push(kv("方向", dirName(s)));
    rows.push(kv(sh ? "开仓（卖出）" : "建仓（买入）",
      fmtQty(c.openQty) + " 股 · " + (sh ? c.sellLots : c.buyLots) + " 笔"));
    rows.push(kv(sh ? "已买回平仓" : "已卖出",
      fmtQty(c.closeQty) + " 股 · " + (sh ? c.buyLots : c.sellLots) + " 笔"));
    rows.push(kv("待清盘", arcState.liqQty > EPS
      ? fmtQty(arcState.liqQty) + " 股（下面逐笔分配）"
      : "无（已全部了结）"));
    $("#arcSummary").innerHTML = rows.join("");

    var wrap = $("#arcLiqWrap");
    if (arcState.liqQty > EPS) {
      wrap.style.display = "";
      $("#arcLiqHint").textContent = "　可分多笔、不同价格不同数量" + (isFinite(c.cur)
        ? "；当前实时价 ¥" + priceStr(c.cur) + " 仅供参考，请填你实际成交的价格"
        : "；请填你实际成交的价格");
      arcAddLiq(undefined, true);   // 先给一笔空行
    } else {
      wrap.style.display = "none";
      renderLiqRows();
    }
    $("#arcDate").value = todayStr();
    $("#arcTime").value = nowTradeTime().slice(11);
    /* 强制清盘的两个输入框每次都清空：数量本来就可能与记录不符，
       预填会把人锚定在错误的数字上；价格也按"不预填实时价"的既定约定留空 */
    $("#arcForcePrice").value = "";
    $("#arcForceQty").value = "";
    $("#arcMask").classList.add("on");
    setArcMode(forceFirst ? "force" : "step");
    setTimeout(function () {
      if (arcMode() === "force") return;          // 强制清盘模式下光标已在价格框
      if (arcState && arcState.liqQty > EPS) {
        var f = $("#arcLiqBody").querySelector('[data-k="price"]');
        if (f) f.focus();
      }
    }, 30);
  }

  function paintArc() {
    if (!arcState) return;
    var s = findStock(arcState.id);
    if (!s) return;

    /* 强制清盘模式：走另一套渲染（价差 × 数量，分两段口径） */
    if (arcMode() === "force") {
      var ff = forceCalc();
      paintForce();
      $("#arcOk").disabled = !(ff && ff.filled && isFinite(ff.net));
      return;
    }

    var needLiq = arcState.liqQty > EPS;
    var st = arcLiqStat();
    var box = $("#arcPreview");

    /* 明细表合计 + 剩余提示 */
    paintLiqAmounts();
    $("#arcLiqQty").textContent = fmtQty(st.sumQty);
    $("#arcLiqAmt").textContent = yuan(st.sumAmt);

    var leftEl = $("#arcLiqLeft");
    var done = needLiq && st.incomplete === 0 && Math.abs(st.left) < EPS;
    leftEl.className = done ? "liqleft good" : "liqleft";
    if (!needLiq) {
      leftEl.innerHTML = "";
    } else if (st.incomplete > 0) {
      leftEl.innerHTML = '<span class="bad">有 ' + st.incomplete + ' 笔没填完</span>（价格和数量都要填）';
    } else if (st.sumQty < st.need - EPS) {
      leftEl.innerHTML = '待清盘 <b>' + fmtQty(st.need) + '</b> 股，已分配 <b>' + fmtQty(st.sumQty) +
        '</b> 股，<span class="bad">还差 ' + fmtQty(st.left) + ' 股</span>';
    } else if (st.sumQty > st.need + EPS) {
      leftEl.innerHTML = '待清盘 <b>' + fmtQty(st.need) + '</b> 股，已分配 <b>' + fmtQty(st.sumQty) +
        '</b> 股，<span class="bad">超出 ' + fmtQty(-st.left) + ' 股</span>';
    } else {
      leftEl.innerHTML = '待清盘 <b>' + fmtQty(st.need) + '</b> 股，<span class="ok">已分配完毕</span>';
    }

    var canOk = !needLiq || st.ok;
    $("#arcOk").disabled = !canOk;

    if (!canOk) {
      box.className = "arcbox";
      box.innerHTML = '<span class="warnc">把待清盘的 ' + fmtQty(st.need) +
        ' 股全部分配完后</span>，这里会实时算出这笔交易最终的盈亏，确认无误再存档。';
      return;
    }

    var c = calcStock(arcEffStock(s));
    if (c.timeline.error) {
      $("#arcOk").disabled = true;
      box.className = "arcbox"; box.textContent = c.timeline.error + " 请检查本次清盘的日期和时间。";
      return;
    }
    var rows = [];
    if (needLiq) {
      rows.push(kv("清盘 " + fmtQty(st.sumQty) + " 股" + (st.n > 1 ? " · " + st.n + " 笔" : "") +
        " · 均价", "¥" + nf.format(st.sumAmt / st.sumQty) + "（金额 " + yuan(st.sumAmt) + "）"));
    }
    rows.push(kv("买入合计 · 加权均价", yuan(c.buyAmount) + " · ¥" + nf.format(c.avgBuyPrice)));
    rows.push(kv("卖出合计 · 加权均价", yuan(c.sellAmount) + " · ¥" + nf.format(c.avgSellPrice)));
    rows.push(kv("交易费用", yuan(r2(c.buyFee + c.sellFee)) +
      "（买 " + yuan(c.buyFee) + " / 卖 " + yuan(c.sellFee) + "）"));
    rows.push(kv(isShort(s) ? "释放成本" : "结转成本", yuan(c.carriedCost)));
    rows.push('<div class="kv"><span>已实现盈亏</span><span class="' + cls(c.realized) + '">' +
      money(c.realized, true) + "（" + pct(c.realizedRate) + "）</span></div>");
    box.className = "arcbox good";
    box.innerHTML = rows.join("");
  }

  function closeArc() {
    arcState = null;
    $("#arcMask").classList.remove("on");
  }

  /* ============================================================
     强制清盘
     用途：做T / 多次进出之后，系统算出来的持仓数量与券商实际对不上
     （例如"卖 100 手、之后用同样的钱买回 101 手"，系统会只剩 1 手）。
     这时直接输入你实际成交的价格和数量：**数量可以比记录的多、也可以少**。

     盈亏口径（2026-09-17 起改为「价差 × 数量」，分两桶结算）：
        已了结部分（记录里已经平掉的那部分）：
          多头 =（已卖出均价 − 建仓买入均价）× 已卖出数量
          空头 =（开仓卖出均价 − 已买回均价）× 已买回数量
        清盘部分（本次输入的成交）：
          多头 =（清盘卖出均价 − 建仓买入均价）×（建仓数量 − 已卖出数量）
          空头 =（开仓卖出均价 − 清盘买回均价）×（开仓数量 − 已买回数量）
     两桶数量之和 = 建仓数量，与「价差 × 建仓数量」一脉相承；
     均价一律用不含费的成交均价，价差取大小、正负由方向决定（谁卖得高谁赚）。

     为什么分两桶：强制清盘前你可能已经先平掉一部分，它的成交价和本次清盘价往往不同。
     把已了结的那部分也按清盘价算，等于用假设价覆盖真实成交价 —— 真实盈亏会被吞掉。

     为什么不用「金额差」（原来的口径）：
       做 T 时"用同样的钱买回更多股"，买卖总金额几乎相等，
       金额差只剩下手续费，看着像没赚 —— 但真实赚到的是「价差 × 数量」。
     费用不进这个公式，仍按当时费率逐笔计提、单独统计在「累计交易费用」卡里。
     ============================================================ */
  function arcMode() {
    var el = document.querySelector('input[name="arcmode"]:checked');
    return el ? el.value : "step";
  }

  function forceCalc() {
    if (!arcState) return null;
    var s = findStock(arcState.id);
    if (!s) return null;
    var sh = isShort(s);
    var c = calcStock(s);
    var price = num($("#arcForcePrice").value);
    var qty = num($("#arcForceQty").value);
    var filled = price > 0 && qty > 0;
    var gross = filled ? tradeAmount(price, qty) : 0;
    /* 空头清盘 = 买回（按买入计费）；多头清盘 = 卖出（按卖出计费，含印花税） */
    var fee = filled ? lotFee(gross, sh).total : 0;

    /* 建仓（开仓）侧的成交均价与数量：空头 = 开仓卖出，多头 = 建仓买入 */
    var openQty = c.openQty;
    var openAvg = sh ? c.avgSellPrice : c.avgBuyPrice;   // 成交均价（不含费）

    /* 强制清盘前已经了结的那部分（记录里的平仓腿）：
       空头 = 已买回，多头 = 已卖出。它们的实际均价往往和本次清盘价不同，
       所以要和清盘部分分开算，否则这部分真实盈亏会被吞掉。 */
    var closedQty = sh ? c.buyQty : c.sellQty;
    var closedAvg = sh ? c.avgBuyPrice : c.avgSellPrice;

    /* 金额口径：仍用于「结转成本 / 收益率分母」，并作为界面上的对照参考。
       对照要把全部腿算进来（已了结的 + 本次清盘的），否则与盈亏口径没法比。 */
    var base, close;
    if (sh) {
      base = r2(c.sellAmount - c.sellFee);                          // 开仓卖出实际到手
      close = filled ? r2(c.buyAmount + c.buyFee + gross + fee) : 0; // 全部买回实际付出（含费）
    } else {
      base = r2(c.buyAmount + c.buyFee);                            // 建仓买入实际付出
      close = filled ? r2(c.sellAmount - c.sellFee + gross - fee) : 0; // 全部卖出实际到手（扣费）
    }
    var amountDiff = filled ? r2(sh ? base - close : close - base) : NaN;

    /* 盈亏口径：价差 × 数量，分两桶算（价差取大小，正负由方向决定）
         已了结部分：建仓均价 − 已了结均价（占 closedQty 股）
         清盘部分  ：建仓均价 − 清盘均价（占 建仓数量 − 已了结数量 股）
       两桶的数量之和恰好等于「建仓数量」，与「价差 × 建仓数量」的口径一脉相承；
       刻意不扣费用（费用单列在「累计交易费用」卡）。 */
    var spreadClosed = (closedQty > EPS && isFinite(closedAvg) && isFinite(openAvg))
      ? (sh ? openAvg - closedAvg : closedAvg - openAvg) : NaN;
    /* 清盘桶的数量以「记录剩余」为准：清盘数量填得比记录多/少只影响记录与差额提示，
       不改变盈亏基数（用户定的口径是「按建仓数量」）。记录显示已全部了结时
       剩余为 0，此时回落到用户填的数量，免得盈亏恒为 0。 */
    var partQty = openQty - closedQty;
    if (partQty <= EPS) partQty = qty;
    var spread = (isFinite(openAvg) && partQty > EPS)
      ? (sh ? openAvg - price : price - openAvg) : NaN;
    var partClosed = isFinite(spreadClosed) ? r2(spreadClosed * closedQty) : 0;
    var partForce = (filled && isFinite(spread)) ? r2(spread * partQty) : NaN;
    if (c.timeline.mode === "ordered") {
      /* 已按时间结转的成交不得再用全周期均价重算。强平仍保留不扣费的旧展示规则。 */
      partClosed = c.timeline.grossRealized;
      var remainingAvg = c.remainQty > EPS ? c.timeline.grossBasis / c.remainQty : NaN;
      spread = sh ? remainingAvg - price : price - remainingAvg;
      partForce = filled && isFinite(spread) ? r2(spread * partQty) : NaN;
      spreadClosed = closedQty > EPS ? partClosed / closedQty : NaN;
    }
    var net = (filled && isFinite(partForce)) ? r2(partClosed + partForce) : NaN;

    return { s: s, sh: sh, c: c, price: price, qty: qty, gross: gross, fee: fee,
             filled: filled, base: base, close: close,
             openQty: openQty, openAvg: openAvg,
             closedQty: closedQty, closedAvg: closedAvg, spreadClosed: spreadClosed,
             partQty: partQty, partClosed: partClosed, partForce: partForce,
             spread: spread, amountDiff: amountDiff, net: net,
             recQty: c.remainQty, diff: filled ? r2(qty - c.remainQty) : NaN };
  }

  function paintForce() {
    var f = forceCalc();
    if (!f) return;
    var sh = f.sh, c = f.c;
    var lbl = $("#arcForcePriceLbl");
    if (lbl) lbl.textContent = sh ? "买回价 ¥" : "清盘卖出价 ¥";

    var hint = [];
    hint.push("记录：" + (sh ? "开仓卖出 " : "建仓买入 ") + fmtQty(c.openQty) + " 股" +
      (f.closedQty > EPS
        ? " · " + (sh ? "已买回平仓 " : "已卖出平仓 ") + fmtQty(f.closedQty) + " 股"
        : "") +
      " · 剩余 " + fmtQty(c.remainQty) + " 股" +
      (c.over ? "（⚠ 平仓多于开仓，逐笔清盘配不平）" : ""));
    if (f.filled) {
      var d = f.diff;
      hint.push("本次 " + fmtQty(f.qty) + " 股" +
        (Math.abs(d) > EPS
          ? "（比记录剩余" + (d > 0 ? "多 " : "少 ") + fmtQty(Math.abs(d)) + " 股，允许）"
          : "（与记录剩余一致）"));
    } else {
      hint.push("填成交价与数量即可；数量比记录的多或少都没关系");
    }
    $("#arcForceHint").innerHTML = hint.join("　·　");

    var rows = [];
    rows.push(kv(sh ? "开仓卖出（记录）" : "建仓买入（记录）",
      fmtQty(f.openQty) + " 股 · 成交均价 ¥" + pexact(f.openAvg)));
    if (c.timeline.mode === "ordered") {
      rows.push(kv("剩余部分成交成本（不含费）", c.remainQty > EPS ? price3(c.timeline.grossBasis / c.remainQty) : "已全部平仓，请使用逐笔清盘直接存档"));
    }
    if (f.closedQty > EPS) {
      rows.push(kv(sh ? "已买回平仓（记录）" : "已卖出平仓（记录）",
        fmtQty(f.closedQty) + " 股 · 成交均价 ¥" + pexact(f.closedAvg)));
    }
    rows.push(kv(sh ? "清盘买回（本次）" : "清盘卖出（本次）", f.filled
      ? fmtQty(f.qty) + " 股 · 成交均价 ¥" + pexact(f.price) : "待填"));
    if (f.filled) {
      /* 已了结的那部分单独列：它的成交价与本次清盘价往往不同，混在一起就看不出被吞掉了 */
      if (f.closedQty > EPS && isFinite(f.spreadClosed)) {
        rows.push(kv("已了结部分（记录）", "价差 " + (f.spreadClosed > 0 ? "+" : "") +
          pexact(f.spreadClosed) + " × " + fmtQty(f.closedQty) + " 股 = " +
          money(f.partClosed, true)));
      }
      rows.push(kv("清盘部分（本次）", "价差 " + (f.spread > 0 ? "+" : "") +
        pexact(f.spread) + " × " + fmtQty(f.partQty) + " 股 = " +
        money(f.partForce, true)));
    }
    rows.push('<div class="kv"><span>已实现盈亏（价差 × 数量，合计）</span><span class="' +
      (f.filled ? cls(f.net) : "flat") + '">' + (f.filled ? money(f.net, true) : "—") + "</span></div>");
    /* 口径与对照说明单独占一行整宽：塞进 .kv 的右列会在窄弹窗里折得很碎 */
    var note = [];
    if (c.timeline.mode === "ordered") {
      note.push("<b>口径</b>：已了结部分保留按成交顺序结转的毛收益，其余按剩余持仓的成交成本与本次清盘价结算，不追溯改写历史成交。");
    } else if (f.closedQty > EPS) {
      note.push('<b>口径</b>：已了结的 ' + fmtQty(f.closedQty) + ' 股按记录均价 ¥' +
        pexact(f.closedAvg) + " 算，其余 " + fmtQty(f.partQty) + " 股按本次清盘价 ¥" +
        pexact(f.price) + " 算；两段数量之和 = " + (sh ? "开仓" : "建仓") + "数量 " +
        fmtQty(f.openQty) + " 股");
    } else {
      note.push('<b>口径</b>：卖出均价 − 买入均价，再乘 ' + fmtQty(f.partQty) +
        " 股（= " + (sh ? "开仓" : "建仓") + "数量）；价差取大小，正负由方向决定");
    }
    note.push("<b>不扣费用</b>：费用按当时费率逐笔计提，单列在顶部「累计交易费用」卡");
    if (f.filled && Math.abs(f.diff) > EPS) {
      note.push("<b>数量差异</b>：本次填的 " + fmtQty(f.qty) + " 股与记录剩余 " +
        fmtQty(f.c.remainQty) + " 股相差 " + fmtQty(Math.abs(f.diff)) +
        " 股，盈亏基数取记录剩余（= " + (sh ? "开仓" : "建仓") + "数量 − 已了结数量），" +
        "差异只影响记录里的股数，不影响盈亏");
    }
    if (f.filled && isFinite(f.amountDiff)) {
      note.push('<b>对照</b>：金额差口径（到手 − 付出，含全部腿与费用）= ' +
        money(f.amountDiff, true) + " —— 与上面的差额就是各笔手续费");
    }
    rows.push('<div class="arcnote">' + note.join("<br>") + "</div>");
    var box = $("#arcPreview");
    box.className = f.filled ? "arcbox good" : "arcbox";
    box.innerHTML = rows.join("");
  }

  /* 切换模式：step = 逐笔清盘（原有逻辑），force = 强制清盘 */
  function setArcMode(m) {
    var force = m === "force";
    var radio = document.querySelector('input[name="arcmode"][value="' + m + '"]');
    if (radio) radio.checked = true;
    $("#arcLiqWrap").style.display =
      force ? "none" : (arcState && arcState.liqQty > EPS ? "" : "none");
    $("#arcForceWrap").style.display = force ? "" : "none";
    $("#arcOk").textContent = force ? "确认强制清盘" : "确认存档";
    paintArc();
    if (force) {
      setTimeout(function () { var el = $("#arcForcePrice"); if (el) el.focus(); }, 30);
    }
  }

  function confirmArcForce() {
    if (!arcState) return;
    var s = findStock(arcState.id);
    if (!s) { closeArc(); return; }
    var f = forceCalc();
    if (f && f.c.timeline.mode === "ordered" && !(f.c.remainQty > EPS)) { alert("这支持仓已按流水全部平仓，请用「逐笔清盘」直接存档，无需再录一笔强制清盘。"); return; }
    if (!f || !f.filled) { alert("请先填好成交价和数量（都要大于 0）。"); return; }
    if (!(f.base > 0)) {
      alert("这支股票没有建仓 / 开仓记录，算不出要结算的金额，无法强制清盘。");
      return;
    }
    var sh = f.sh, label = (s.name || "").trim() || "未命名股票";
    var dateStr = $("#arcDate").value || todayStr();
    if (f.c.timeline.mode === "ordered") {
      var at = tradeTime(dateStr + "T" + $("#arcTime").value);
      var last = f.c.timeline.rows[f.c.timeline.rows.length - 1];
      if (!at || at < last.at) { alert("本次清盘时间不能早于最后一笔已有成交，请检查日期和时间。"); return; }
    }
    var priceS = priceStr(f.price);
    var need = [ (sh ? "开仓卖出" : "建仓买入") + "：" + fmtQty(f.openQty) + " 股 · 成交均价 ¥" +
        pexact(f.openAvg),
      (sh ? "清盘买回" : "清盘卖出") + "：" + fmtQty(f.qty) + " 股 @ ¥" + priceS ];
    if (f.closedQty > EPS) {
      need.push((sh ? "已买回平仓（记录）" : "已卖出平仓（记录）") + "：" + fmtQty(f.closedQty) +
        " 股 · 成交均价 ¥" + pexact(f.closedAvg));
      need.push("已了结部分：" + (f.spreadClosed > 0 ? "+" : "") + pexact(f.spreadClosed) + " × " +
        fmtQty(f.closedQty) + " 股 = " + money(f.partClosed, true));
    }
    need.push("清盘部分：" + (f.spread > 0 ? "+" : "") + pexact(f.spread) + " × " +
      fmtQty(f.partQty) + " 股 = " + money(f.partForce, true));
    need.push("已实现盈亏（合计）：" + money(f.net, true));
    need.push("");
    need.push("系统记录的剩余是 " + fmtQty(f.c.remainQty) + " 股，本次清盘 " + fmtQty(f.qty) + " 股" +
      (Math.abs(f.diff) > EPS ? "（相差 " + fmtQty(Math.abs(f.diff)) + " 股）" : "") + "。");
    need.push(f.c.timeline.mode === "ordered" ? "已了结部分保留流水结转的毛收益；其余按剩余成交成本与本次清盘价结算，均不含费；" : "盈亏按「价差 × 数量」分两段结算（已了结的按记录均价、其余的按本次清盘价，均不含费）；");
    need.push("这支股票原来的中间买卖记录不再单独计算盈亏；");
    need.push("整支股票会移到下方「已完成交易记录」。");
    if (!confirm("强制清盘「" + label + "」\n\n" + need.join("\n"))) return;

    /* 记录里的均价/数量/金额要把「已了结的那部分」一起算进来，否则
       均价 × 股数 ≠ 金额，导出的 CSV 会和已实现盈亏对不上。 */
    var histBuyQty = sh ? f.c.buyQty + f.qty : f.c.buyQty;
    var histSellQty = sh ? f.c.sellQty : f.c.sellQty + f.qty;
    var histBuyAmt = sh ? r2(f.c.buyAmount + f.gross) : f.c.buyAmount;
    var histSellAmt = sh ? f.c.sellAmount : r2(f.c.sellAmount + f.gross);
    state.hist.push({
      id: uid("h"), date: dateStr, name: s.name || "", code: s.code || "", dir: s.dir,
      accounting: "forced", tradeLog: tradeTimeline({ dir: s.dir,
        buys: s.buys.concat(sh ? [{ price: String(f.price), qty: String(f.qty), at: dateStr + "T" + $("#arcTime").value, order: nextTradeOrder(s) }] : []),
        sells: s.sells.concat(sh ? [] : [{ price: String(f.price), qty: String(f.qty), at: dateStr + "T" + $("#arcTime").value, order: nextTradeOrder(s) }]) }).rows,
      buy: (histBuyQty > 0 ? histBuyAmt / histBuyQty : f.price).toFixed(4),
      sell: (histSellQty > 0 ? histSellAmt / histSellQty : f.price).toFixed(4),
      qty: String(sh ? histBuyQty : histSellQty),
      buyQty: histBuyQty, sellQty: histSellQty,
      buyLots: sh ? f.c.buyLots + 1 : f.c.buyLots,
      sellLots: sh ? f.c.sellLots : f.c.sellLots + 1,
      buyAmount: histBuyAmt, sellAmount: histSellAmt,
      buyFee: r2(f.c.buyFee + (sh ? f.fee : 0)),
      sellFee: r2(f.c.sellFee + (sh ? 0 : f.fee)),
      fees: r2(f.c.buyFee + f.c.sellFee + f.fee),
      cost: f.base, net: f.net, rate: f.base > 0 ? f.net / f.base : NaN,
      /* 计划快照：为后面按策略归因留数据（止损价是算 R 倍数的分母） */
      planWhy: planOf(s).why, planTag: planOf(s).tag,
      planStop: num(planOf(s).stop) || 0, planTarget: num(planOf(s).target) || 0,
      forced: true, forcePrice: f.price, forceQty: f.qty,
      commBuyAtSave: state.fees.commBuy, commSellAtSave: state.fees.commSell,
      stampAtSave: state.fees.stamp, transferAtSave: state.fees.transfer, minCommAtSave: state.fees.minComm
    });

    state.stocks = state.stocks.filter(function (x) { return x.id !== arcState.id; });
    keepOnBoard(s);              // 平仓不等于不再关心：留在看板上继续盯高低位
    closeArc();
    save();
    renderTable();
    renderHist();
    renderWatchPanel();
    refreshWatchKlines(false);   // 新留在看板上的这支还没有K线缓存，顺手拉一次
    paintBackupStatus("已强制清盘「" + label + "」· " + fmtQty(f.qty) + " 股 @ ¥" + priceS +
      " · 已实现 " + money(f.net, true), "ok");
    var panel = $("#histPanel");
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function confirmArc() {
    if (!arcState) return;
    var s = findStock(arcState.id);
    if (!s) { closeArc(); return; }
    var sh = isShort(s);
    var label = (s.name || "").trim() || "未命名股票";
    var needLiq = arcState.liqQty > EPS;
    var st = arcLiqStat();
    if (needLiq && !st.ok) { paintArc(); return; }

    var c = calcStock(arcEffStock(s));
    if (c.timeline.error) { alert(c.timeline.error); return; }
    if (!qtyEq(c.openQty, c.closeQty)) {
      alert("加上清盘数量后仍未完全了结，请检查明细。\n\n开仓 " + fmtQty(c.openQty) +
        " 股 / 平仓 " + fmtQty(c.closeQty) + " 股");
      return;
    }

    var dateStr = $("#arcDate").value || todayStr();
    state.hist.push({
      id: uid("h"), date: dateStr, name: s.name || "", code: s.code || "", dir: s.dir,
      accounting: c.timeline.mode, tradeLog: c.timeline.rows,
      buy: c.avgBuyPrice.toFixed(4), sell: c.avgSellPrice.toFixed(4), qty: String(c.openQty),
      buyQty: c.buyQty, sellQty: c.sellQty, buyLots: c.buyLots, sellLots: c.sellLots,
      buyAmount: c.buyAmount, sellAmount: c.sellAmount,
      buyFee: c.buyFee, sellFee: c.sellFee, fees: r2(c.buyFee + c.sellFee),
      cost: c.carriedCost, net: c.realized, rate: c.realizedRate,
      /* 计划快照：为后面按策略归因留数据（止损价是算 R 倍数的分母） */
      planWhy: planOf(s).why, planTag: planOf(s).tag,
      planStop: num(planOf(s).stop) || 0, planTarget: num(planOf(s).target) || 0,
      commBuyAtSave: state.fees.commBuy, commSellAtSave: state.fees.commSell,
      stampAtSave: state.fees.stamp, transferAtSave: state.fees.transfer, minCommAtSave: state.fees.minComm
    });

    var liqNote = "";
    if (needLiq) {
      var valid = arcValidTranches();
      liqNote = (valid.length === 1)
        ? "（清盘 " + fmtQty(st.sumQty) + " 股 @ ¥" + priceStr(num(valid[0].price)) + "）"
        : "（清盘 " + fmtQty(st.sumQty) + " 股 · " + valid.length + " 笔均价 ¥" +
          priceStr(st.sumAmt / st.sumQty) + "）";
    }
    state.stocks = state.stocks.filter(function (x) { return x.id !== arcState.id; });
    keepOnBoard(s);              // 平仓不等于不再关心：留在看板上继续盯高低位
    closeArc();
    save();
    renderTable();
    renderHist();
    renderWatchPanel();
    refreshWatchKlines(false);   // 新留在看板上的这支还没有K线缓存，顺手拉一次
    paintBackupStatus("已存档「" + label + "」" + liqNote + " · 已实现 " + money(c.realized, true), "ok");

    var panel = $("#histPanel");
    if (panel && panel.scrollIntoView) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  $("#arcClose").addEventListener("click", closeArc);
  $("#arcCancel").addEventListener("click", closeArc);
  $("#arcMask").addEventListener("click", function (e) { if (e.target === this) closeArc(); });
  $("#arcOk").addEventListener("click", function () {
    if (arcMode() === "force") confirmArcForce(); else confirmArc();
  });
  Array.prototype.forEach.call(document.querySelectorAll('input[name="arcmode"]'), function (el) {
    el.addEventListener("change", function () { if (this.checked) setArcMode(this.value); });
  });
  ["#arcForcePrice", "#arcForceQty"].forEach(function (sel) {
    $(sel).addEventListener("input", paintArc);
    $(sel).addEventListener("keydown", function (e) {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (!$("#arcOk").disabled) confirmArcForce();
    });
  });
  ["#arcDate", "#arcTime"].forEach(function (sel) { $(sel).addEventListener("input", paintArc); });
  $("#arcAddLiq").addEventListener("click", function () { arcAddLiq(); });
  $("#arcAutoFill").addEventListener("click", function () {
    if (!arcState) return;
    var st = arcLiqStat();
    if (st.left <= EPS && st.incomplete === 0) { alert("待清盘的 " + fmtQty(st.need) + " 股已经分配完了。"); return; }
    /* 优先补到"已填价格但没填数量"的那一笔，省得再多一行 */
    var target = null;
    arcState.tranches.forEach(function (t) {
      if (num(t.price) > 0 && !(num(t.qty) > 0)) target = t;
    });
    if (target) {
      target.qty = String(st.left > EPS ? st.left : st.need);
      renderLiqRows();
      paintArc();
      return;
    }
    arcAddLiq(st.left > EPS ? st.left : st.need);
  });
  $("#arcLiqBody").addEventListener("input", function (e) {
    var el = e.target;
    if (!el.classList || !el.classList.contains("liq") || !arcState) return;
    var tr = el.closest("tr[data-qid]");
    for (var i = 0; i < arcState.tranches.length; i++) {
      if (arcState.tranches[i].id === tr.dataset.qid) { arcState.tranches[i][el.dataset.k] = el.value; break; }
    }
    paintArc();
  });
  $("#arcLiqBody").addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    var el = e.target;
    if (!el.classList || !el.classList.contains("liq")) return;
    e.preventDefault();
    if (!$("#arcOk").disabled) confirmArc();
    else arcAddLiq();
  });
  $("#arcLiqBody").addEventListener("click", function (e) {
    var d = e.target.closest(".del-liq");
    if (!d || !arcState) return;
    var qid = d.closest("tr[data-qid]").dataset.qid;
    arcState.tranches = arcState.tranches.filter(function (t) { return t.id !== qid; });
    renderLiqRows();
    paintArc();
  });
