  /* ================= 费用：每一「笔」成交单独计提（最低佣金逐笔生效） ================= */

  // 十进制乘积只在最后舍入。费率单位为 %，金额 × 费率恰好是以分计的费用。
  function roundedProduct(...values) {
    let product = 1n, scale = 0;
    for (const value of values) {
      if (!Number.isFinite(value)) return NaN;
      const [digits, exponent = 0] = String(value).split("e");
      const [integer, fraction = ""] = digits.split(".");
      product *= BigInt(integer + fraction);
      scale += fraction.length - Number(exponent);
    }
    if (scale <= 0) return Number(product * 10n ** BigInt(-scale));
    const unit = 10n ** BigInt(scale);
    const magnitude = product < 0n ? -product : product;
    return Number((magnitude + unit / 2n) / unit) * (product < 0n ? -1 : 1);
  }
  function tradeAmount(price, qty) {
    return roundedProduct(price, qty, 100) / 100;
  }
  function lotFee(price, isBuy, qty = 1) {
    var f = state.fees;
    if (!(price > 0 && qty > 0)) return { comm: 0, stamp: 0, transfer: 0, total: 0 };
    var commission = roundedProduct(price, qty, isBuy ? f.commBuy : f.commSell);
    var comm = Math.max(commission, roundedProduct(f.minComm, 100));
    var stamp = isBuy ? 0 : roundedProduct(price, qty, f.stamp);
    var transfer = roundedProduct(price, qty, f.transfer);
    return { comm: comm / 100, stamp: stamp / 100, transfer: transfer / 100,
             total: (comm + stamp + transfer) / 100 };
  }
  function feeTip(z, isBuy) {
    var f = state.fees;
    var lines = [];
    lines.push("佣金 " + yuan(z.comm) + "（" + (isBuy ? f.commBuy : f.commSell) + "%" +
      ((isFinite(f.minComm) && f.minComm > 0) ? "，最低 " + f.minComm + " 元" : "") + "）");
    if (!isBuy) lines.push("印花税 " + yuan(z.stamp) + "（" + f.stamp + "%）");
    lines.push("过户费 " + yuan(z.transfer) + "（" + f.transfer + "%）");
    lines.push("合计 " + yuan(z.total));
    return lines.join("\n");
  }

  /* ============================================================
     核心计算：一支股票（多笔买 + 多笔卖）
     多头：先买后卖 —— 买入 = 建仓，卖出 = 平仓
     空头：先卖后买 —— 卖出 = 开仓，买入 = 平仓（与多头互为镜像）
     ============================================================ */
  function tradeTime(v) {
    var s = String(v || "");
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return "";
    if (s.length === 16) s += ":00";
    var d = new Date(s + "Z");
    return isFinite(d.getTime()) && d.toISOString().slice(0, 19) === s ? s : "";
  }
  function nowTradeTime() {
    var d = new Date();
    return todayStr() + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds());
  }
  function nextTradeOrder(s) {
    return s.buys.concat(s.sells).reduce(function (n, l) { return Math.max(n, num(l.order) || 0); }, s.buys.length + s.sells.length) + 1;
  }
  function tradeTimeline(s) {
    var rows = [], sh = isShort(s), missing = 0, error = "";
    (sh ? ["sell", "buy"] : ["buy", "sell"]).forEach(function (kind) {
      (kind === "buy" ? s.buys : s.sells).forEach(function (l) {
        var p = num(l.price), q = num(l.qty);
        if (!(p > 0 && q > 0)) return;
        var at = tradeTime(l.at), order = l.order === undefined ? rows.length + 1 : num(l.order);
        if (!at) { missing++; if (l.at) error = "成交时间无效，请检查日期和时分秒。"; }
        if (!(order > 0 && Number.isInteger(order))) error = "同刻顺序必须是正整数。";
        rows.push({ at: at, order: order, kind: kind, price: p, qty: q, amount: tradeAmount(p, q), fee: lotFee(p, kind === "buy", q).total });
      });
    });
    var mode = error ? "error" : (!rows.length || missing === rows.length ? "legacy" : missing ? "partial" : "ordered");
    var out = { mode: mode, error: error, rows: rows, balance: 0, basis: 0, grossBasis: 0, carried: 0, realized: 0, grossRealized: 0 };
    if (mode !== "ordered") return out;
    rows.sort(function (a, b) { return a.at.localeCompare(b.at) || a.order - b.order; });
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i], opening = sh ? row.kind === "sell" : row.kind === "buy";
      if (i && row.at === rows[i - 1].at && row.order === rows[i - 1].order) {
        out.error = "同一成交时间的顺序重复，请修改「同刻顺序」。"; break;
      }
      if (opening) {
        out.balance += row.qty;
        out.basis = r2(out.basis + row.amount + (sh ? -row.fee : row.fee));
        out.grossBasis = r2(out.grossBasis + row.amount);
      } else {
        if (row.qty > out.balance + EPS) {
          out.error = row.at.replace("T", " ") + " 的平仓数量超过当时持仓，后续建仓不能补平更早的卖出 / 买回。"; break;
        }
        var cost = qtyEq(row.qty, out.balance) ? out.basis : r2(out.basis * row.qty / out.balance);
        var grossCost = qtyEq(row.qty, out.balance) ? out.grossBasis : r2(out.grossBasis * row.qty / out.balance);
        row.cost = cost;
        row.net = r2(sh ? cost - row.amount - row.fee : row.amount - row.fee - cost);
        row.gross = r2(sh ? grossCost - row.amount : row.amount - grossCost);
        out.carried = r2(out.carried + cost);
        out.realized = r2(out.realized + row.net);
        out.grossRealized = r2(out.grossRealized + row.gross);
        out.balance -= row.qty;
        out.basis = r2(out.basis - cost); out.grossBasis = r2(out.grossBasis - grossCost);
        if (Math.abs(out.balance) < EPS) { out.balance = 0; out.basis = 0; out.grossBasis = 0; }
      }
      row.balance = out.balance; row.basis = out.basis;
      row.unitCost = out.balance > EPS ? out.basis / out.balance : NaN;
    }
    if (out.error) {
      out.mode = "error";
      rows.forEach(function (r) { delete r.net; delete r.gross; delete r.cost; delete r.balance; delete r.basis; delete r.unitCost; });
    }
    return out;
  }
  function calcStock(s) {
    var sh = isShort(s);
    var timeline = tradeTimeline(s);
    var o = { isShort: sh, buyQty: 0, buyAmount: 0, buyFee: 0, buyLots: 0,
                         sellQty: 0, sellAmount: 0, sellFee: 0, sellLots: 0 };

    s.buys.forEach(function (l) {
      var p = num(l.price), q = num(l.qty);
      if (!(isFinite(p) && p > 0 && isFinite(q) && q > 0)) return;
      var amt = timeline.mode === "ordered" ? tradeAmount(p, q) : p * q;
      o.buyLots++; o.buyQty += q; o.buyAmount += amt; o.buyFee += lotFee(p, true, q).total;
    });
    s.sells.forEach(function (l) {
      var p = num(l.price), q = num(l.qty);
      if (!(isFinite(p) && p > 0 && isFinite(q) && q > 0)) return;
      var amt = timeline.mode === "ordered" ? tradeAmount(p, q) : p * q;
      o.sellLots++; o.sellQty += q; o.sellAmount += amt; o.sellFee += lotFee(p, false, q).total;
    });

    o.buyAmount = r2(o.buyAmount); o.buyFee = r2(o.buyFee);
    o.buyCost = r2(o.buyAmount + o.buyFee);            // 买入端一共付出多少（含费）
    o.sellAmount = r2(o.sellAmount); o.sellFee = r2(o.sellFee);
    o.sellProceeds = r2(o.sellAmount - o.sellFee);     // 卖出端一共净收多少

    o.avgBuyPrice = o.buyQty > 0 ? o.buyAmount / o.buyQty : NaN;         // 买入均价（不含费）
    o.avgSellPrice = o.sellQty > 0 ? o.sellAmount / o.sellQty : NaN;     // 卖出均价（不含费）
    o.avgCostPrice = o.buyQty > 0 ? o.buyCost / o.buyQty : NaN;          // 多头：含费成本价
    o.avgOpenPrice = o.sellQty > 0 ? o.sellProceeds / o.sellQty : NaN;   // 空头：含费开仓均价（每股净得）

    o.openQty = sh ? o.sellQty : o.buyQty;               // 开仓（建仓）股数
    o.closeQty = sh ? o.buyQty : o.sellQty;              // 平仓股数
    o.unitCost = sh ? o.avgOpenPrice : o.avgCostPrice;   // 每单位基准价（含费）
    o.baseAmount = sh ? o.sellAmount : o.buyCost;        // 收益率分母

    o.remainQty = o.openQty - o.closeQty;                // 剩余：多头持仓 / 空头头寸
    o.over = o.remainQty < -EPS;                         // 超卖（多头）/ 超平（空头）

    // 已平仓部分：结转（多头）/ 释放（空头）的基准金额
    o.carriedCost = (o.closeQty > 0 && isFinite(o.unitCost)) ? r2(o.closeQty * o.unitCost) : NaN;
    if (sh) {
      o.realized = isFinite(o.carriedCost) ? r2(o.carriedCost - o.buyCost) : NaN;
    } else {
      o.realized = isFinite(o.carriedCost) ? r2(o.sellProceeds - o.carriedCost) : NaN;
    }
    o.timeline = timeline;
    if (timeline.mode === "ordered") {
      o.carriedCost = o.closeQty > 0 ? timeline.carried : NaN;
      o.realized = o.closeQty > 0 ? timeline.realized : NaN;
      o.unitCost = timeline.balance > EPS ? timeline.basis / timeline.balance : (sh ? o.avgOpenPrice : o.avgCostPrice);
    } else if (timeline.error) {
      o.carriedCost = NaN; o.realized = NaN; o.unitCost = NaN;
    }
    o.realizedRate = (isFinite(o.carriedCost) && o.carriedCost > 0) ? o.realized / o.carriedCost : NaN;

    // 剩余部分：浮动盈亏
    var cur = num(s.cur);
    o.hasCur = isFinite(cur) && cur > 0;
    o.cur = o.hasCur ? cur : NaN;

    if (o.remainQty > EPS) {
      o.holdBase = isFinite(o.unitCost) ? r2(o.remainQty * o.unitCost) : NaN;
      if (o.hasCur) {
        o.marketValue = tradeAmount(cur, o.remainQty);
        if (sh) {
          // 空头平仓 = 买回 → 买入费用；当前价越低越赚
          o.estFee = lotFee(o.marketValue, true).total;
          o.floatGross = r2(o.holdBase - o.marketValue);
          o.floatNet = r2(o.holdBase - o.marketValue - o.estFee);
        } else {
          // 多头平仓 = 卖出 → 卖出费用（含印花税）
          o.estFee = lotFee(o.marketValue, false).total;
          o.floatGross = r2(o.marketValue - o.holdBase);
          o.floatNet = r2(o.marketValue - o.estFee - o.holdBase);
        }
        o.floatRate = o.holdBase > 0 ? o.floatNet / o.holdBase : NaN;
        if (timeline.mode === "ordered") o.floatGross = r2(sh ? timeline.grossBasis - o.marketValue : o.marketValue - timeline.grossBasis);
      }
    } else {
      o.holdBase = 0;
    }

    var hasR = isFinite(o.realized), hasF = isFinite(o.floatNet);
    o.total = (hasR ? o.realized : 0) + (hasF ? o.floatNet : 0);
    o.hasTotal = hasR || hasF;
    o.totalRate = o.baseAmount > 0 && o.hasTotal ? o.total / o.baseAmount : NaN;

    o.canArchive = !timeline.error && o.buyLots > 0 && o.sellLots > 0 && o.openQty > 0 && qtyEq(o.openQty, o.closeQty);
    return o;
  }

  /* ================= 汇总 ================= */
  function aggregate() {
    var a = {
      lQty: 0, lCost: 0, lCostExact: 0, lValue: 0, lFloat: 0, lHasFloat: false,
      sOpenQty: 0, sOpenAmount: 0, sValue: 0, sRemain: 0, sFloat: 0, sHasFloat: false,
      realized: 0, closeQty: 0, carried: 0, baseAmount: 0,
      buyFee: 0, sellFee: 0, estFee: 0, total: 0, noCur: 0,
      /* 已存档（已完成交易）部分 */
      archNet: 0, archCost: 0, archFees: 0, archN: 0, forcedFees: 0, invalid: 0, pendingTime: 0
    };
    state.stocks.forEach(function (s) {
      var c = calcStock(s);
      if (c.over || c.timeline.error) a.invalid++;
      if (c.timeline.rows.length && (c.timeline.mode === "legacy" || c.timeline.mode === "partial")) a.pendingTime++;
      a.buyFee += c.buyFee; a.sellFee += c.sellFee; a.baseAmount += c.baseAmount;
      if (isFinite(c.realized)) { a.realized += c.realized; a.closeQty += c.closeQty; a.carried += c.carriedCost; }
      if (c.hasTotal) a.total += c.total;
      /* 还有持仓但算不出浮动盈亏（没填当前价）→ 浮动盈亏是不完整的，
         提醒弹窗里要如实说明，避免用户以为数字就是全部 */
      if (c.remainQty > EPS && !c.hasCur) a.noCur++;

      if (c.isShort) {
        a.sOpenAmount += c.sellAmount;
        a.sOpenQty += c.sellQty;
        if (c.remainQty > EPS) {
          a.sRemain += c.remainQty;
          if (isFinite(c.marketValue)) { a.sValue += c.marketValue; a.estFee += c.estFee; }
        }
        if (isFinite(c.floatNet)) { a.sFloat += c.floatNet; a.sHasFloat = true; }
      } else {
        if (c.remainQty > EPS && c.holdBase > 0) {
          a.lQty += c.remainQty; a.lCost += c.holdBase;
          /* 用未四舍五入的持仓基准累加，避免卡片均价与本行显示的含费成本价产生 1 分位偏差 */
          if (isFinite(c.unitCost)) a.lCostExact += c.remainQty * c.unitCost;
          if (isFinite(c.marketValue)) { a.lValue += c.marketValue; a.estFee += c.estFee; }
        }
        if (isFinite(c.floatNet)) { a.lFloat += c.floatNet; a.lHasFloat = true; }
      }
    });

    /* 已存档的交易必须并入总账，否则一笔交易存档之后，
       它的已实现盈亏会从「总收益」里凭空消失（卡片上只剩浮动，看起来像"没算已实现"）。
       已存档的记录已经从 state.stocks 移除，所以不会重复计算。 */
    state.hist.forEach(function (h) {
      var net = num(h.net), cost = num(h.cost), fee = num(h.fees);
      if (isFinite(net)) { a.archNet += net; a.archN++; }
      if (isFinite(cost)) a.archCost += cost;
      if (isFinite(fee)) a.archFees += fee;
      if (h.forced && isFinite(fee)) a.forcedFees += fee;
    });

    ["lCost", "lValue", "lFloat", "sOpenAmount", "sValue", "sFloat", "realized", "carried",
     "buyFee", "sellFee", "estFee", "total", "baseAmount",
     "archNet", "archCost", "archFees"].forEach(function (k) { a[k] = r2(a[k]); });

    /* 全账户口径（持仓表 + 已存档）：顶部汇总卡用这三个 */
    a.realAll = r2(a.realized + a.archNet);
    a.feeAll = r2(a.buyFee + a.sellFee + a.archFees);
    a.baseAll = r2(a.baseAmount + a.archCost);
    a.totalAll = r2(a.total + a.archNet);
    return a;
  }
