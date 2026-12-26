  /* ================= 两股涨跌差（侧栏小看板） =================
     选两只股票，实时比较「当日涨跌幅」的差额（A − B）。
     代码复用 toQuoteCode，所以 A股/北交所/港股/美股/ETF 都能放。
     只存代码，涨跌差只使用同一次请求的结果。 */
  function normalizePair(o) {
    o = (o && typeof o === "object" && !Array.isArray(o)) ? o : {};
    return { a: String(o.a || "").trim().slice(0, 24), b: String(o.b || "").trim().slice(0, 24) };
  }
  function pairCodes() {
    var out = [];
    [state.pair.a, state.pair.b].forEach(function (raw) {
      var c = toQuoteCode(raw);
      if (c && out.indexOf(c) < 0) out.push(c);
    });
    return out;
  }
  /* 某一侧的当日涨跌幅（%）；取不到就是 NaN */
  function pairPct(side) {
    var c = toQuoteCode(state.pair[side]);
    if (!c) return { code: "", name: "", pct: NaN };
    var q = pairBatch[qKey(c)];
    if (!q) return { code: c, name: "", pct: NaN };
    return { code: c, name: q.name || "", pct: isFinite(q.pct) ? q.pct : NaN };
  }
  /* 把 state.pair 回填到输入框（首次加载 / 导入备份后） */
  function paintPairInputs() {
    var a = $("#pair-a"), b = $("#pair-b");
    if (a) a.value = state.pair.a || "";
    if (b) b.value = state.pair.b || "";
    beginPair(false);
  }
  function renderPair() {
    var A = pairPct("a"), B = pairPct("b");
    /* 代码行：左边是股票名（填了代码就自动变成名字），右边是代码输入框；
       涨跌幅单独一行靠右，省得挤在一起看不清。 */
    [["a", A], ["b", B]].forEach(function (it) {
      var side = it[0], x = it[1];
      var nEl = $("#pair-" + side + "-name"), pEl = $("#pair-" + side + "-pct");
      if (!nEl || !pEl) return;
      var time = $("#pair-" + side + "-time");
      time.textContent = isFinite(x.pct) ? quoteTime(pairBatch[qKey(x.code)]) : "";
      if (!x.code) {
        nEl.textContent = side.toUpperCase();
        nEl.className = "pn";
        nEl.title = "填入代码后这里显示股票名";
        pEl.textContent = "填代码后自动取价";
        pEl.className = "pr-pct hint";
        return;
      }
      nEl.textContent = x.name || x.code;
      nEl.className = "pn";
      nEl.title = (x.name || "") + (x.name ? " · " + x.code : "");
      if (!isFinite(x.pct)) {
        pEl.textContent = "待刷新";
        pEl.className = "pr-pct hint";
        return;
      }
      pEl.textContent = (x.pct > 0 ? "+" : "") + x.pct.toFixed(2) + "%";
      pEl.className = "pr-pct " + cls(x.pct);
    });
    var el2 = $("#pairDiff");
    if (!el2) return;
    /* 标签优先用股票名（300620 − 300476 这种代码不好认），名字取不到才退回代码 / A − B */
    var ra = String(state.pair.a || "").trim(), rb = String(state.pair.b || "").trim();
    var dl;
    if (A.code && B.code) {
      dl = (A.name || ra || A.code) + " − " + (B.name || rb || B.code);
    } else { dl = "A − B"; }
    if (isFinite(A.pct) && isFinite(B.pct)) {
      var d = r2(A.pct - B.pct);
      el2.className = "pr-diff";
      el2.innerHTML = '<span class="dl">' + escHtml(dl) + '</span><span class="dv ' + cls(d) + '">' +
        (d > 0 ? "+" : "") + d.toFixed(2) + "%</span>";
      el2.title = (A.name || A.code) + " " + A.pct.toFixed(2) + "% − " + (B.name || B.code) + " " +
        B.pct.toFixed(2) + "% = " + (d > 0 ? "+" : "") + d.toFixed(2) + "%";
    } else {
      el2.className = "pr-diff";
      el2.innerHTML = '<span class="dl">' + escHtml(dl) + '</span><span class="dv flat">—</span>';
      el2.title = "两只都取到当日涨跌幅后才计算差额";
    }
  }

  // 单独刷新和全局刷新共享序号。晚到的旧响应不能替换新一轮的结果。
  var pairVersion = 0, pairBatch = {}, pairReceived = "";
  function quoteTime(q) {
    var t = String(q.time || "");
    if (/^\d{14}$/.test(t)) return "行情 " + t.slice(4,6) + "-" + t.slice(6,8) + " " +
      t.slice(8,10) + ":" + t.slice(10,12) + ":" + t.slice(12);
    return "接收 " + pairReceived;
  }
  function beginPair(loading) {
    pairBatch = {};
    renderPair();
    var note = $("#pairNote");
    note.textContent = loading ? "刷新中…" : "填两个代码，比较当日涨跌幅";
    note.className = "comm-note";
    return ++pairVersion;
  }
  function finishPair(version, result) {
    if (version !== pairVersion) return;
    pairBatch = result || {};
    pairReceived = nowTimeStr();
    renderPair();
    var note = $("#pairNote");
    var missing = ["a", "b"].filter(function (side) {
      return state.pair[side] && !isFinite(pairPct(side).pct);
    });
    note.textContent = !result ? "取价失败，请检查网络" :
      missing.length ? missing.join("、").toUpperCase() + " 未取到行情，暂停比较" :
      pairCodes().length ? "更新于 " + pairReceived : "填两个代码，比较当日涨跌幅";
    note.className = "comm-note" + (missing.length ? " warnc" : "");
  }
  function refreshPair() {
    var codes = pairCodes();
    var version = beginPair(codes.length > 0);
    if (!codes.length) {
      if (state.pair.a || state.pair.b) finishPair(version, {});
      return;
    }
    fetchQuotes(codes).then(function (res) {
      finishPair(version, res);
    }, function () { finishPair(version, null); });
  }
