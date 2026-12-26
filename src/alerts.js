  /* ============================================================
     盈亏提醒
     监视持仓明细表「总盈亏（净）」列的合计（合计行的 #t-total）
       = 持仓浮动 ＋ 持仓内已实现，**不含已存档**（整支存档后即退出提醒范围）。
     为什么用净额而不是只看浮动：分批平仓时浮动下降、已实现上升，净额是连续的；
     只盯浮动会在每次卖出后"跳水"，提醒线跟着失真。
     关键设计：**闩锁 + 回差**，避免每次自动刷新都弹一次
       · 触发过一次就置闩锁，之后即使仍在线上也不再弹
       · 只有回到线内（留 1% 回差，防止在线上抖动反复触发）才重新武装
     ============================================================ */
  function alertCfg() { return state.settings.alert; }

  /* 盈亏提醒盯的数字 = 持仓明细表「总盈亏（净）」列的合计（= 合计行的 #t-total）
     = 持仓浮动 ＋ 持仓内已实现；**不含已存档** —— 整支存档后就退出提醒范围。 */
  function alertNetNow() {
    var a = aggregate();
    return { net: a.total, float: r2(a.lFloat + a.sFloat), realized: a.realized,
             noCur: a.noCur, cnt: state.stocks.length,
             any: a.lHasFloat || a.sHasFloat || Math.abs(a.realized) > 0.005 };
  }

  function paintAlertSettings() {
    var c = alertCfg();
    $("#al-on").checked = !!c.on;
    $("#al-profit").value = c.profit > 0 ? String(c.profit) : "";
    $("#al-loss").value = c.loss > 0 ? String(c.loss) : "";
    var pe = $("#al-plan");
    if (pe) pe.checked = c.plan !== false;
    paintAlertStatus();
  }

  function paintAlertStatus() {
    var c = alertCfg();
    var el = $("#al-status");
    var n = alertNetNow();
    if (!c.on) { el.textContent = "提醒已关闭"; el.className = "tip"; return; }
    if (!(c.profit > 0) && !(c.loss > 0)) {
      el.textContent = "填一个提醒线即可开启（可只填一边）"; el.className = "tip"; return;
    }
    var parts = [];
    if (c.profit > 0) parts.push("盈利线 " + money(c.profit, true));
    if (c.loss > 0) parts.push("亏损线 " + money(-c.loss, true));
    var tripped = (c.profit > 0 && n.net >= c.profit) || (c.loss > 0 && n.net <= -c.loss);
    el.className = "tip" + (tripped ? " al-tripped" : "");
    el.textContent = "当前总盈亏（净）" + money(n.net, true) + " ｜ " + parts.join(" / ") +
      (tripped ? " ｜ ⚠ 已越过" : " ｜ 未触发") +
      (n.noCur > 0 ? " ｜ " + n.noCur + " 支待填当前价" : "");
  }

  /* 读取输入并保存；返回是否发生了变化 */
  function readAlertSettings() {
    var c = alertCfg();
    var on = $("#al-on").checked;
    var p = Math.max(0, num($("#al-profit").value) || 0);
    var l = Math.max(0, num($("#al-loss").value) || 0);
    var pe = $("#al-plan");
    var plan = pe ? !!pe.checked : true;
    var changed = (on !== c.on) || (p !== c.profit) || (l !== c.loss) || (plan !== (c.plan !== false));
    c.on = on; c.profit = r2(p); c.loss = r2(l); c.plan = plan;
    /* 改动了提醒线就把闩锁松开，让新阈值立刻生效（不然刚改成更宽/更窄的线不会触发）。
       只重置盈亏提醒的两把闩锁 —— 分位和计划提醒的闩锁各自独立，不该被连带清掉。 */
    if (changed) { state.alertState.p = false; state.alertState.l = false; }
    save();
    paintAlertStatus();
    return changed;
  }

  /* 有效当前价：手填价优先，没填就用行情价（提醒要盯真实市价） */
  function effCur(s) {
    var c = calcStock(s);
    if (c.hasCur && isFinite(c.cur) && c.cur > 0) return c.cur;
    var q = quotes[qKey(toQuoteCode(String(s.code || "").trim()))];
    return (q && q.price > 0) ? q.price : NaN;
  }

  /* ================= 交易计划提醒（止损 / 目标到线） =================
     与盈亏提醒同一套思路：闩锁保证只弹一次，回到线内 1% 以上才重新武装。
     只对填了止损价或目标价的头寸生效 —— 没计划的头寸不该有提醒。 */
  function checkPlanAlerts() {
    if (alertCfg().plan === false) return false;
    var lat = state.alertState.pm;
    if (!lat || typeof lat !== "object") { lat = {}; state.alertState.pm = lat; }
    var msgs = [], touched = false;

    state.stocks.forEach(function (s) {
      var p = planOf(s);
      var stop = num(p.stop), target = num(p.target), cur = effCur(s);
      if (!isFinite(cur)) return;
      var sh = isShort(s);
      var nm = (String(s.name || "").trim() || String(s.code || "").trim() || "未命名") +
        (String(s.code || "").trim() ? "（" + String(s.code).trim() + "）" : "");
      [["s", stop, sh ? ">=" : "<=", "止损"], ["t", target, sh ? "<=" : ">=", "目标"]]
        .forEach(function (spec) {
          var key = s.id + ":" + spec[0], line = spec[1], label = spec[3];
          if (!(line > 0)) { if (lat[key]) { lat[key] = false; touched = true; } return; }
          var hit = spec[2] === "<=" ? (cur <= line) : (cur >= line);
          /* 回差：回到线内 1% 之外才解除闩锁 */
          var back = spec[2] === "<=" ? (cur > line * 1.01) : (cur < line * 0.99);
          if (hit) {
            if (!lat[key]) {
              lat[key] = true; touched = true;
              msgs.push(nm + " 现价 " + priceStr(cur) + " 已" +
                (spec[0] === "s" ? "跌破" : "触及") + label + " " + priceStr(line) +
                "（" + (sh ? "空头" : "多头") + "）");
            }
          } else if (back && lat[key]) { lat[key] = false; touched = true; }
        });
    });

    if (touched) save();          // 闩锁（含解除）都要落盘，否则刷新后会重复弹
    if (msgs.length) {
      alert("交易计划提醒\n\n" + msgs.join("\n") +
        "\n\n（每支、每条线只提醒一次；回到线内 1% 以上后才重新提醒）");
    }
    return msgs.length > 0;
  }

  /* 检查是否越线；force=true 时忽略闩锁（用于「测试提醒」） */
  function checkAlerts(force) {
    var c = alertCfg();
    if (!c.on) { paintAlertStatus(); return false; }
    if (!(c.profit > 0) && !(c.loss > 0)) { paintAlertStatus(); return false; }
    var n = alertNetNow();
    if (!n.any) { paintAlertStatus(); return false; }   // 一条持仓/存档都没有，不判断

    var lat = state.alertState;
    var kind = null;
    if (c.profit > 0) {
      if (n.net >= c.profit) {
        if (force || !lat.p) { kind = "p"; lat.p = true; }
      } else if (n.net < c.profit * 0.99) { lat.p = false; }   // 回到线内 1% 以下才重新武装
    } else { lat.p = false; }
    if (!kind && c.loss > 0) {
      if (n.net <= -c.loss) {
        if (force || !lat.l) { kind = "l"; lat.l = true; }
      } else if (n.net > -c.loss * 0.99) { lat.l = false; }
    } else if (c.loss <= 0) { lat.l = false; }

    paintAlertStatus();
    if (!kind) { save(); return false; }
    save();
    showAlert(kind, n, force);
    return true;
  }

  function showAlert(kind, n, isTest) {
    var c = alertCfg();
    var isProfit = kind === "p";
    $("#alertTitle").textContent = isTest ? "⚠ 盈亏提醒（测试）" : "⚠ 盈亏提醒";
    var v = $("#alertValue");
    v.textContent = money(n.net, true);
    v.className = "alertbig " + cls(n.net);
    $("#alertCond").innerHTML = isProfit
      ? "总盈亏（净）已越过盈利线 <b>" + money(c.profit, true) + "</b>"
      : "总盈亏（净）已越过亏损线 <b>" + money(-c.loss, true) + "</b>";

    var rows = [];
    rows.push(kv("浮动盈亏（净）", money(n.float, true)));
    rows.push(kv("已实现（持仓内）", money(n.realized, true)));
    rows.push(kv("持仓支数", n.cnt + " 支"));
    rows.push(kv("提醒线", (c.profit > 0 ? "盈利 " + money(c.profit, true) : "盈利 不限") + " ／ " +
      (c.loss > 0 ? "亏损 " + money(-c.loss, true) : "亏损 不限")));
    if (n.noCur > 0) {
      rows.push('<div class="kv"><span class="warnc">注意</span><span class="warnc">有 ' + n.noCur +
        ' 支未填当前价，持仓浮动不完整</span></div>');
    }
    if (isTest) {
      rows.push('<div class="kv"><span class="muted">说明</span><span class="muted">这是测试弹窗，' +
        '不会改变提醒状态</span></div>');
    } else {
      rows.push('<div class="kv"><span class="muted">再次提醒</span><span class="muted">' +
        '需等总盈亏回到线内（约 1% 回差）后重新越线</span></div>');
    }
    $("#alertDetail").innerHTML = rows.join("");
    $("#alertMask").classList.add("on");
  }

  function closeAlert() { $("#alertMask").classList.remove("on"); }

  $("#alertClose").addEventListener("click", closeAlert);
  $("#alertOk").addEventListener("click", closeAlert);
  $("#alertMask").addEventListener("click", function (e) { if (e.target === this) closeAlert(); });
  $("#alertSettings").addEventListener("click", function () {
    closeAlert();
    var bar = document.querySelector(".alertbar");
    if (bar && bar.scrollIntoView) bar.scrollIntoView({ behavior: "smooth", block: "center" });
    var el = $("#al-profit");
    if (el) { try { el.focus({ preventScroll: true }); } catch (e2) { el.focus(); } }
  });
  $("#al-on").addEventListener("change", function () {
    readAlertSettings();
    if (alertCfg().on) checkAlerts();     // 刚打开就先查一次，符合条件立刻提醒
  });
  ["#al-profit", "#al-loss"].forEach(function (sel) {
    /* 边打字边刷新右侧状态文案 */
    $(sel).addEventListener("input", readAlertSettings);
    /* 编辑完成（失焦 / 回车）才真正检查一次：
       否则输「400」的过程中输到「4」就可能先弹一个窗出来 */
    $(sel).addEventListener("change", function () {
      readAlertSettings();
      checkAlerts();
    });
  });
  $("#al-plan").addEventListener("change", function () {
    readAlertSettings();
    if (alertCfg().plan !== false) checkPlanAlerts();
  });
  $("#al-test").addEventListener("click", function () {
    var n = alertNetNow();
    if (!n.any) {
      alert("现在还算不出总盈亏。\n\n请先填好「当前价」（或点「⟳ 刷新现价」自动取价），再测试提醒。");
      return;
    }
    var c = alertCfg();
    var kind = (c.profit > 0 && n.float >= c.profit) ? "p" : "l";
    showAlert(kind, n, true);
  });
