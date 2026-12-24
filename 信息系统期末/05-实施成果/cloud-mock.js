/* ===========================================================
   ClassFlow Cloud · 本地动态 Mock 数据层（雨课堂式网页端）
   与课程原 classflow-cloud.js 的 8 个云端方法同形：
     sendDanmaku / fetchDanmaku / hideDanmaku
     publishQuestion / fetchQuestions / withdrawQuestion
     submitAnswer / fetchAnswers
   模拟 cf_danmaku / cf_questions / cf_answers 三表与列级 REVOKE（42501），
   并内置示例课堂种子与实时模拟数据流引擎，完全离线可运行，不触碰生产数据。
   =========================================================== */
(function () {
  "use strict";

  var DB_KEY = "cf_mock_db_v2";
  var ID_KEY = "isad_classflow_live_identity_v1";
  var state = { identity: null, db: null, simTimer: null, simOn: false, listeners: [] };

  function now() { return new Date().toISOString(); }
  function trim(v) { return String(v == null ? "" : v).trim(); }
  function unwrap(rows) { return rows || []; }
  function emit(evt) { state.listeners.forEach(function (fn) { try { fn(evt); } catch (e) {} }); }
  function on(fn) { state.listeners.push(fn); return function () {
    state.listeners = state.listeners.filter(function (f) { return f !== fn; });
  }; }
  function assertReady() { if (!state.identity) throw new Error("请先进入课堂"); }
  function assertTeacher(action) {
    if (!state.identity || state.identity.role !== "teacher") {
      var err = new Error("仅教师可" + action);
      err.code = 42501;
      throw err;
    }
  }

  /* ---------------- 示例课堂种子 ---------------- */
  var SEED_STUDENTS = [
    ["2503408001","林知远","信息资源管理"],["2503408002","苏晚晴","图书馆学"],
    ["2503408003","陈墨白","档案学"],["2503408004","周予安","信息资源管理"],
    ["2503408005","许清和","情报学"],["2503408006","沈星遥","图书馆学"],
    ["2503408007","顾南舟","档案学"],["2503408008","江月白","信息资源管理"],
    ["2503408009","陆时宜","情报学"],["2503408010","温书言","图书馆学"],
    ["2503408011","叶知秋","档案学"],["2503408012","唐景行","信息资源管理"],
    ["2503408013","宋听澜","情报学"],["2503408014","傅斯年","图书馆学"],
    ["2503408015","孟星河","档案学"],["2503408016","阮清欢","信息资源管理"]
  ];
  var SEED_QUESTIONS = [
    { stem:"需求分析阶段的核心产出是什么？", options:["需求规格说明书","项目计划","测试报告","用户手册"], answer_index:0, slide_no:3, tag:"需求工程", difficulty:"基础" },
    { stem:"MoSCoW 方法中的「M」代表什么？", options:["Must 必须有","Maybe 可能有","Most 最重要","Main 主要"], answer_index:0, slide_no:2, tag:"需求优先级", difficulty:"基础" },
    { stem:"以下哪项属于过程化课堂数据入仓的收益？", options:["可版本化与可追溯","完全替代实时互动","免除所有鉴权","自动判分"], answer_index:0, slide_no:5, tag:"数据管理", difficulty:"中等" },
    { stem:"教师身份仅靠前端明文口令属于哪类问题？", options:["安全鉴权缺陷","性能优化不足","界面配色问题","网络带宽瓶颈"], answer_index:0, slide_no:5, tag:"信息安全", difficulty:"基础" },
    { stem:"轮询相比 WebSocket 的主要代价是？", options:["冗余请求与延迟","完全无法同步","无法返回数组","不支持 JSON"], answer_index:0, slide_no:5, tag:"系统架构", difficulty:"中等" },
    { stem:"列级 REVOKE 使学生读答卷报 42501，体现的是？", options:["最小权限与答案隔离","数据冗余备份","前端缓存策略","负载均衡"], answer_index:0, slide_no:6, tag:"公平与权限", difficulty:"中等" }
  ];
  var SEED_DANMAKU = [
    "老师这个知识点讲得好清楚！","需求规格说明书我记下来了","M 是 Must，懂了～",
    "能不能再讲一遍 MoSCoW？","42501 原来是权限报错","这题选 A 吧？",
    "弹幕好热闹，像雨课堂 😄","哈希校验那段很关键","签到成功打卡",
    "随机点名好刺激","老师翻页快一点啦","过程数据入仓太实用了",
    "列级权限这个设计赞","记录一下考试要点","课堂码 6 位挺好记"
  ];
  var CHAT_NICKS = ["林知远","苏晚晴","陈墨白","周予安","许清和","沈星遥","顾南舟","江月白","陆时宜","温书言","叶知秋","唐景行"];
  var MOODS = ["👍","❤️","🔥","👏","💡","🎉","😄","🤔"];

  function emptyDB() {
    return {
      danmaku: [], questions: [], answers: [], checkins: [], rollcalls: [], audit: [],
      moods: [], polls: [], pollVotes: [],
      seq: { danmaku: 0, questions: 0, answers: 0, checkins: 0, polls: 0 }
    };
  }
  function seedDB() {
    var d = emptyDB();
    var t = Date.now();
    // 名单学生
    d.roster = SEED_STUDENTS.map(function (s, i) {
      return { 序号: i + 1, 学号: s[0], 姓名: s[1], 专业: s[2], 状态: "正常", 备注: "" };
    });
    // 签到（前 14 人已签到）
    d.checkins = SEED_STUDENTS.slice(0, 14).map(function (s, i) {
      return { id: i + 1, room: "ISAD", sid_masked: "****" + s[0].slice(-4),
        nickname: s[1], status: i === 11 ? "迟到" : (i === 13 ? "请假" : "正常"),
        note: "", checkin_at: new Date(t - (20 - i) * 60000).toISOString() };
    });
    d.seq.checkins = d.checkins.length;
    // 题目
    d.questions = SEED_QUESTIONS.map(function (q, i) {
      return {
        id: i + 1, room: "ISAD", stem: q.stem, options: q.options,
        answer_index: q.answer_index, explanation: q.tag + " · " + q.difficulty,
        slide_no: q.slide_no, tag: q.tag, difficulty: q.difficulty,
        published: true, created_at: new Date(t - (30 - i) * 60000).toISOString()
      };
    });
    d.seq.questions = d.questions.length;
    // 答卷（带分布，便于统计有内容）
    var dist = [[9,3,1,0],[8,3,2,0],[7,4,2,0],[10,2,1,0],[6,5,2,0],[8,3,2,0]];
    d.questions.forEach(function (q, qi) {
      var picks = [];
      dist[qi].forEach(function (cnt, idx) {
        for (var k = 0; k < cnt; k++) picks.push(idx);
      });
      picks.forEach(function (choice, i) {
        d.answers.push({
          id: d.answers.length + 1, question_id: q.id, room: "ISAD",
          display_name: SEED_STUDENTS[i % SEED_STUDENTS.length][1],
          choice: choice, created_at: new Date(t - (15 - qi) * 60000 + i * 1000).toISOString()
        });
      });
    });
    d.seq.answers = d.answers.length;
    // 弹幕
    d.danmaku = SEED_DANMAKU.map(function (txt, i) {
      return { id: i + 1, room: "ISAD", content: txt,
        nickname: CHAT_NICKS[i % CHAT_NICKS.length], visible: true,
        created_at: new Date(t - (15 - i) * 8000).toISOString() };
    });
    d.seq.danmaku = d.danmaku.length;
    // 点赞/表情
    d.moods = [
      { id:1, type:"👍", count:28 },{ id:2, type:"❤️", count:19 },{ id:3, type:"🔥", count:15 },
      { id:4, type:"👏", count:12 },{ id:5, type:"💡", count:9 }
    ];
    // 投票
    d.polls = [
      { id:1, room:"ISAD", title:"你希望下次课增加哪种互动？", options:["随机点名","分组抢答","随堂小测","弹幕答疑"],
        votes:[12,8,9,6], active:true },
      { id:2, room:"ISAD", title:"本节课难度感受？", options:["偏易","适中","偏难"],
        votes:[3,14,4], active:false }
    ];
    d.seq.polls = 2;
    // 点名记录
    d.rollcalls = [ { seed:"ISAD-482913", roster_hash:"seed-hash", picked_list:[
      { sid_masked:"****8007", 姓名:"顾南舟" }], created_at:new Date(t-120000).toISOString() } ];
    // 审计
    d.audit = [
      { id:1, action:"start_class", qid:null, actor_masked:"teacher", created_at:new Date(t-1800000).toISOString() },
      { id:2, action:"publish", qid:1, actor_masked:"teacher", created_at:new Date(t-1500000).toISOString() }
    ];
    return d;
  }

  function loadDB() {
    try {
      var raw = localStorage.getItem(DB_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return seedDB();
  }
  function saveDB() {
    try { localStorage.setItem(DB_KEY, JSON.stringify(state.db)); } catch (e) {}
  }
  function maskSid(sid) {
    var s = trim(sid);
    return !s ? "" : (s.length <= 4 ? "****" : "****" + s.slice(-4));
  }
  function sha256(text) {
    if (window.crypto && crypto.subtle) {
      return crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))
        .then(function (buf) {
          return Array.prototype.map.call(new Uint8Array(buf), function (b) {
            return ("0" + b.toString(16)).slice(-2);
          }).join("");
        });
    }
    var h = 2166136261;
    for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return Promise.resolve("local-" + (h >>> 0).toString(16));
  }

  /* ---------------- 弹幕（8 方法之一） ---------------- */
  function sendDanmaku(text) {
    assertReady();
    var content = trim(text).slice(0, 200);
    if (!content) return Promise.reject(new Error("弹幕内容不能为空"));
    var row = { id: ++state.db.seq.danmaku, room: roomOf(), content: content,
      nickname: state.identity.nickname, visible: true, created_at: now() };
    state.db.danmaku.push(row);
    saveDB();
    emit({ type: "danmaku", row: row });
    return Promise.resolve(unwrap([row]));
  }
  function fetchDanmaku(sinceId, limit) {
    var n = parseInt(sinceId, 10) || 0;
    var cap = Math.min(parseInt(limit, 10) || 50, 100);
    var rows = state.db.danmaku
      .filter(function (r) { return r.room === roomOf() && r.id > n; })
      .sort(function (a, b) { return a.id - b.id; })
      .slice(0, cap);
    return Promise.resolve(unwrap(rows));
  }
  function hideDanmaku(id) {
    if (!state.identity || state.identity.role !== "teacher") {
      return Promise.reject(new Error("仅教师可隐藏弹幕"));
    }
    var row = state.db.danmaku.find(function (r) { return r.id === parseInt(id, 10); });
    if (!row) return Promise.resolve(unwrap([]));
    row.visible = false;
    saveDB();
    emit({ type: "danmaku_hidden", id: row.id });
    return Promise.resolve(unwrap([{ id: row.id, visible: false }]));
  }

  /* ---------------- 题目（8 方法之二） ---------------- */
  function publishQuestion(q) {
    if (!state.identity || state.identity.role !== "teacher") {
      return Promise.reject(new Error("仅教师可发布题目"));
    }
    var stem = trim(q.stem).slice(0, 500);
    if (!stem) return Promise.reject(new Error("题干不能为空"));
    var options = (q.options || []).map(function (o) { return trim(o).slice(0, 120); }).filter(Boolean);
    var row = {
      id: ++state.db.seq.questions, room: roomOf(), stem: stem, options: options,
      answer_index: parseInt(q.answer_index, 10) >= 0 ? parseInt(q.answer_index, 10) : 0,
      explanation: trim(q.explanation || "").slice(0, 500),
      slide_no: parseInt(q.slide_no, 10) || 0,
      tag: trim(q.tag || "随堂测"), difficulty: trim(q.difficulty || "中等"),
      published: true, created_at: now()
    };
    state.db.questions.push(row);
    saveDB();
    emit({ type: "question", row: row });
    return Promise.resolve(unwrap([{
      id: row.id, stem: row.stem, options: row.options,
      published: true, slide_no: row.slide_no, created_at: row.created_at
    }]));
  }
  function fetchQuestions(sinceId) {
    var n = parseInt(sinceId, 10) || 0;
    var rows = state.db.questions
      .filter(function (r) { return r.room === roomOf() && r.published && r.id > n; })
      .sort(function (a, b) { return a.id - b.id; })
      .map(function (r) {
        var isTeacher = state.identity && state.identity.role === "teacher";
        var obj = { id: r.id, room: r.room, stem: r.stem, options: r.options,
          published: r.published, slide_no: r.slide_no, tag: r.tag,
          difficulty: r.difficulty, created_at: r.created_at };
        if (isTeacher) obj.answer_index = r.answer_index;
        return obj;
      });
    return Promise.resolve(unwrap(rows));
  }
  function withdrawQuestion(id) {
    if (!state.identity || state.identity.role !== "teacher") {
      return Promise.reject(new Error("仅教师可撤回题目"));
    }
    var row = state.db.questions.find(function (r) { return r.id === parseInt(id, 10); });
    if (!row) return Promise.resolve(unwrap([]));
    row.published = false;
    saveDB();
    emit({ type: "question_withdrawn", id: row.id });
    return Promise.resolve(unwrap([{ id: row.id, published: false }]));
  }
  function getQuestionAnswerIndex(qid) {
    if (!state.identity || state.identity.role !== "teacher") {
      var err = new Error("列级权限不足：无法读取 answer_index");
      err.code = 42501;
      throw err;
    }
    var row = state.db.questions.find(function (r) { return r.id === parseInt(qid, 10); });
    return row ? row.answer_index : -1;
  }

  /* ---------------- 答卷（8 方法之三/四） ---------------- */
  function submitAnswer(questionId, choice) {
    assertReady();
    var qid = parseInt(questionId, 10);
    var idx = parseInt(choice, 10);
    if (!qid || idx < 0) return Promise.reject(new Error("作答无效"));
    var exists = state.db.answers.some(function (a) {
      return a.question_id === qid && a.display_name === state.identity.nickname;
    });
    if (exists) return Promise.reject(new Error("已作答，不能重复提交"));
    var row = { id: ++state.db.seq.answers, question_id: qid, room: roomOf(),
      display_name: state.identity.nickname, choice: idx, created_at: now() };
    state.db.answers.push(row);
    saveDB();
    emit({ type: "answer", row: row });
    return Promise.resolve(unwrap([row]));
  }
  function fetchAnswers(questionId) {
    if (!state.identity || state.identity.role !== "teacher") {
      var err = new Error("column cf_answers.choice: permission denied (42501)");
      err.code = 42501;
      return Promise.reject(err);
    }
    var rows = state.db.answers.filter(function (a) {
      return a.room === roomOf() && a.question_id === parseInt(questionId, 10);
    }).sort(function (a, b) { return a.id - b.id; });
    return Promise.resolve(unwrap(rows));
  }

  /* ---------------- 动态扩展能力 ---------------- */
  function addCheckin(sidMasked, nickname, status) {
    var exists = state.db.checkins.some(function (c) {
      return c.room === roomOf() && c.sid_masked === sidMasked;
    });
    if (exists) return { ok: false, reason: "已签到" };
    var row = { id: ++state.db.seq.checkins, room: roomOf(), sid_masked: sidMasked,
      nickname: nickname, status: status || "正常", note: "", checkin_at: now() };
    state.db.checkins.push(row);
    saveDB();
    emit({ type: "checkin", row: row });
    return { ok: true, row: row };
  }
  function addAudit(action, qid, actorMasked) {
    state.db.audit.push({ id: state.db.audit.length + 1, action: action,
      qid: qid || null, actor_masked: actorMasked || "teacher", created_at: now() });
    saveDB();
    emit({ type: "audit" });
  }
  function addRollcall(seed, rosterHash, pickedList) {
    var row = { seed: seed, roster_hash: rosterHash, picked_list: pickedList, created_at: now() };
    state.db.rollcalls.push(row);
    saveDB();
    return row;
  }
  function addMood(type) {
    var row = state.db.moods.find(function (m) { return m.type === type; });
    if (row) row.count++;
    else { row = { id: state.db.moods.length + 1, type: type, count: 1 }; state.db.moods.push(row); }
    saveDB();
    emit({ type: "mood", row: row });
    return row;
  }
  function votePoll(pollId, optionIdx) {
    var p = state.db.polls.find(function (x) { return x.id === parseInt(pollId, 10); });
    if (!p) return null;
    if (optionIdx >= 0 && optionIdx < p.votes.length) {
      p.votes[optionIdx]++;
      state.db.pollVotes.push({ poll_id: p.id, option: optionIdx, at: now() });
      saveDB();
      emit({ type: "poll", row: p });
    }
    return p;
  }
  function getPolls() { return state.db.polls; }

  /* 实时模拟课堂数据流：定时产生弹幕/点赞/签到/答题，让界面活起来 */
  function startSim(intervalMs) {
    if (state.simOn) return;
    state.simOn = true;
    var tick = 0;
    state.simTimer = setInterval(function () {
      tick++;
      var r = Math.random();
      if (r < 0.45) {
        var content = SEED_DANMAKU[Math.floor(Math.random() * SEED_DANMAKU.length)];
        var row = { id: ++state.db.seq.danmaku, room: roomOf(), content: content,
          nickname: CHAT_NICKS[Math.floor(Math.random() * CHAT_NICKS.length)],
          visible: true, created_at: now() };
        state.db.danmaku.push(row);
        emit({ type: "danmaku", row: row, sim: true });
      } else if (r < 0.7) {
        addMood(MOODS[Math.floor(Math.random() * MOODS.length)]);
      } else if (r < 0.85) {
        var s = SEED_STUDENTS[Math.floor(Math.random() * SEED_STUDENTS.length)];
        addCheckin(maskSid(s[0]), s[1], "正常");
      } else {
        var qs = state.db.questions.filter(function (q) { return q.published; });
        if (qs.length) {
          var q = qs[Math.floor(Math.random() * qs.length)];
          var name = CHAT_NICKS[Math.floor(Math.random() * CHAT_NICKS.length)];
          var dup = state.db.answers.some(function (a) {
            return a.question_id === q.id && a.display_name === name;
          });
          if (!dup) {
            var ans = { id: ++state.db.seq.answers, question_id: q.id, room: roomOf(),
              display_name: name, choice: Math.random() < 0.72 ? q.answer_index : Math.floor(Math.random() * q.options.length),
              created_at: now() };
            state.db.answers.push(ans);
            emit({ type: "answer", row: ans, sim: true });
          }
        }
      }
      if (tick % 6 === 0) saveDB();
    }, intervalMs || 2400);
  }
  function stopSim() {
    state.simOn = false;
    if (state.simTimer) { clearInterval(state.simTimer); state.simTimer = null; }
    saveDB();
  }
  function isSimOn() { return state.simOn; }

  /* ---------------- 轮询调度（与原实现一致） ---------------- */
  function poll(task, ms) {
    var timer = null, stopped = false;
    function run() { if (stopped) return; Promise.resolve().then(task).catch(function () {}); }
    run();
    timer = setInterval(run, ms || 2000);
    return function () { stopped = true; clearInterval(timer); };
  }

  function loadIdentity() {
    try {
      var raw = localStorage.getItem(ID_KEY);
      var obj = raw ? JSON.parse(raw) : null;
      return obj && obj.role && obj.nickname ? obj : null;
    } catch (e) { return null; }
  }
  function getIdentity() { return state.identity; }
  function setIdentity(role, room, nickname) {
    state.identity = { role: role, room: trim(room) || "ISAD", nickname: trim(nickname) || "同学" };
    try { localStorage.setItem(ID_KEY, JSON.stringify(state.identity)); } catch (e) {}
    return state.identity;
  }
  function clearIdentity() {
    state.identity = null;
    try { localStorage.removeItem(ID_KEY); } catch (e) {}
  }
  function roomOf() { return (state.identity && state.identity.room) || "ISAD"; }

  state.db = loadDB();
  state.identity = loadIdentity();

  window.ClassFlowCloud = {
    config: { defaultRoom: "ISAD", pollMs: 2000, mock: true },
    ready: function () { return Promise.resolve(true); },
    getIdentity: getIdentity, setIdentity: setIdentity, clearIdentity: clearIdentity,
    sendDanmaku: sendDanmaku, fetchDanmaku: fetchDanmaku, hideDanmaku: hideDanmaku,
    publishQuestion: publishQuestion, fetchQuestions: fetchQuestions,
    withdrawQuestion: withdrawQuestion, getQuestionAnswerIndex: getQuestionAnswerIndex,
    submitAnswer: submitAnswer, fetchAnswers: fetchAnswers,
    addCheckin: addCheckin, addAudit: addAudit, addRollcall: addRollcall,
    addMood: addMood, votePoll: votePoll, getPolls: getPolls,
    startSim: startSim, stopSim: stopSim, isSimOn: isSimOn,
    on: on, sha256: sha256, maskSid: maskSid,
    getDB: function () { return state.db; },
    resetDB: function () { state.db = seedDB(); saveDB(); emit({ type: "reset" }); },
    poll: poll
  };
})();
