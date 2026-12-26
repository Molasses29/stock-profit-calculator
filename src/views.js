  /* ================= 持仓表：渲染 ================= */
  function lotTimeLabel(lot) {
    var at = tradeTime(lot.at);
    return at ? at.slice(5, 10) : "补时间";
  }
  function lotRowHtml(kind, lot) {
    return '<tr class="lot-row" data-lot="' + lot.id + '" data-kind="' + kind + '">' +
      '<td><input class="f lot" data-k="price" type="number" step="0.001" min="0" placeholder="0.00" value="' +
        (lot.price === undefined || lot.price === null ? "" : String(lot.price)) + '"></td>' +
      '<td><input class="f lot" data-k="qty" type="number" step="1" min="0" placeholder="0" value="' +
        (lot.qty === undefined || lot.qty === null ? "" : String(lot.qty)) + '"></td>' +
      '<td class="lot-amt mutedc">—</td>' +
      '<td class="lot-fee fee">—</td>' +
      '<td class="lot-time-cell"><button type="button" class="edit-lot-time">' + lotTimeLabel(lot) + '</button>' +
        '<dialog class="lot-time-dialog" aria-label="编辑成交时间">' +
          '<div class="lot-time-heading">成交时间 <button type="button" class="ico close-lot-time" aria-label="关闭时间编辑">✕</button></div>' +
          '<div class="lot-time-fields"><label>成交日期与时间<input class="f lot trade-at" data-k="at" type="datetime-local" step="1" aria-label="成交时间" value="' + escAttr(tradeTime(lot.at)) + '"></label>' +
          '<label>同刻顺序 <input class="f lot trade-order" data-k="order" type="number" min="1" step="1" aria-label="同刻顺序" value="' + escAttr(lot.order || "") + '"></label>' +
          '<p>同一时刻的成交按顺序号结算。修改即保存。</p><button type="button" class="btn primary close-lot-time">完成</button></div></dialog></td>' +
      '<td><button class="ico del-lot" title="删除这笔">✕</button></td>' +
    '</tr>';
  }

  function lotTableHtml(s, kind) {
    var sh = isShort(s);
    var lots = kind === "buy" ? s.buys : s.sells;
    // 多头：买入=建仓 / 卖出=平仓　　空头：卖出=开仓 / 买入=平仓
    var role = sh ? (kind === "sell" ? "opening" : "closing")
                  : (kind === "buy" ? "opening" : "closing");
    var roleText = role === "opening" ? (sh ? "开仓" : "建仓 / 加仓") : "平仓 / 减仓";

    var body = lots.length
      ? lots.map(function (l) { return lotRowHtml(kind, l); }).join("")
      : '<tr class="lot-none"><td colspan="6"><div class="lot-empty">还没有' +
        (kind === "buy" ? "买入" : "卖出") + "记录</div></td></tr>";

    return '<div class="lot-col ' + role + '" data-kind="' + kind + '">' +
      '<div class="lot-head">' +
        '<div class="lt">' + (kind === "buy" ? "买入明细" : "卖出明细") + '<em>' + roleText + '</em></div>' +
        '<button class="btn sm add-lot" data-kind="' + kind + '">＋ 加一笔</button>' +
      '</div>' +
      '<div class="lot-scroll"><table class="lot-table">' +
        '<thead><tr>' +
          '<th style="width:20%">' + (kind === "buy" ? "买入价" : "卖出价") + ' ¥</th>' +
          '<th style="width:16%">股数</th>' +
          '<th style="width:24%">金额</th>' +
          '<th style="width:15%">费用</th>' +
          '<th style="width:17%">时间</th>' +
          '<th style="width:8%"></th>' +
        '</tr></thead>' +
        '<tbody>' + body + '</tbody>' +
        '<tfoot><tr>' +
          '<td class="lft">合计</td>' +
          '<td class="lt-qty">0</td>' +
          '<td class="lt-amt">¥0.00</td>' +
          '<td class="lt-fee">¥0.00</td>' +
          '<td></td>' +
          '<td></td>' +
        '</tr></tfoot>' +
      '</table></div>' +
    '</div>';
  }

  function escAttr(v) { return String(v == null ? "" : v).replace(/"/g, "&quot;"); }

  /* 交易计划输入卡：入场理由 / 策略标签 / 止损 / 目标 / 账户资金 / 单笔风险%
     填了止损价后，下面会实时给出「初始风险、建议股数、当前 R 倍数」。 */
  function planBoxHtml(s) {
    var p = normalizePlan(s.plan);
    function inp(k, ph, type) {
      return '<input class="f pin' + (type === "num" ? " num" : "") + '" data-pk="' + k + '"' +
        (type === "num" ? ' type="number" step="0.001" min="0"' : ' type="text"') +
        ' placeholder="' + escAttr(ph) + '" value="' + escAttr(p[k]) + '">';
    }
    return '<details class="planbox">' +
      '<summary class="ptitle">交易计划 <span class="hint">理由、止损、目标与仓位建议 · 点此编辑</span></summary>' +
      '<div class="prow">' +
        '<label class="pwhy">入场理由' + inp("why", "如：15日低位 + 板块回暖") + '</label>' +
        '<label>策略标签' + inp("tag", "低位轮动 / 做T / …", "text") + '</label>' +
        '<label>止损价 ¥' + inp("stop", "必填", "num") + '</label>' +
        '<label>目标价 ¥' + inp("target", "可空", "num") + '</label>' +
        '<label>账户资金 ¥' + inp("capital", "可选", "num") + '</label>' +
        '<label>单笔风险 %' + inp("riskPct", "如 1", "num") + '</label>' +
      '</div>' +
      '<div class="pnote"></div>' +
    '</details>';
  }

  /* 初始风险 / 建议股数 / 当前 R 倍数：
     R = 盈亏 ÷ 初始风险，短线用它衡量单笔表现，消除「仓位大小」的干扰。 */
  function planMetrics(s) {
    var p = normalizePlan(s.plan);
    var c = calcStock(s);
    var sh = c.isShort;
    var entry = sh ? c.avgSellPrice : c.avgBuyPrice;      // 开仓均价（不含费）
    var stop = num(p.stop);
    var target = num(p.target);
    var cur = effCur(s);            // 手填价优先，没填用行情价
    var riskPerShare = NaN, rMul = NaN;
    if (isFinite(entry) && isFinite(stop) && stop > 0) {
      riskPerShare = sh ? (stop - entry) : (entry - stop);
      if (riskPerShare > 0 && isFinite(cur)) {
        rMul = sh ? (entry - cur) / riskPerShare : (cur - entry) / riskPerShare;
      }
    }
    /* 建议股数 = 账户资金 × 风险% ÷ 每股风险，按 100 股整手取整（向下） */
    var capital = num(p.capital), riskPct = num(p.riskPct), lots = NaN, suggestQty = NaN;
    if (isFinite(capital) && isFinite(riskPct) && isFinite(riskPerShare) && riskPerShare > 0) {
      suggestQty = capital * riskPct / 100 / riskPerShare;
      lots = Math.floor(suggestQty / 100) * 100;
    }
    return { p: p, entry: entry, stop: stop, target: target, cur: cur,
      riskPerShare: riskPerShare, rMul: rMul, suggestQty: suggestQty, lots: lots };
  }

  function planNoteHtml(s) {
    var m = planMetrics(s);
    var bits = [];
    if (!isFinite(m.entry)) {
      bits.push('<span class="mutedc">先填买入明细（多少钱多少股），这里才会出现均价</span>');
    } else if (!(isFinite(m.riskPerShare) && m.riskPerShare > 0)) {
      bits.push('<span class="mutedc">填<b>止损价</b>后自动算出初始风险、建议仓位与 R 倍数</span>');
    } else {
      bits.push('每股初始风险 <b>' + yuan(m.riskPerShare) + '</b>');
      if (isFinite(m.target) && m.target > 0) {
        var rr = m.target === m.stop ? NaN
          : (s.dir === "short" ? (m.entry - m.target) : (m.target - m.entry)) / m.riskPerShare;
        bits.push(isFinite(rr) ? '目标盈亏比 <b>' + rr.toFixed(1) + 'R</b>' : '目标价无效');
      }
      if (isFinite(m.lots) && m.lots > 0) {
        bits.push('按资金 ' + yuan(num(m.p.capital)) + ' × 风险 ' + num(m.p.riskPct) +
          '% → 建议 <b>' + fmtQty(m.lots) + ' 股</b>（约 ' + fmtQty(Math.round(m.suggestQty)) + '）');
      }
      if (isFinite(m.rMul)) bits.push('当前 <b class="' + cls(m.rMul) + '">' + m.rMul.toFixed(2) + 'R</b>');
    }
    return bits.join('　·　');
  }

  /* 平仓侧还没有任何记录时，不渲染一整张空表，只留一个录入入口。
     建仓时你手上还没有可卖（或可买回）的量，那张空表只是噪音；
     等真正要平仓/减仓时点这个按钮，表才出现。 */
  function lotStubHtml(s, kind) {
    var isBuy = kind === "buy";
    return '<div class="lot-stub" data-kind="' + kind + '">' +
      '<button class="btn sm add-lot" data-kind="' + kind + '">＋ ' +
        (isBuy ? "录入买入明细" : "录入卖出明细") + '</button>' +
      '<span class="hint">' + (isBuy ? "空头平仓 / 减仓时再填" : "平仓 / 减仓时再填") + '</span>' +
    '</div>';
  }

  function detailHtml(s) {
    // 建仓在左、平仓在右：多头先买后卖，空头先卖后买。
    var order = isShort(s) ? ["sell", "buy"] : ["buy", "sell"];
    var opening = order[0], closing = order[1];
    var closingLots = closing === "buy" ? s.buys : s.sells;
    return '<tr class="detail-row" data-for="' + s.id + '"><td colspan="8"><div class="detail">' +
      planBoxHtml(s) +
      '<p class="timeline-note"></p>' +
      '<div class="lots">' + lotTableHtml(s, opening) +
        (closingLots.length ? lotTableHtml(s, closing) : lotStubHtml(s, closing)) +
      '</div>' +
      '<div class="lot-note"></div>' +
    '</div></td></tr>';
  }

  function stockRowHtml(s) {
    return '<tr class="stock-row' + (s.expanded ? ' open' : '') + '" data-id="' + s.id + '">' +
      '<td class="lft nametd"><span class="caret">' + (s.expanded ? "▾" : "▸") + '</span>' +
        dirPill(s.dir, true) +
        '<input class="f code" data-k="code" type="text" placeholder="代码" value="' +
        String(s.code || "").replace(/"/g, "&quot;") + '">' +
        '<input class="f name" data-k="name" type="text" placeholder="名称（可自动填）" value="' +
        String(s.name || "").replace(/"/g, "&quot;") + '"></td>' +
      '<td class="c-hold"><span class="cell-num hold">—</span><span class="hint sub"></span></td>' +
      '<td class="c-cost"><span class="cell-num cost">—</span><span class="hint sub"></span><div class="cbar-holder"></div><div class="planline"></div></td>' +
      '<td class="curtd"><input class="f cur" data-k="cur" type="number" step="0.001" min="0" placeholder="0.00" value="' +
        String(s.cur || "") + '"><span class="hint qh"></span></td>' +
      '<td class="c-float"><span class="cell-num net">—</span><span class="hint sub"></span></td>' +
      '<td class="c-real"><span class="cell-num net">—</span><span class="hint sub"></span></td>' +
      '<td class="c-total"><span class="cell-num net">—</span><span class="hint sub"></span></td>' +
      '<td class="act">' +
        '<button class="ico done" title="整支存档为已完成交易（需已全部了结）">✓</button>' +
        '<button class="ico del" title="删除这支股票">✕</button>' +
      '</td>' +
    '</tr>';
  }

  function renderTable() {
    var html = "";
    state.stocks.forEach(function (s) {
      html += stockRowHtml(s);
      if (s.expanded) html += detailHtml(s);
    });
    tbody.innerHTML = html || '<tr class="empty-row"><td colspan="8"><div class="empty">' +
      '还没有股票。用右上角「＋ 添加多头」或「＋ 添加空头（卖空）」开始——<b>一支股票可以填多笔价格和多笔股数</b>，' +
      '适合分批建仓、分批卖出、分批平仓。<br>要补录历史交易，填一笔开仓 + 一笔平仓（当前价留空）后点行尾「✓」即可。</div></td></tr>';
    refreshAll();
  }

  function findStock(id) {
    for (var i = 0; i < state.stocks.length; i++) { if (state.stocks[i].id === id) return state.stocks[i]; }
    return null;
  }

  /* ================= 持仓表：数值刷新（不重建 DOM，保住输入焦点） ================= */
  function paintStockRow(tr) {
    var s = findStock(tr.dataset.id);
    if (!s) return null;
    var c = calcStock(s);
    var sh = c.isShort;

    var holdEl = tr.querySelector(".c-hold .hold");
    var holdSub = tr.querySelector(".c-hold .sub");
    var costEl = tr.querySelector(".c-cost .cost");
    var costSub = tr.querySelector(".c-cost .sub");
    var floatEl = tr.querySelector(".c-float .net");
    var floatSub = tr.querySelector(".c-float .sub");
    var realEl = tr.querySelector(".c-real .net");
    var realSub = tr.querySelector(".c-real .sub");
    var totalEl = tr.querySelector(".c-total .net");
    var totalSub = tr.querySelector(".c-total .sub");

    /* —— 持仓股数 —— */
    if (c.timeline.error) {
      holdEl.textContent = fmtQty(c.remainQty); holdEl.className = "cell-num hold warnc";
      holdSub.textContent = "⚠ 成交顺序有误"; holdSub.className = "hint sub warnc";
      holdSub.title = c.timeline.error;
    } else if (c.buyLots === 0 && c.sellLots === 0) {
      holdEl.textContent = "—"; holdEl.className = "cell-num hold flat";
      holdSub.textContent = "填写" + (sh ? "卖出开仓" : "买入") + "明细";
      holdSub.className = "hint sub";
    } else if (c.over) {
      holdEl.textContent = fmtQty(c.remainQty); holdEl.className = "cell-num hold warnc";
      holdSub.textContent = sh ? "⚠ 平仓多于开仓" : "⚠ 卖出多于买入";
      holdSub.className = "hint sub warnc";
    } else {
      holdEl.textContent = fmtQty(c.remainQty);
      holdEl.className = "cell-num hold" + (qtyEq(c.remainQty, 0) ? " flat" : "");
      var done = qtyEq(c.remainQty, 0) && c.openQty > 0 && c.closeQty > 0;
      /* 方向已由行首的多/空标记表达，这里不再重复，用「买/卖」「开/平」单字省宽度。
         数量与标签之间用不断行空格，折行时整段一起走（否则会出现单独一行的「0」）。 */
      holdSub.innerHTML = (sh ? "开\u00a0" : "买\u00a0") + fmtQty(c.openQty) +
        " · " + (sh ? "平\u00a0" : "卖\u00a0") + fmtQty(c.closeQty) +
        (done ? ' · <span class="nb">' + (sh ? "已平完，可存档" : "已清仓，可存档") + "</span>" : "");
      holdSub.className = "hint sub" + (done ? " warnc" : "");
    }

    /* —— 含费成本价 / 开仓均价 —— */
    var qcode = toQuoteCode(String(s.code || "").trim());
    if (isFinite(c.unitCost)) {
      costEl.textContent = price3(c.unitCost);
      costEl.className = "cell-num cost";
      var lotN = sh ? c.sellLots : c.buyLots;
      costSub.innerHTML = "均价\u00a0" + price3(sh ? c.avgSellPrice : c.avgBuyPrice) +
        (lotN > 1 ? " · " + lotN + "\u00a0笔" : "");   // 只有多笔才标笔数，避免单笔时白占一行宽度
      if (c.timeline.mode === "ordered") costSub.textContent = c.remainQty > EPS ? "剩余持仓 · 移动加权成本" : "已清仓 · 历次开仓均价";
    } else {
      costEl.textContent = "—"; costEl.className = "cell-num cost flat";
      costSub.textContent = sh ? "暂无卖出开仓" : "暂无买入";
    }
    /* 分位槽：开仓均价 = 固定刻度；当前价（手填优先，没填用实时价）= 浮动圆点。
       就算还没建仓（无均价），有当前价也画一条只有圆点的槽。 */
    var cbarHolder = tr.querySelector(".c-cost .cbar-holder");
    if (cbarHolder) {
      cbarHolder.innerHTML = klinePosBar(qcode,
        isFinite(sh ? c.avgSellPrice : c.avgBuyPrice) ? (sh ? c.avgSellPrice : c.avgBuyPrice) : 0,
        c.hasCur ? c.cur : 0);
    }

    /* —— 浮动盈亏 —— */
    if (isFinite(c.floatNet)) {
      floatEl.textContent = money(c.floatNet, true);
      floatEl.className = "cell-num net " + cls(c.floatNet);
      floatSub.innerHTML = "毛 " + money(c.floatGross, true) +
        '<span class="dim">' + (sh ? "回买费 " : "卖出费 ") + yuan(c.estFee) + "</span>";
    } else if (c.remainQty > EPS && !c.hasCur) {
      floatEl.textContent = "—"; floatEl.className = "cell-num net flat";
      floatSub.textContent = "待填当前价";
    } else if (qtyEq(c.remainQty, 0) && c.openQty > 0 && c.closeQty > 0) {
      floatEl.textContent = "—"; floatEl.className = "cell-num net flat";
      floatSub.textContent = sh ? "已平完" : "已清仓";
    } else {
      floatEl.textContent = "—"; floatEl.className = "cell-num net flat";
      floatSub.textContent = "";
    }

    /* —— 已实现盈亏 —— */
    if (isFinite(c.realized)) {
      realEl.textContent = money(c.realized, true);
      realEl.className = "cell-num net " + cls(c.realized);
      realSub.innerHTML = (sh ? "释放 " : "结转 ") + yuan(c.carriedCost) +
        '<span class="dim">收益率 ' + pct(c.realizedRate) + "</span>";
    } else {
      realEl.textContent = "—"; realEl.className = "cell-num net flat";
      realSub.textContent = sh ? "尚未平仓" : "尚未卖出";
    }

    /* —— 总盈亏 —— */
    if (c.hasTotal) {
      totalEl.textContent = money(c.total, true);
      totalEl.className = "cell-num net " + cls(c.total);
      totalSub.innerHTML = "收益率 " + pct(c.totalRate) +
        '<span class="dim">按' + (sh ? "开仓 " : "投入 ") + yuan(c.baseAmount) + "</span>";
    } else {
      totalEl.textContent = "—"; totalEl.className = "cell-num net flat";
      totalSub.textContent = "";
    }

    /* —— 交易计划摘要（止损 / 目标 / 当前 R）——
       折叠状态下也能一眼看到这个头寸的边界，R 倍数用红绿标出方向。 */
    var planline = tr.querySelector(".c-cost .planline");
    if (planline) {
      var pm = planMetrics(s);
      var seg = [];
      if (isFinite(pm.stop) && pm.stop > 0) seg.push("止损 " + price3(pm.stop));
      if (isFinite(pm.target) && pm.target > 0) seg.push("目标 " + price3(pm.target));
      if (isFinite(pm.rMul)) seg.push('<span class="' + cls(pm.rMul) + '">' +
        (pm.rMul > 0 ? "+" : "") + pm.rMul.toFixed(1) + "R</span>");
      if (seg.length === 0 && pm.p.tag) seg.push('<span class="ptag">' + escHtml(pm.p.tag) + "</span>");
      else if (pm.p.tag) seg.unshift('<span class="ptag">' + escHtml(pm.p.tag) + "</span>");
      planline.innerHTML = seg.length ? seg.join(" · ") : "";
      planline.title = planline.innerHTML
        ? (pm.p.why ? "计划：" + pm.p.why : "已在展开区填写交易计划")
        : "展开这支股票，在「交易计划」里填止损 / 目标 / 理由";
    }

    /* —— 当前价下方的行情提示 —— */
    var qh = tr.querySelector(".curtd .qh");
    if (qh) {
      var rawCode = String(s.code || "").trim();
      var q = quotes[qKey(qcode)];
      if (q) {
        /* 更新时间移入 title：全表刷新是同一时刻，右上角状态栏已显示「更新于 …」，
           行内不再重复，省下的宽度留给列宽 */
        var tstr = (q.time && q.time.length >= 12)
          ? q.time.slice(8, 12).replace(/(\d\d)(\d\d)/, "$1:$2") : "";
        qh.textContent = priceStr(q.price) + " · " +
          (q.pct > 0 ? "+" : "") + q.pct.toFixed(2) + "%";
        qh.title = "腾讯行情免费接口" + (tstr ? "，更新于 " + tstr : "") + "，仅供参考";
        qh.className = "hint qh " + cls(q.pct);
      } else if (rawCode === "") {
        qh.textContent = "填代码可自动取价";
        qh.title = "";
        qh.className = "hint qh";
      } else if (qcode === "") {
        qh.textContent = "代码无法识别";
        qh.title = "";
        qh.className = "hint qh warnc";
      } else {
        qh.textContent = "待刷新";
        qh.title = "";
        qh.className = "hint qh";
      }
    }

    return c;
  }

  function paintDetailRow(tr) {
    var s = findStock(tr.dataset.for);
    if (!s) return;
    var c = calcStock(s);
    var sh = c.isShort;
    var timelineNote = tr.querySelector(".timeline-note");
    timelineNote.className = "timeline-note" + (c.timeline.mode !== "ordered" ? " warnc" : "");
    timelineNote.textContent = c.timeline.error || (c.timeline.mode === "ordered"
      ? "已按成交时间和同刻顺序，使用移动加权平均法结转成本。清仓后再建仓会重置持仓成本，已实现收益保持不变。"
      : "未补齐全部有效批次的成交时间，暂按原汇总加权平均口径计算。旧记录不会自动编造成交时间；补齐后启用时间顺序结转。");

    /* 计划卡片里的计算行（初始风险 / 建议仓位 / 当前 R）随明细一起刷新 */
    var note = tr.querySelector(".pnote");
    if (note) note.innerHTML = planNoteHtml(s);

    ["buy", "sell"].forEach(function (kind) {
      var col = tr.querySelector('.lot-col[data-kind="' + kind + '"]');
      if (!col) return;
      var lots = kind === "buy" ? s.buys : s.sells;
      var isBuy = kind === "buy";
      var qty = 0, amt = 0, fee = 0, n = 0;

      Array.prototype.forEach.call(col.querySelectorAll("tr.lot-row"), function (lr) {
        var lot = null;
        for (var i = 0; i < lots.length; i++) { if (lots[i].id === lr.dataset.lot) { lot = lots[i]; break; } }
        if (!lot) return;
        var timeButton = lr.querySelector(".edit-lot-time");
        timeButton.textContent = lotTimeLabel(lot);
        timeButton.classList.toggle("missing", !tradeTime(lot.at));
        timeButton.title = (tradeTime(lot.at) || "未填写成交时间").replace("T", " ") + " · 同刻顺序 " + (lot.order || "未填") + "，点击编辑";
        var p = num(lot.price), q = num(lot.qty);
        var ok = isFinite(p) && p > 0 && isFinite(q) && q > 0;
        var a = ok ? p * q : NaN;
        var f = ok ? lotFee(p, isBuy, q) : null;

        lr.querySelector(".lot-amt").textContent = isFinite(a) ? yuan(tradeAmount(p, q)) : "—";
        var fEl = lr.querySelector(".lot-fee");
        fEl.textContent = f ? yuan(f.total) : "—";
        fEl.title = isFinite(a) ? feeTip(f, isBuy) : "填入价格与股数后显示费用明细";

        if (ok) { n++; qty += q; amt += a; fee += (f ? f.total : 0); }
      });

      var foot = col.querySelector("tfoot");
      foot.querySelector("td.lft").textContent = "合计（" + n + " 笔）";
      foot.querySelector(".lt-qty").textContent = fmtQty(qty);
      foot.querySelector(".lt-amt").textContent = yuan(r2(amt));
      var feeCell = foot.querySelector(".lt-fee");
      feeCell.textContent = yuan(r2(fee));
      feeCell.title = n > 1 ? "共 " + n + " 笔成交，费用逐笔计提后相加" : "";

      var tbodyEl = col.querySelector("tbody");
      var noneRow = tbodyEl.querySelector("tr.lot-none");
      if (lots.length === 0 && !noneRow) {
        tbodyEl.innerHTML = '<tr class="lot-none"><td colspan="6"><div class="lot-empty">还没有' +
          (isBuy ? "买入" : "卖出") + "记录</div></td></tr>";
      } else if (lots.length > 0 && noneRow) {
        noneRow.remove();
      }
    });

    /* —— 明细区底部口径说明 —— */
    var note = tr.querySelector(".lot-note");
    var parts = [];
    if (sh) {
      parts.push("<b>加权平均法（空头）</b>：含费开仓均价 <b>" +
        (isFinite(c.avgOpenPrice) ? price3(c.avgOpenPrice) : "—") +
        "</b>（= 卖出净得 " + yuan(c.sellProceeds) + " ÷ 开仓 " + fmtQty(c.sellQty) + " 股）");
      if (isFinite(c.realized)) {
        parts.push("已回买 " + fmtQty(c.buyQty) + " 股释放 " + yuan(c.carriedCost) +
          "，付出 " + yuan(c.buyCost) + "，已实现盈亏 <b class='" + cls(c.realized) + "'>" + money(c.realized, true) + "</b>");
      }
      if (c.remainQty > EPS) {
        parts.push("剩余空头 " + fmtQty(c.remainQty) + " 股，开仓基准 " + yuan(c.holdBase) +
          (isFinite(c.floatNet)
            ? "，当前现值 " + yuan(c.marketValue) + "，浮动盈亏 <b class='" + cls(c.floatNet) + "'>" + money(c.floatNet, true) + "</b>（股价跌则赚）"
            : "（待填当前价）"));
      } else if (qtyEq(c.remainQty, 0) && c.openQty > 0 && c.closeQty > 0) {
        parts.push("<b>已全部买回平仓</b>，可点行尾「✓」存档");
      }
      if (c.over) {
        parts.push("<b class='warnc'>⚠ 平仓（买入 " + fmtQty(c.buyQty) + " 股）多于开仓（卖出 " + fmtQty(c.sellQty) + " 股），请检查明细</b>");
      }
    } else {
      parts.push("<b>加权平均法（多头）</b>：含费成本价 <b>" +
        (isFinite(c.avgCostPrice) ? price3(c.avgCostPrice) : "—") +
        "</b>（= 买入总额 " + yuan(c.buyCost) + " ÷ 买入 " + fmtQty(c.buyQty) + " 股）");
      if (isFinite(c.realized)) {
        parts.push("已卖出 " + fmtQty(c.sellQty) + " 股结转成本 " + yuan(c.carriedCost) +
          "，已实现盈亏 <b class='" + cls(c.realized) + "'>" + money(c.realized, true) + "</b>");
      }
      if (c.remainQty > EPS) {
        parts.push("剩余 " + fmtQty(c.remainQty) + " 股，持仓成本 " + yuan(c.holdBase) +
          (isFinite(c.floatNet) ? "，浮动盈亏 <b class='" + cls(c.floatNet) + "'>" + money(c.floatNet, true) + "</b>" : "（待填当前价）"));
      } else if (qtyEq(c.remainQty, 0) && c.openQty > 0 && c.closeQty > 0) {
        parts.push("<b>已全部卖出</b>，可点行尾「✓」存档");
      }
      if (c.over) {
        parts.push("<b class='warnc'>⚠ 卖出股数超过买入股数 " + fmtQty(-c.remainQty) + " 股，请检查明细</b>");
      }
    }
    if (c.timeline.mode === "ordered") {
      parts = ["<b>移动加权平均法</b>：按每次平仓当时的成本逐笔结转。", "累计结转 / 释放成本 " + yuan(c.carriedCost),
        "已实现盈亏 " + money(c.realized, true), "剩余持仓基准 " + yuan(c.holdBase)];
    } else if (c.timeline.error) parts = ["<b class='warnc'>交易顺序有误，收益暂停计算；请修正成交时间、同刻顺序或股数。</b>"];
    note.innerHTML = parts.join("　·　");
  }

  function refreshAll() {
    Array.prototype.forEach.call(tbody.querySelectorAll("tr.stock-row"), paintStockRow);
    Array.prototype.forEach.call(tbody.querySelectorAll("tr.detail-row"), paintDetailRow);
    updateSummary();
  }

  function updateSummary() {
    var a = aggregate();
    renderProfitBreakdown(a);
    renderLedger();
    var bothFloat = r2(a.lFloat + a.sFloat);

    var tEl = $("#k-total");
    tEl.textContent = money(a.totalAll, true);
    tEl.className = "v " + cls(a.totalAll);
    /* 拆分写进 title，方便对账 */
    tEl.title = "持仓浮动 " + money(bothFloat, true) + " ＋ 持仓内已实现 " + money(a.realized, true) +
      (a.archN ? " ＋ 已存档已实现 " + money(a.archNet, true) + "（" + a.archN + " 笔）" : "");
    $("#k-total-sub").textContent = "浮动 " + money(bothFloat, true) + " ＋ 已实现 " + money(a.realAll, true) +
      (a.archN ? "（含已存档 " + a.archN + " 笔 " + money(a.archNet, true) + "）" : "") +
      " ｜ 建仓基数 " + yuan(a.baseAll);
    if (a.invalid) $("#k-total-sub").textContent += " ｜ 有成交顺序或数量错误，总收益暂不完整";

    var fEl = $("#k-float");
    fEl.textContent = money(bothFloat, true);
    fEl.className = "v " + cls(bothFloat);
    $("#k-float-sub").textContent = "多头 " + money(a.lFloat, true) + " · 空头 " + money(a.sFloat, true) +
      (a.archN ? "（已存档的持仓浮动已了结，不在此列）" : "");

    var rEl = $("#k-real");
    rEl.textContent = money(a.realAll, true);
    rEl.className = "v " + cls(a.realAll);
    rEl.title = "持仓内结转/释放成本 " + yuan(a.carried) + " · 已平仓 " + fmtQty(a.closeQty) + " 股";
    $("#k-real-sub").textContent = "持仓内 " + money(a.realized, true) + "（已平仓 " + fmtQty(a.closeQty) + " 股）" +
      (a.archN ? " ＋ 已存档 " + money(a.archNet, true) + "（" + a.archN + " 笔）" : "");

    $("#k-fee").textContent = yuan(a.feeAll);
    $("#k-fee-sub").textContent = "持仓 买入 " + yuan(a.buyFee) + " · 卖出 " + yuan(a.sellFee) +
      (a.archN ? " ＋ 已存档 " + yuan(a.archFees) : "") +
      (a.estFee > 0 ? "（另有预估平仓费 " + yuan(a.estFee) + "）" : "");

    var lc = $("#k-lcost"), lcs = $("#k-lcost-sub");
    if (a.lQty > 0) {
      lc.textContent = yuan(a.lCost); lc.className = "v";
      lcs.textContent = "共 " + fmtQty(a.lQty) + " 股 · 含费均价 " + price3(a.lQty > 0 ? a.lCostExact / a.lQty : NaN);
    } else { lc.textContent = "—"; lc.className = "v flat"; lcs.textContent = "暂无多头持仓"; }

    var lv = $("#k-lvalue"), lvs = $("#k-lvalue-sub");
    if (a.lQty > 0 && a.lValue > 0) {
      lv.textContent = yuan(a.lValue); lv.className = "v";
      lvs.textContent = "浮动 " + money(a.lFloat, true) + (a.lHasFloat ? "" : "（待填当前价）");
    } else { lv.textContent = "—"; lv.className = "v flat"; lvs.textContent = "暂无多头持仓"; }

    var so = $("#k-sopen"), sos = $("#k-sopen-sub");
    if (a.sRemain > 0) {
      so.textContent = yuan(a.sOpenAmount); so.className = "v";
      sos.textContent = "开仓卖出 " + fmtQty(a.sOpenQty) + " 股 · 均价 " +
        price3(a.sOpenQty > 0 ? a.sOpenAmount / a.sOpenQty : NaN) + " · 尚余 " + fmtQty(a.sRemain) + " 股";
    } else { so.textContent = "—"; so.className = "v flat"; sos.textContent = "暂无空头持仓"; }

    var sv = $("#k-svalue"), svs = $("#k-svalue-sub");
    if (a.sRemain > 0 && a.sValue > 0) {
      sv.textContent = yuan(a.sValue); sv.className = "v";
      svs.textContent = "浮动 " + money(a.sFloat, true) + (a.sHasFloat ? "" : "（待填当前价）");
    } else { sv.textContent = "—"; sv.className = "v flat"; svs.textContent = "暂无空头持仓"; }

    /* 不断行空格让「空 2,000」折行时整体移动，不会出现「空」孤零零留在上一行末尾 */
    $("#t-hold").innerHTML = fmtQty(a.lQty) +
      (a.sRemain > 0 ? ' / 空\u00a0' + fmtQty(a.sRemain) : "");
    var tc = $("#t-costval");
    tc.textContent = a.lCost > 0 ? yuan(a.lCost) : "—";
    tc.className = a.lCost > 0 ? "" : "mutedc";
    var tf = $("#t-float");
    tf.textContent = money(bothFloat, true); tf.className = cls(bothFloat);
    var tr2 = $("#t-real");
    tr2.textContent = money(a.realized, true); tr2.className = cls(a.realized);
    var tt = $("#t-total");
    tt.textContent = money(a.total, true); tt.className = cls(a.total);

    renderHistSum(a);
  }

  function histProfit(h) {
    var fee = num(h.fees) || 0, book = num(h.net) || 0;
    return { gross: r2(book + (h.forced ? 0 : fee)), net: r2(book - (h.forced ? fee : 0)) };
  }
  function renderProfitBreakdown(a) {
    /* 普通记账已扣费，强平记账未扣费：只补扣强平费用，不能重复扣普通费用。 */
    var net = r2(a.totalAll - a.forcedFees);
    var complete = !a.noCur && !a.invalid;
    var gross = complete ? r2(net + a.feeAll + a.estFee) : NaN;
    [["gross", gross], ["net", complete ? net : NaN]].forEach(function (pair) {
      var el = $("#profit-" + pair[0]);
      el.textContent = money(pair[1], true); el.className = cls(pair[1]);
    });
    $("#profit-fees").textContent = yuan(a.feeAll);
    $("#profit-est-fees").textContent = yuan(a.estFee);
    $("#profit-note").textContent = complete
      ? "毛收益 − 已发生交易费用 − 预估剩余平仓费 = 扣费净收益。" +
        (a.forcedFees ? "强制清盘已补扣费用 " + yuan(a.forcedFees) + "，普通交易不会重复扣费。" : "预估费用按各支剩余持仓一次性平仓计算。") +
        (a.pendingTime ? "有 " + a.pendingTime + " 支持仓未补齐成交时间，已实现与浮动收益仍按原汇总口径分配。" : "")
      : "收益暂不完整：" + (a.noCur ? a.noCur + " 支持仓缺少当前价；" : "") +
        (a.invalid ? a.invalid + " 支持仓数量或成交顺序有误；" : "") + "补齐后显示毛收益与净收益。费用仍显示已知金额。";
  }

  function ledgerEntries() {
    var rows = [];
    function add(log, name, code, scope, dir, mode) {
      log.forEach(function (r) { rows.push(Object.assign({}, r, { name: name, code: code || "", scope: scope, dir: dir, mode: mode })); });
    }
    state.stocks.forEach(function (s) { var t = tradeTimeline(s); add(t.rows, s.name, s.code, "持仓", s.dir, t.mode); });
    state.hist.forEach(function (h) { add(h.tradeLog || [], h.name, h.code, "已存档", h.dir, h.accounting || "legacy"); });
    return rows.sort(function (a, b) { return (a.at || "9999").localeCompare(b.at || "9999") || a.order - b.order; });
  }
  function renderLedger() {
    if (!$("#ledger-panel").open) return;
    var rows = ledgerEntries();
    $("#ledger-note").textContent = "共 " + rows.length + " 笔。只有时间完整且顺序有效的交易显示逐笔结转结果。旧存档没有逐笔明细时，仅保留原汇总记录；强制清盘流水仅作成交记录，收益以其存档结算为准。";
    $("#ledger-body").innerHTML = rows.length ? rows.map(function (r) {
      var known = r.mode === "ordered";
      return '<tr><td>' + (r.at ? escHtml(r.at.replace("T", " ")) : "未填写") + " / " + r.order + '</td>' +
        '<td class="lft">' + nameHtml(r.name) + '<span class="hint">' + escHtml(r.code) + " · " + r.scope + " · " + (r.dir === "short" ? "空头" : "多头") + '</span></td>' +
        '<td>' + (r.kind === "buy" ? "买入" : "卖出") + '</td><td>' + price3(r.price) + '</td><td>' + fmtQty(r.qty) + '</td>' +
        '<td>' + yuan(r.amount) + '</td><td>' + yuan(r.fee) + '</td><td>' + (known ? fmtQty(num(r.balance)) : "—") + '</td>' +
        '<td>' + (known ? price3(num(r.unitCost)) : "—") + '</td><td class="' + cls(num(r.net)) + '">' + (known ? money(num(r.net), true) : "—") + '</td></tr>';
    }).join("") : '<tr class="empty-row"><td colspan="10">暂无逐笔流水。添加持仓批次后即可查看，旧存档汇总保持不变。</td></tr>';
  }
  $("#ledger-panel").addEventListener("toggle", renderLedger);
  $("#export-trades").addEventListener("click", function () {
    var lines = [["成交时间(交易当地时间)", "同刻顺序", "股票名称", "代码", "状态", "方向", "买卖", "价格", "股数", "成交金额", "费用", "成交后剩余", "成交后含费基准价", "本笔已实现净收益", "计算口径"].join(",")];
    ledgerEntries().forEach(function (r) {
      var known = r.mode === "ordered";
      lines.push([esc(r.at.replace("T", " ")), r.order, esc(r.name), esc(r.code), esc(r.scope), esc(r.dir === "short" ? "空头" : "多头"), esc(r.kind === "buy" ? "买入" : "卖出"),
        r.price, r.qty, r.amount.toFixed(2), r.fee.toFixed(2), known ? r.balance : "", known && isFinite(num(r.unitCost)) ? num(r.unitCost).toFixed(4) : "",
        known && isFinite(num(r.net)) ? num(r.net).toFixed(2) : "", esc(known ? "移动加权平均" : "未按时间结转/强制清盘")].join(","));
    });
    download("股票交易流水_" + todayStr() + ".csv", lines.join("\r\n"));
  });
