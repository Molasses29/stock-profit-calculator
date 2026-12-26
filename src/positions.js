  /* ================= 交互：展开 / 切方向 / 增删 ================= */
  function toggleExpand(id) {
    var s = findStock(id);
    if (!s) return;
    s.expanded = !s.expanded;
    save();
    rerenderDetail(id);
  }

  function rerenderDetail(stockId) {
    var old = tbody.querySelector('tr.detail-row[data-for="' + stockId + '"]');
    if (old) old.remove();
    var s = findStock(stockId);
    var tr = tbody.querySelector('tr.stock-row[data-id="' + stockId + '"]');
    if (s && s.expanded && tr) {
      tr.insertAdjacentHTML("afterend", detailHtml(s));
      var d = tbody.querySelector('tr.detail-row[data-for="' + stockId + '"]');
      if (d) paintDetailRow(d);
    }
    if (tr && s) {
      tr.classList.toggle("open", !!s.expanded);
      var caret = tr.querySelector(".caret");
      if (caret) caret.textContent = s.expanded ? "▾" : "▸";
      paintStockRow(tr);
    }
    updateSummary();
  }

  /* 切换多空方向 */
  function toggleDir(id) {
    var s = findStock(id);
    if (!s) return;
    var c = calcStock(s);
    var next = isShort(s) ? "long" : "short";
    var nextName = next === "short" ? "空头（做空）" : "多头（做多）";
    if (c.buyQty > 0 || c.sellQty > 0) {
      var msg = "把「" + (s.name || "未命名股票") + "」从" + dirName(s) + "切换为" + nextName + "？\n\n";
      msg += (next === "short")
        ? "切换后角色对调：\n· 卖出明细 → 开仓（先融券卖出）\n· 买入明细 → 平仓（后买回还券）\n\n"
        : "切换后角色对调：\n· 买入明细 → 建仓（先买入）\n· 卖出明细 → 平仓（后卖出）\n\n";
      msg += "已有的价格与股数不会改动，只是盈亏方向反过来算。";
      if (!confirm(msg)) return;
    }
    s.dir = next;
    save();
    // 明细顺序会变（开仓腿排前面），整行重建
    var tr = tbody.querySelector('tr.stock-row[data-id="' + id + '"]');
    var old = tbody.querySelector('tr.detail-row[data-for="' + id + '"]');
    if (old) old.remove();
    if (tr) {
      tr.outerHTML = stockRowHtml(s);
      var ntr = tbody.querySelector('tr.stock-row[data-id="' + id + '"]');
      if (s.expanded && ntr) {
        ntr.insertAdjacentHTML("afterend", detailHtml(s));
        var d = tbody.querySelector('tr.detail-row[data-for="' + id + '"]');
        if (d) paintDetailRow(d);
      }
      if (ntr) paintStockRow(ntr);
    }
    updateSummary();
  }

  function addLot(stockId, kind, focus) {
    var s = findStock(stockId);
    if (!s) return;
    var lot = { id: uid("l"), price: "", qty: "", at: nowTradeTime(), order: nextTradeOrder(s) };
    if (kind === "buy") s.buys.push(lot);
    else s.sells.push(lot);
    if (!s.expanded) s.expanded = true;
    save();
    rerenderDetail(stockId);
    if (focus) {
      var d = tbody.querySelector('tr.detail-row[data-for="' + stockId + '"]');
      if (d) {
        var col = d.querySelector('.lot-col[data-kind="' + kind + '"]');
        if (col) {
          var rows = col.querySelectorAll("tr.lot-row");
          var last = rows[rows.length - 1];
          if (last) last.querySelector('[data-k="price"]').focus();
        }
      }
    }
  }

  function addStock(opt) {
    opt = opt || {};
    var short = opt.dir === "short";
    var at = nowTradeTime();
    /* 建仓侧自动给一行空白记录（你点「添加多头」就是已经买进了，直接填价格与股数）；
       平仓侧留空 —— 这时候还没平仓，那张空表只是噪音，界面上显示成「录入…明细」的入口。 */
    var firstLot = [{ id: uid("l"), price: "", qty: "", at: at, order: 1 }];
    var s = {
      id: uid("s"), name: opt.name || "", code: opt.code || "", cur: opt.cur || "",
      dir: short ? "short" : "long",
      expanded: opt.expanded !== false,
      buys: short ? [] : firstLot.slice(),
      sells: short ? firstLot.slice() : [],
      plan: Object.assign({}, DEF_PLAN)
    };
    state.stocks.push(s);
    save();
    renderTable();
    if (opt.focus) {
      var tr = tbody.querySelector('tr.stock-row[data-id="' + s.id + '"]');
      if (tr) tr.querySelector('[data-k="name"]').focus();
    }
    return s;
  }

  /* 行点击展开（点在输入框 / 按钮 / 明细表上时不触发） */
  tbody.addEventListener("click", function (e) {
    var t = e.target;
    if (t.closest("input") || t.closest("button") || t.closest(".lot-table")) return;
    var tr = t.closest("tr.stock-row");
    if (tr) toggleExpand(tr.dataset.id);
  });

  tbody.addEventListener("click", function (e) {
    var timeButton = e.target.closest(".edit-lot-time");
    if (timeButton) {
      var timeDialog = timeButton.closest("td").querySelector("dialog");
      timeDialog.showModal(); timeDialog.querySelector(".trade-at").focus(); return;
    }
    var timeClose = e.target.closest(".close-lot-time");
    if (timeClose) { timeClose.closest("dialog").close(); return; }
    var dbtn = e.target.closest("button.dir");
    if (dbtn) { e.stopPropagation(); toggleDir(dbtn.closest("tr.stock-row").dataset.id); return; }

    var add = e.target.closest(".add-lot");
    if (add) {
      e.stopPropagation();
      addLot(add.closest("tr.detail-row").dataset.for, add.dataset.kind, true);
      return;
    }
    var dl = e.target.closest(".del-lot");
    if (dl) {
      e.stopPropagation();
      var ltr = dl.closest("tr.lot-row");
      var st = findStock(dl.closest("tr.detail-row").dataset.for);
      if (!st) return;
      var kind = ltr.dataset.kind;
      var lots = kind === "buy" ? st.buys : st.sells;
      var target = null;
      for (var i = 0; i < lots.length; i++) { if (lots[i].id === ltr.dataset.lot) { target = lots[i]; break; } }
      var p = target ? num(target.price) : NaN, q = target ? num(target.qty) : NaN;
      if ((isFinite(p) && p > 0) || (isFinite(q) && q > 0)) {
        if (!confirm("删除这笔" + (kind === "buy" ? "买入" : "卖出") + "记录？\n\n" +
          (isFinite(p) ? "价格 ¥" + nf.format(p) + "　" : "") + (isFinite(q) ? "股数 " + fmtQty(q) : ""))) return;
      }
      if (target && !rememberRemoval("lot", [target], "删除" + (kind === "buy" ? "买入" : "卖出") + "批次", { stockId: st.id, kind: kind })) return;
      st[kind === "buy" ? "buys" : "sells"] = lots.filter(function (x) { return x.id !== ltr.dataset.lot; });
      save();
      rerenderDetail(st.id);
      return;
    }
    var dn = e.target.closest(".ico.done");
    if (dn) { e.stopPropagation(); archiveStock(dn.closest("tr.stock-row").dataset.id); return; }
    var del = e.target.closest(".ico.del");
    if (del) {
      e.stopPropagation();
      var row = del.closest("tr.stock-row");
      var s2 = findStock(row.dataset.id);
      if (!s2) return;
      var c2 = calcStock(s2);
      if (!confirm("删除「" + (s2.name || "未命名股票") + "」（" + dirName(s2) + "）及其全部批次明细？\n\n" +
        "买入 " + c2.buyLots + " 笔 / 卖出 " + c2.sellLots + " 笔\n删除后可在「误删恢复」中找回。")) return;
      if (!rememberRemoval("stocks", [s2], "删除持仓「" + (s2.name || "未命名") + "」")) return;
      state.stocks = state.stocks.filter(function (x) { return x.id !== row.dataset.id; });
      save();
      renderTable();
      return;
    }
  });

  tbody.addEventListener("input", function (e) {
    var el = e.target;
    if (!el.classList || !el.classList.contains("f")) return;

    if (el.classList.contains("lot")) {
      var ltr = el.closest("tr.lot-row");
      var detail = el.closest("tr.detail-row");
      var s = findStock(detail.dataset.for);
      if (!s) return;
      var lots = ltr.dataset.kind === "buy" ? s.buys : s.sells;
      for (var i = 0; i < lots.length; i++) {
        if (lots[i].id === ltr.dataset.lot) { lots[i][el.dataset.k] = el.value; break; }
      }
      save();
      paintDetailRow(detail);
      var srow = tbody.querySelector('tr.stock-row[data-id="' + s.id + '"]');
      if (srow) paintStockRow(srow);
      updateSummary();
      return;
    }

    /* 交易计划字段：直接落在 s.plan 上。
       注意不要重绘整个展开区（会把输入框本身也重建、丢焦点），只刷新计算结果那一行。 */
    if (el.classList.contains("pin")) {
      var d2 = el.closest("tr.detail-row");
      var ps = findStock(d2.dataset.for);
      if (!ps) return;
      ps.plan = normalizePlan(ps.plan);
      ps.plan[el.dataset.pk] = el.value;
      save();
      var note = d2.querySelector(".pnote");
      if (note) note.innerHTML = planNoteHtml(ps);
      var prow = tbody.querySelector('tr.stock-row[data-id="' + ps.id + '"]');
      if (prow) paintStockRow(prow);
      return;
    }

    var tr = el.closest("tr.stock-row");
    var st = findStock(tr.dataset.id);
    if (!st) return;
    st[el.dataset.k] = el.value;
    save();
    paintStockRow(tr);
    var d = tbody.querySelector('tr.detail-row[data-for="' + st.id + '"]');
    if (d) paintDetailRow(d);
    updateSummary();
  });

  tbody.addEventListener("keydown", function (e) {
    if (e.key !== "Enter") return;
    var el = e.target;
    var timeDialog = el.closest(".lot-time-dialog");
    if (timeDialog) { e.preventDefault(); timeDialog.close(); return; }
    if (!el.classList || !el.classList.contains("f")) return;
    e.preventDefault();
    if (el.classList.contains("lot")) {
      var ltr = el.closest("tr.lot-row");
      addLot(ltr.closest("tr.detail-row").dataset.for, ltr.dataset.kind, true);
      return;
    }
    var tr = el.closest("tr.stock-row");
    var next = tr.nextElementSibling;
    while (next && !next.classList.contains("stock-row")) next = next.nextElementSibling;
    var target = next && next.querySelector('[data-k="' + el.dataset.k + '"]');
    if (target) target.focus();
    else addStock({ focus: true, dir: findStock(tr.dataset.id).dir });
  });
