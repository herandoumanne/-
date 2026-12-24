/* ===========================================================
   ClassFlow · 雨课堂式课堂互动平台主逻辑（动态版）
   改进落点：A1 名单健壮性 / A3 教师身份哈希 / A4 统计增强 /
             A5 一键开课闭环 + 全过程数据导出 + 实时动态引擎
   =========================================================== */
(function () {
  "use strict";

  var C = window.ClassFlowCloud;
  var CH = window.ClassFlowCharts;
  var RosterKey = "isad_classflow_roster_v1";
  var ClassKey = "isad_classflow_classroom_v1";

  var state = {
    roster: { 课程: "信息系统分析与设计", 更新时间: "", 学生: [] },
    classroom: null, lastDm: 0, lastQ: 0, currentQId: 0, slide: 1,
    dmStop: null, qStop: null, failCount: 0, activeTab: "overview",
    feed: [], activityHistory: [3, 5, 4, 8, 6, 10, 7, 12, 9, 14, 11, 16]
  };

  var SLIDES = [
    { title: "第 1 章 · 信息系统与智能体概述", content: "信息系统从数据处理走向智能决策，本课堂演示从需求到交付的完整生命周期。", points: ["信息系统的组成：人、流程、数据、技术", "从 IS 到智能体的演进", "本课程的项目主线"] },
    { title: "第 2 章 · 系统规划与可行性", content: "用四维可行性判断「值不值得做」，用 MoSCoW 划定「做多少」。", points: ["技术 / 经济 / 操作 / 法律隐私四维", "Must-Should-Could-Won't", "风险与里程碑"] },
    { title: "第 3 章 · 需求分析", content: "把模糊诉求转成可验证的需求，是系统成功的关键一步。", points: ["用例模型与参与者", "用户故事 + 可测试验收标准", "功能 / 非功能需求与追踪矩阵"] },
    { title: "随堂测 · 需求阶段产出", content: "翻到此页会自动推送绑定题目，请作答检验掌握情况。", points: ["需求规格说明书是核心产出", " tractability 追踪矩阵", "即时统计正确率"] },
    { title: "第 4 章 · 系统总体设计", content: "体系架构与模块结构决定系统的骨架与边界。", points: ["五部分架构与信任边界", "五子系统与输入输出", "轮询 vs WebSocket 的权衡"] },
    { title: "第 9 章 · 测试与交付", content: "用证据证明改动有效，让成果可交付、可回滚、可维护。", points: ["测试用例五类覆盖", "缺陷报告与回归检查", "课堂数据归档与 Issue 提交"] }
  ];

  /* ---------------- 工具 ---------------- */
  function $(id) { return document.getElementById(id); }
  function trim(v) { return String(v == null ? "" : v).trim(); }
  function esc(v) { return String(v == null ? "" : v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;").replace(/'/g,"&#39;"); }
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.className = "toast show";
    clearTimeout(toast._timer); toast._timer = setTimeout(function () { t.className = "toast"; }, 2600);
  }
  function sha256(text) { return C.sha256(text); }
  function maskSid(sid) { return C.maskSid(sid); }
  function rosterHash() {
    return sha256(state.roster.学生.map(function (s) { return s.学号; }).join("|"));
  }

  /* ---------------- A3 教师身份 ---------------- */
  function checkTeacherCode(code) {
    if (!state.classroom || !code) return Promise.resolve(false);
    return sha256(trim(code) + state.classroom.salt).then(function (hex) {
      return hex === state.classroom.teacherHash;
    });
  }

  /* ---------------- A1 名单健壮性 ---------------- */
  function parseRosterText(text) {
    var t = trim(text);
    if (!t) return { header: [], rows: [] };
    if (t.charAt(0) === "[" || t.charAt(0) === "{") {
      var data = JSON.parse(t);
      var arr = Array.isArray(data) ? data : (data.学生 || []);
      return { header: ["学号","姓名","专业"], rows: arr.map(function (o) {
        return [o.学号 || o.sid || "", o.姓名 || o.name || "", o.专业 || o.major || ""];
      }), hasHeader: true };
    }
    var lines = t.split(/\r?\n/).filter(function (l) { return l.trim(); });
    var delim = lines[0].indexOf("\t") > -1 ? "\t" : (lines[0].indexOf(",") > -1 ? "," : null);
    var matrix = lines.map(function (l) {
      return (delim ? l.split(delim) : l.trim().split(/\s{2,}/)).map(trim);
    });
    var hasHeader = /学号|姓名|专业|sid|student/i.test(matrix[0].join(""));
    return { header: hasHeader ? matrix[0] : ["学号","姓名","专业"],
      rows: hasHeader ? matrix.slice(1) : matrix, hasHeader: hasHeader };
  }
  function validateRoster(parsed) {
    var seen = {}, valid = [], issues = [];
    parsed.rows.forEach(function (row, idx) {
      var line = idx + (parsed.hasHeader ? 2 : 1);
      var sid = trim(row[0] || ""), name = trim(row[1] || ""), major = trim(row[2] || "");
      if (!sid && !name) { issues.push({ line: line, reason: "空行" }); return; }
      var reason = "";
      if (!/^\d{8,12}$/.test(sid)) reason = "学号格式非法（须 8–12 位数字）";
      else if (seen[sid]) reason = "重复学号";
      if (reason) { issues.push({ line: line, reason: reason }); return; }
      seen[sid] = true;
      valid.push({ 序号: valid.length + 1, 学号: sid, 姓名: name || "（未填）",
        专业: major || "未填写", 状态: "正常", 备注: "" });
    });
    return { valid: valid, issues: issues };
  }
  function renderRosterPreview(parsed) {
    var res = validateRoster(parsed), byLine = {};
    res.issues.forEach(function (i) { byLine[i.line] = i.reason; });
    var html = '<div class="hint">成功 <b>' + res.valid.length + '</b> 行 / 跳过 <b>' + res.issues.length + '</b> 行</div>';
    html += "<table><thead><tr><th>行号</th><th>学号</th><th>姓名</th><th>专业</th><th>校验</th></tr></thead><tbody>";
    parsed.rows.forEach(function (row, idx) {
      var line = idx + (parsed.hasHeader ? 2 : 1), reason = byLine[line];
      html += "<tr><td>" + line + "</td><td>" + esc(row[0]||"") + "</td><td>" + esc(row[1]||"") +
        "</td><td>" + esc(trim(row[2]||"")||"未填写") + "</td><td>" +
        (reason ? '<span class="badge-err">'+esc(reason)+"</span>" : '<span style="color:var(--ok)">通过</span>') + "</td></tr>";
    });
    html += "</tbody></table><div class='row'><button class='btn primary' id='btnConfirmRoster' type='button'>确认导入 " + res.valid.length + " 行</button></div>";
    var box = $("rosterPreview"); box.hidden = false; box.innerHTML = html;
    $("btnConfirmRoster").onclick = function () {
      if (!res.valid.length) { toast("没有可导入的有效行"); return; }
      state.roster.学生 = res.valid; state.roster.更新时间 = new Date().toLocaleString("zh-CN");
      try { localStorage.setItem(RosterKey, JSON.stringify(state.roster)); } catch (e) {}
      toast("已导入 " + res.valid.length + " 行，跳过 " + res.issues.length + " 行");
      renderCheckin();
    };
  }

  /* ---------------- 一键开课与签到 ---------------- */
  function genSixCode() {
    var arr = new Uint32Array(1);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(arr);
    else arr[0] = Math.floor(Math.random() * 1e6);
    return String(100000 + (arr[0] % 900000));
  }
  function startClass(codeInput) {
    var code = trim(codeInput);
    if (!/^\d{6}$/.test(code)) { toast("课堂码须为 6 位数字，可点「生成随机课堂码」"); return; }
    var salt = String(Math.random()).slice(2) + Date.now();
    sha256(code + salt).then(function (hash) {
      var now = Date.now();
      state.classroom = { code: code, salt: salt, teacherHash: hash,
        startedAt: new Date(now).toISOString(), expiresAt: new Date(now + 45*60000).toISOString(),
        seed: "ISAD-" + code };
      try { localStorage.setItem(ClassKey, JSON.stringify(state.classroom)); } catch (e) {}
      // room 统一使用默认课堂，与示例种子数据一致；课堂码单独存于 classroom
      C.setIdentity("teacher", C.config.defaultRoom, "教师");
      C.addAudit("start_class", null, "teacher");
      enterWorkspace();
      toast("开课成功！课堂码 " + code + "（45 分钟有效）");
    });
  }
  function checkIn(code, name, sid) {
    if (!state.classroom) { toast("教师尚未开课，可点「载入演示课堂」"); return; }
    if (code !== state.classroom.code || Date.now() > Date.parse(state.classroom.expiresAt)) {
      toast("课堂码无效或已过期"); return;
    }
    if (!name) { toast("请输入姓名"); return; }
    C.setIdentity("student", C.config.defaultRoom, name);
    var r = C.addCheckin(maskSid(sid) || ("访客-"+name), name, "正常");
    toast(r.ok ? ("签到成功，欢迎 "+name) : "已签到，无需重复提交");
    enterWorkspace(); renderCheckin(); startLiveSync();
  }

  /* ---------------- 课件与题目 ---------------- */
  function renderSlide() {
    var s = SLIDES[state.slide - 1];
    $("slideTitle").textContent = s.title; $("slideContent").textContent = s.content;
    $("slidePoints").innerHTML = s.points.map(function (p) { return "<li>"+esc(p)+"</li>"; }).join("");
    $("slideIndicator").textContent = "第 " + state.slide + " / " + SLIDES.length + " 页";
    $("btnPrevSlide").disabled = state.slide <= 1;
    $("btnNextSlide").disabled = state.slide >= SLIDES.length;
    $("slideDots").innerHTML = SLIDES.map(function (_, i) {
      return "<i class='" + (i === state.slide-1 ? "on" : "") + "'></i>";
    }).join("");
  }
  function flipSlide(delta) {
    var next = state.slide + delta;
    if (next < 1 || next > SLIDES.length) return;
    state.slide = next; renderSlide();
    C.fetchQuestions(0).then(function (qs) {
      var bound = qs.filter(function (q) { return q.slide_no === state.slide; });
      if (bound.length) { toast("已推送绑定题目：" + bound[bound.length-1].stem.slice(0,18) + "…"); renderQuestion(bound[bound.length-1]); }
    });
  }
  function renderQuestionBank() {
    var qs = C.getDB().questions.filter(function (q) { return q.published; });
    $("questionBank").innerHTML = qs.map(function (q) {
      var ans = C.getDB().answers.filter(function (a) { return a.question_id === q.id; }).length;
      return "<div class='bank-item' data-qid='"+q.id+"'><b>#"+q.id+"</b> "+esc(q.stem.slice(0,26))+"… " +
        "<span style='color:var(--muted)'>"+ans+" 人作答 · "+esc(q.tag||"")+"</span></div>";
    }).join("");
    Array.prototype.forEach.call($("questionBank").querySelectorAll(".bank-item"), function (el) {
      el.onclick = function () { state.currentQId = parseInt(el.getAttribute("data-qid"),10);
        renderQuestion(qs.find(function(q){return q.id===state.currentQId;})); showStats(); };
    });
  }
  function publishQuestion() {
    var stem = trim($("qStem").value);
    var options = $("qOptions").value.split(/\r?\n/).map(trim).filter(Boolean);
    if (!stem) { toast("请输入题干"); return; }
    if (options.length < 2) { toast("至少填写两个选项"); return; }
    var q = { stem: stem, options: options, answer_index: $("qAnswer").value.charCodeAt(0)-65,
      slide_no: parseInt($("qSlide").value,10)||0, tag: trim($("qTag").value)||"随堂测",
      difficulty: "中等" };
    C.publishQuestion(q).then(function (rows) {
      C.addAudit("publish", rows[0].id, "teacher");
      toast("题目已发布 #" + rows[0].id);
      $("qStem").value = ""; $("qOptions").value = "";
      state.currentQId = rows[0].id; renderQuestionBank(); renderQuestion(q); showStats(); refreshAll();
    }).catch(function (e) { toast(e.message); });
  }
  function renderQuestion(q) {
    var box = $("questionBox");
    if (!q) { box.innerHTML = '<p class="hint">等待教师发布题目…</p>'; return; }
    state.currentQId = q.id;
    var answerCount = C.getDB().answers.filter(function (a) { return a.question_id === q.id; }).length;
    var html = "<div class='hint'>" + esc(q.tag||"随堂测") + " · " + esc(q.difficulty||"中等") + " · " + answerCount + " 人作答</div>";
    html += "<div class='q-stem'><b>" + esc(q.stem) + "</b></div>";
    q.options.forEach(function (o, i) {
      html += "<button class='q-opt' data-choice='"+i+"'>" + "ABCD"[i] + ". " + esc(o) + "</button>";
    });
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll(".q-opt"), function (btn) {
      btn.onclick = function () {
        var idx = btn.getAttribute("data-choice");
        C.submitAnswer(q.id, idx).then(function () {
          Array.prototype.forEach.call(box.querySelectorAll(".q-opt"), function (b) { b.classList.remove("picked"); });
          btn.classList.add("picked"); toast("已提交答案 " + "ABCD"[idx]); refreshAll();
          if (C.getIdentity().role === "teacher") showStats();
        }).catch(function (e) { toast(e.message); });
      };
    });
  }
  function showStats() {
    var qid = state.currentQId;
    if (!qid) { toast("请先选择一道题目"); return; }
    C.fetchAnswers(qid).then(function (rows) {
      var q = C.getDB().questions.find(function (x) { return x.id === qid; });
      var ansIdx = q ? q.answer_index : -1;
      var counts = [0,0,0,0];
      rows.forEach(function (r) { if (r.choice >= 0 && r.choice < 4) counts[r.choice]++; });
      var total = rows.length;
      var html = "<h4>题目 #"+qid+" · 共 "+total+" 份作答" + (total ? " · 正确率 "+Math.round(counts[ansIdx]*100/total)+"%" : "") + "</h4>";
      if (!total) html += '<p class="hint">暂无作答数据（空状态）</p>';
      else ["A","B","C","D"].forEach(function (k,i) {
        var pct = Math.round(counts[i]*100/total);
        html += "<div class='stat-row'><b>"+k+"</b><span>"+counts[i]+" 人 ("+pct+"%)</span><div class='stat-bar' style='width:"+(pct*1.8)+"px'></div></div>";
      });
      $("statsBox").hidden = false; $("statsBox").innerHTML = html;
    }).catch(function (e) { toast(e.message); });
  }

  /* ---------------- 弹幕飘屏与列表 ---------------- */
  function flyDanmaku(row) {
    var stage = $("danmakuStage");
    if (!stage) return;
    var el = document.createElement("div");
    el.className = "dm-fly";
    el.textContent = row.nickname + "：" + row.content;
    var colors = ["#2563eb","#7c3aed","#0891b2","#d97706","#16a34a","#ec4899"];
    el.style.color = colors[row.id % colors.length];
    el.style.top = (8 + (row.id % 8) * 9) + "%";
    el.style.animationDuration = (8 + (row.id % 4)) + "s";
    stage.appendChild(el);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 13000);
  }
  function renderDanmaku() {
    var rows = C.getDB().danmaku.filter(function (r) {
      return r.room === roomOf() && r.visible !== false;
    }).sort(function (a,b) { return b.id - a.id; }).slice(0, 60);
    $("danmakuCount").textContent = rows.length + " 条";
    $("danmakuList").innerHTML = rows.length ? rows.map(function (r) {
      var del = (C.getIdentity() && C.getIdentity().role === "teacher") ?
        " <button class='dm-hide' data-hide='"+r.id+"'>隐藏</button>" : "";
      return "<div class='dm-item'><span class='dm-nick'>"+esc(r.nickname)+"</span><span class='dm-text'>"+esc(r.content)+"</span>"+del+"</div>";
    }).join("") : '<p class="hint">暂无弹幕</p>';
    Array.prototype.forEach.call($("danmakuList").querySelectorAll("[data-hide]"), function (b) {
      b.onclick = function () { C.hideDanmaku(b.getAttribute("data-hide")).then(function () {
        renderDanmaku(); toast("已隐藏弹幕"); }); };
    });
  }
  function renderMoods() {
    $("moodBar").innerHTML = C.getDB().moods.map(function (m) {
      return "<button class='mood-btn' data-mood='"+esc(m.type)+"'>"+esc(m.type)+"<small>"+m.count+"</small></button>";
    }).join("");
    Array.prototype.forEach.call($("moodBar").querySelectorAll("[data-mood]"), function (b) {
      b.onclick = function () { C.addMood(b.getAttribute("data-mood")); renderMoods(); refreshAll(); };
    });
  }
  function renderWordCloud() {
    var words = C.getDB().danmaku.map(function (r) { return r.content.slice(0, 6); });
    var count = {};
    words.forEach(function (w) { count[w] = (count[w]||0) + 1; });
    var arr = Object.keys(count).map(function (k) { return { w:k, c:count[k] }; })
      .sort(function (a,b) { return b.c - a.c; }).slice(0, 14);
    $("wordCloud").innerHTML = arr.map(function (o) {
      var size = 12 + Math.min(o.c * 3, 10);
      return "<span style='font-size:"+size+"px'>"+esc(o.w)+"</span>";
    }).join("");
  }
  function renderPolls() {
    var polls = C.getPolls();
    $("pollBox").innerHTML = polls.map(function (p) {
      var total = p.votes.reduce(function (a,b) { return a+b; }, 0) || 1;
      return "<div style='margin-bottom:12px'><b>"+esc(p.title)+"</b>" + (p.active ? " <span class='tag'>进行中</span>" : "") +
        p.options.map(function (o,i) {
          var pct = Math.round(p.votes[i]*100/total);
          return "<button class='poll-opt' data-poll='"+p.id+"' data-opt='"+i+"'>"+esc(o)+
            " · "+pct+"%<div class='poll-bar' style='width:"+(pct*2)+"px'></div></button>";
        }).join("") + "</div>";
    }).join("");
    Array.prototype.forEach.call($("pollBox").querySelectorAll("[data-poll]"), function (b) {
      b.onclick = function () {
        C.votePoll(b.getAttribute("data-poll"), parseInt(b.getAttribute("data-opt"),10));
        renderPolls(); toast("已投票"); refreshAll();
      };
    });
  }

  /* ---------------- 随机点名老虎机 ---------------- */
  function xorshift32(seedStr) {
    var h = 2166136261;
    for (var i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
    var x = h >>> 0 || 1;
    return function () { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };
  }
  function rollCall() {
    var seed = trim($("rollSeed").value) || (state.classroom && state.classroom.seed) || "ISAD-DEMO";
    $("rollSeed").value = seed;
    if (!state.roster.学生.length) { toast("请先导入名单"); return; }
    var rand = xorshift32(seed), list = state.roster.学生;
    var idx = Math.floor(rand() * list.length), picked = list[idx];
    var machine = $("rollMachine");
    machine.className = "roll-machine rolling";
    var spin = 0;
    var timer = setInterval(function () {
      machine.textContent = list[Math.floor(Math.random()*list.length)].姓名;
      if (++spin >= 12) {
        clearInterval(timer); machine.className = "roll-machine"; machine.textContent = picked.姓名;
        rosterHash().then(function (hash) {
          C.addRollcall(seed, hash, [{ sid_masked: maskSid(picked.学号), 姓名: picked.姓名 }]);
          C.addAudit("rollcall", null, "teacher");
          $("rollResult").innerHTML = "seed=<code>"+esc(seed)+"</code> → 点中 <b>"+esc(picked.姓名)+
            "</b>（"+esc(maskSid(picked.学号))+"）<br><small>同 seed 可复现同一结果</small>";
          toast("点名结果：" + picked.姓名); refreshAll();
        });
      }
    }, 80);
  }

  /* ---------------- 签到与画像 ---------------- */
  function roomOf() { return (C.getIdentity() && C.getIdentity().room) || "ISAD"; }
  function renderCheckin() {
    var rows = C.getDB().checkins.filter(function (c) { return c.room === roomOf(); });
    // 兼容旧版元素：若存在 checkinCount 则更新（多标签版已用 kpiCheckin）
    if ($("checkinCount")) $("checkinCount").textContent = rows.length + " / " + state.roster.学生.length;
    var byStatus = {};
    rows.forEach(function (r) { byStatus[r.status] = (byStatus[r.status]||0)+1; });
    $("checkinSummary").innerHTML = "<span class='chip'>已签到 "+rows.length+"</span>" +
      Object.keys(byStatus).map(function (k) { return "<span class='chip'>"+esc(k)+" "+byStatus[k]+"</span>"; }).join("");
    $("checkinList").innerHTML = rows.length ? rows.slice().reverse().map(function (c) {
      return "<div class='list-item'>"+esc(c.nickname)+" · "+esc(c.sid_masked)+" · <span style='color:var(--brand)'>"+esc(c.status)+"</span></div>";
    }).join("") : '<p class="hint">暂无签到</p>';
  }

  /* ---------------- 动态图表刷新 ---------------- */
  function correctRates() {
    var db = C.getDB();
    return db.questions.filter(function (q) { return q.published; }).map(function (q) {
      var ans = db.answers.filter(function (a) { return a.question_id === q.id; });
      var correct = ans.filter(function (a) { return a.choice === q.answer_index; }).length;
      return { id: q.id, rate: ans.length ? Math.round(correct*100/ans.length) : 0, count: ans.length, tag: q.tag };
    });
  }
  function refreshAll() {
    var db = C.getDB(), room = roomOf();
    var dms = db.danmaku.filter(function (r) { return r.room === room; });
    var checks = db.checkins.filter(function (r) { return r.room === room; });
    var answerCount = db.answers.length;
    var rates = correctRates();
    var avg = rates.length ? Math.round(rates.reduce(function (a,r){return a+r.rate;},0)/rates.length) : 0;
    var moods = db.moods.reduce(function (a,m) { return a+m.count; }, 0);
    var heat = dms.length + moods + answerCount;
    setNum("kpiCheckin", checks.length);
    setNum("kpiDanmaku", dms.length);
    setNum("kpiAccuracy", avg);
    setNum("kpiHeat", heat);
    $("kpiCheckinSub").textContent = "出勤率 " + (state.roster.学生.length ? Math.round(checks.length*100/state.roster.学生.length) : 0) + "%";
    $("kpiDanmakuSub").textContent = "按 id 去重后实时上墙";
    $("kpiAccuracySub").textContent = "基于 " + answerCount + " 份作答";
    $("kpiHeatSub").textContent = "弹幕+点赞+作答";
    CH.bar($("chartBars"), rates.map(function (r) { return "#"+r.id; }), rates.map(function (r) { return r.rate; }));
    CH.line($("chartLine"), state.activityHistory, state.activityHistory.map(function (_,i){return "T"+i;}));
    var present = checks.length, total = state.roster.学生.length || 1;
    CH.donut($("chartAttend"), Math.round(present*100/total), "出勤率", "#16a34a");
    $("attendLegend").innerHTML = "<div>已签到 "+present+" 人</div><div>名单 "+total+" 人</div><div>请假/迟到见点名页</div>";
    // 画像雷达：按知识点标签聚合
    var tags = {}, tagCnt = {};
    rates.forEach(function (r) { tags[r.tag||"其他"] = (tags[r.tag||"其他"]||0)+r.rate; tagCnt[r.tag||"其他"]=(tagCnt[r.tag||"其他"]||0)+1; });
    var keys = Object.keys(tags);
    CH.radar($("chartRadar"), keys, keys.map(function (k) { return Math.round(tags[k]/tagCnt[k]); }));
    CH.bar($("profileBars"), keys, keys.map(function (k) { return Math.round(tags[k]/tagCnt[k]); }));
    $("profileText").innerHTML = rates.map(function (r) {
      var level = r.rate >= 80 ? "掌握较好" : (r.rate >= 50 ? "基本掌握，建议巩固" : "掌握较弱，建议重点讲评");
      return "<div>题目 #"+r.id+"（"+esc(r.tag||"随堂测")+"）："+r.count+" 人作答，正确率 "+r.rate+"%，"+level+"。</div>";
    }).join("") || '<div class="hint">暂无作答数据</div>';
    renderExportGrid();
    renderDanmaku();
  }
  function setNum(id, val) {
    var el = $(id); if (!el) return;
    el.textContent = val;
    el.classList.remove("pop"); void el.offsetWidth; el.classList.add("pop");
  }
  function renderExportGrid() {
    var db = C.getDB(), room = roomOf();
    var items = [
      ["roster.json", state.roster.学生.length + " 条", "名单（学号脱敏）"],
      ["checkin.json", db.checkins.filter(function(r){return r.room===room;}).length + " 条", "签到与出勤"],
      ["danmaku.json", db.danmaku.filter(function(r){return r.room===room;}).length + " 条", "弹幕消息"],
      ["questions.json", db.questions.filter(function(r){return r.room===room;}).length + " 条", "题目（不含答案列）"],
      ["answers.json", db.answers.length + " 条", "答卷"],
      ["rollcall.json", db.rollcalls.length + " 条", "点名记录（含 seed）"],
      ["audit.jsonl", db.audit.length + " 条", "教师操作审计"]
    ];
    $("exportGrid").innerHTML = items.map(function (it) {
      return "<div class='export-item'><b>"+it[0]+"</b><div>"+it[1]+"</div><small>"+it[2]+"</small></div>";
    }).join("");
  }
  function pushFeed(text) {
    state.feed.unshift({ text: text, time: new Date().toLocaleTimeString("zh-CN") });
    if (state.feed.length > 18) state.feed.pop();
    $("liveFeed").innerHTML = state.feed.map(function (f, i) {
      return "<div class='feed-item"+(i===0?" new":"")+"'>"+f.text+"<span class='feed-time'>"+f.time+"</span></div>";
    }).join("");
  }

  /* ---------------- 导出 ---------------- */
  function download(filename, content, mime) {
    var blob = new Blob([content], { type: mime || "application/json;charset=utf-8" });
    var url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }
  function exportCsv() {
    var qid = state.currentQId, db = C.getDB();
    C.fetchAnswers(qid).then(function (rows) {
      var q = db.questions.find(function (x) { return x.id === qid; }), ansIdx = q ? q.answer_index : -1;
      var counts = [0,0,0,0];
      rows.forEach(function (r) { if (r.choice >= 0 && r.choice < 4) counts[r.choice]++; });
      var total = rows.length, lines = ["题号,选项,人数,占比,正确率"];
      ["A","B","C","D"].forEach(function (k,i) {
        lines.push([qid,k,counts[i],(total?Math.round(counts[i]*100/total):0)+"%",
          (i===ansIdx&&total?Math.round(counts[i]*100/total):0)+"%"].join(","));
      });
      download("stats-q"+qid+".csv", "\ufeff"+lines.join("\n"), "text/csv;charset=utf-8");
      C.addAudit("export_csv", qid, "teacher"); toast("已导出 stats-q"+qid+".csv");
    }).catch(function (e) { toast(e.message); });
  }
  function exportClassroomData() {
    var db = C.getDB(), room = roomOf();
    var files = {
      "roster.json": state.roster.学生.map(function (s) { return { 序号:s.序号, 学号:maskSid(s.学号), 姓名:s.姓名, 专业:s.专业, 状态:s.状态, 备注:s.备注 }; }),
      "checkin.json": db.checkins.filter(function (r) { return r.room === room; }),
      "danmaku.json": db.danmaku.filter(function (r) { return r.room === room; }),
      "questions.json": db.questions.filter(function (r) { return r.room === room; }).map(function (q) {
        return { id:q.id, stem:q.stem, options:q.options, slide_no:q.slide_no, published:q.published, created_at:q.created_at };
      }),
      "answers.json": db.answers, "rollcall.json": db.rollcalls,
      "audit.jsonl": db.audit.map(function (a) { return JSON.stringify(a); }).join("\n")
    };
    Object.keys(files).forEach(function (name) {
      download(name, name === "audit.jsonl" ? files[name] : JSON.stringify(files[name], null, 2));
    });
    C.addAudit("export_all", null, "teacher");
    toast("已导出 " + Object.keys(files).length + " 个文件（学号已脱敏、答案列未入公开文件）");
  }

  /* ---------------- 事件监听与模拟引擎 ---------------- */
  function onCloudEvent(evt) {
    if (evt.type === "danmaku") {
      flyDanmaku(evt.row);
      pushFeed("💬 <b>"+esc(evt.row.nickname)+"</b>：" + esc(evt.row.content.slice(0,22)));
      if (state.activeTab === "danmaku") renderDanmaku();
      state.activityHistory[state.activityHistory.length-1]++;
      refreshAll();
    } else if (evt.type === "mood") {
      renderMoods(); pushFeed("❤️ 课堂表情 +1"); refreshAll();
    } else if (evt.type === "checkin") {
      pushFeed("✅ <b>"+esc(evt.row.nickname)+"</b> 签到成功"); renderCheckin(); refreshAll();
    } else if (evt.type === "answer") {
      pushFeed("✏️ 新答卷提交"); refreshAll();
    } else if (evt.type === "poll") {
      renderPolls(); refreshAll();
    }
  }
  function toggleSim() {
    if (C.isSimOn()) { C.stopSim(); $("btnSim").classList.remove("on"); $("btnSim").textContent = "▶ 模拟课堂"; toast("已停止模拟课堂"); }
    else { C.startSim(2400); $("btnSim").classList.add("on"); $("btnSim").textContent = "⏸ 暂停模拟"; toast("模拟课堂已开启：弹幕/签到/作答实时流入"); pushFeed("▶ 模拟课堂已开启"); }
  }
  function startLiveSync() {
    stopLiveSync(); state.failCount = 0;
    state.dmStop = C.poll(function () {
      return C.fetchDanmaku(state.lastDm).then(function (rows) {
        state.failCount = 0; $("syncStatus").textContent = "已同步 · " + new Date().toLocaleTimeString("zh-CN");
        rows.forEach(function (r) { state.lastDm = Math.max(state.lastDm, r.id); });
      }).catch(function () { onFail(); });
    });
    state.qStop = C.poll(function () {
      return C.fetchQuestions(state.lastQ).then(function (rows) {
        rows.forEach(function (r) { state.lastQ = Math.max(state.lastQ, r.id); });
      }).catch(function () { onFail(); });
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) C.fetchDanmaku(state.lastDm).then(function (rows) {
        rows.forEach(function (r) { state.lastDm = Math.max(state.lastDm, r.id); });
      }).catch(function () {});
    });
  }
  function onFail() {
    state.failCount++;
    if (state.failCount >= 5) { $("syncStatus").textContent = "连接异常，已停止空转，请刷新重试"; stopLiveSync(); }
    else $("syncStatus").textContent = "连接异常，正在重试（"+state.failCount+"/5）";
  }
  function stopLiveSync() {
    if (state.dmStop) { state.dmStop(); state.dmStop = null; }
    if (state.qStop) { state.qStop(); state.qStop = null; }
  }

  /* ---------------- 标签与入口 ---------------- */
  function switchTab(tab) {
    state.activeTab = tab;
    Array.prototype.forEach.call(document.querySelectorAll(".nav"), function (b) {
      b.classList.toggle("active", b.getAttribute("data-tab") === tab);
    });
    Array.prototype.forEach.call(document.querySelectorAll(".tabpane"), function (p) {
      p.classList.toggle("active", p.id === "pane-" + tab);
    });
    if (tab === "profile") refreshAll();
    if (tab === "danmaku") { renderDanmaku(); renderMoods(); renderWordCloud(); renderPolls(); }
    if (tab === "rollcall") renderCheckin();
  }
  function enterWorkspace() {
    var role = C.getIdentity().role;
    document.body.className = "role-" + role;
    $("roleBadge").textContent = role === "teacher" ? "教师" : "学生";
    $("roleBadge").className = "role-badge " + role;
    $("entryPanel").hidden = true; $("workspace").hidden = false;
    if (state.classroom) {
      var remain = Math.max(0, Math.floor((Date.parse(state.classroom.expiresAt)-Date.now())/60000));
      $("classroomChip").textContent = "● 课堂码 " + state.classroom.code + " · 剩余 " + remain + " 分钟";
      clearInterval(enterWorkspace._timer);
      enterWorkspace._timer = setInterval(function () {
        var r = Math.max(0, Math.floor((Date.parse(state.classroom.expiresAt)-Date.now())/60000));
        $("classroomChip").textContent = "● 课堂码 " + state.classroom.code + " · 剩余 " + r + " 分钟";
      }, 10000);
    }
    state.lastDm = C.getDB().danmaku.length; state.lastQ = C.getDB().questions.length;
    state.currentQId = C.getDB().questions.filter(function(q){return q.published;}).slice(-1)[0] ?
      C.getDB().questions.filter(function(q){return q.published;}).slice(-1)[0].id : 0;
    renderSlide(); renderQuestionBank(); renderCheckin(); renderMoods(); renderPolls();
    var lastQ = C.getDB().questions.find(function(q){return q.id===state.currentQId;});
    renderQuestion(lastQ); showStats(); refreshAll(); startLiveSync();
  }

  function bind() {
    Array.prototype.forEach.call(document.querySelectorAll(".entry-tabs .tab"), function (b) {
      b.onclick = function () {
        Array.prototype.forEach.call(document.querySelectorAll(".entry-tabs .tab"), function (x) { x.classList.remove("active"); });
        b.classList.add("active");
        var t = b.getAttribute("data-entry");
        $("teacherEntry").hidden = t !== "teacher"; $("studentEntry").hidden = t !== "student";
      };
    });
    Array.prototype.forEach.call(document.querySelectorAll(".nav"), function (b) {
      b.onclick = function () { switchTab(b.getAttribute("data-tab")); };
    });
    $("btnGenCode").onclick = function () { $("teacherCodeInput").value = genSixCode(); };
    $("btnStartClass").onclick = function () { startClass($("teacherCodeInput").value); };
    $("btnDemoClass").onclick = function () { $("teacherCodeInput").value = "482913"; toast("已填入演示课堂码，点「一键开课」即可"); };
    $("btnCheckIn").onclick = function () { checkIn($("studentClassCode").value, $("studentName").value, $("studentSid").value); };
    $("btnLoadDemo").onclick = function () {
      $("rosterInput").value = "学号,姓名,专业\n2503408001,张三,信息资源管理\n2503408002,李四,\n2503408003,王五,图书馆学\n2503408001,张三(重复),档案学\n123,非法学号,情报学";
      toast("已载入示例名单（含重复与非法学号）");
    };
    $("btnSeedDemo").onclick = function () { C.resetDB(); seedRosterFromDB(); refreshAll(); toast("已恢复演示课堂数据"); };
    $("btnParseRoster").onclick = function () {
      try { renderRosterPreview(parseRosterText($("rosterInput").value)); }
      catch (e) { toast("解析失败：" + e.message); }
    };
    $("btnSim").onclick = toggleSim;
    $("btnPrevSlide").onclick = function () { flipSlide(-1); };
    $("btnNextSlide").onclick = function () { flipSlide(1); };
    $("btnPublish").onclick = publishQuestion;
    $("btnStats").onclick = showStats;
    $("btnExportCsv").onclick = exportCsv;
    $("btnExportCsv2").onclick = exportCsv;
    $("btnSendDanmaku").onclick = sendDanmakuAction;
    $("danmakuInput").onkeydown = function (e) { if (e.key === "Enter") sendDanmakuAction(); };
    $("btnRollCall").onclick = rollCall;
    $("btnExportAll").onclick = exportClassroomData;
    $("btnAudit").onclick = function () {
      var box = $("auditBox"); box.hidden = false;
      box.innerHTML = C.getDB().audit.slice().reverse().map(function (a) {
        return "<div>"+esc(a.created_at)+" · "+esc(a.action)+" · qid="+esc(a.qid||"-")+" · "+esc(a.actor_masked)+"</div>";
      }).join("");
    };
    $("btnReset").onclick = function () { C.resetDB(); seedRosterFromDB(); refreshAll(); toast("已恢复演示数据"); };
    $("btnSwitchRole").onclick = function () {
      stopLiveSync(); C.stopSim(); C.clearIdentity();
      $("btnSim").classList.remove("on"); $("btnSim").textContent = "▶ 模拟课堂";
      document.body.className = "role-guest";
      $("entryPanel").hidden = false; $("workspace").hidden = true;
      $("roleBadge").textContent = "访客"; $("roleBadge").className = "role-badge";
      toast("已退出，可切换身份重新进入");
    };
  }
  function sendDanmakuAction() {
    var v = $("danmakuInput").value;
    if (!trim(v)) { toast("请输入弹幕内容"); return; }
    C.sendDanmaku(v).then(function () { $("danmakuInput").value = ""; renderDanmaku(); })
      .catch(function (e) { toast(e.message); });
  }
  function seedRosterFromDB() {
    var r = C.getDB().roster;
    if (r && r.length) { state.roster.学生 = r; try { localStorage.setItem(RosterKey, JSON.stringify(state.roster)); } catch (e) {} }
  }

  function init() {
    try { var r = JSON.parse(localStorage.getItem(RosterKey)); if (r && Array.isArray(r.学生)) state.roster = r; } catch (e) {}
    try { var c = JSON.parse(localStorage.getItem(ClassKey)); if (c && Date.now() <= Date.parse(c.expiresAt)) state.classroom = c; } catch (e) {}
    seedRosterFromDB();
    // 填充课件页下拉
    $("qSlide").innerHTML = "<option value='0'>不绑定</option>" + SLIDES.map(function (_,i) {
      return "<option value='"+(i+1)+"'>第 "+(i+1)+" 页</option>"; }).join("");
    bind();
    C.on(onCloudEvent);
    if (C.getIdentity() && state.classroom) enterWorkspace();
    else refreshAll();
  }
  init();

  window.ClassFlowApp = {
    parseRosterText: parseRosterText, validateRoster: validateRoster,
    maskSid: maskSid, checkTeacherCode: checkTeacherCode,
    xorshift32: xorshift32, getState: function () { return state; },
    refreshAll: refreshAll, switchTab: switchTab
  };
})();
