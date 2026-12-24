/* ClassFlow 雨课堂式平台 · 自动化测试脚本（动态版）
   运行：node test/run-tests.js
   最小 DOM/localStorage 桩加载 cloud-mock.js / charts.js / app.js，实测 A1/A3/A4/A5 与动态能力。 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const store = {};
const localStorage = {
  getItem: k => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: k => { delete store[k]; }
};
const elements = {};
function el(id) {
  if (!elements[id]) {
    elements[id] = {
      id, value: "", textContent: "", innerHTML: "", hidden: false, disabled: false,
      className: "", classList: { add(){}, remove(){}, toggle(){} },
      onclick: null, onkeydown: null, style: {}, offsetWidth: 1,
      querySelectorAll: () => [], setAttribute(){}, appendChild(){}, removeChild(){}, focus(){}
    };
  }
  return elements[id];
}
const ctx = {
  console, localStorage, sessionStorage: localStorage,
  setTimeout, clearTimeout, setInterval, clearInterval,
  Date, Math, JSON, Promise, TextEncoder, Uint8Array, Uint32Array,
  crypto: {
    subtle: { digest: (alg, data) => Promise.resolve(
      require("crypto").createHash("sha256").update(Buffer.from(data)).digest()
    ) },
    getRandomValues: arr => { arr[0] = Math.floor(Math.random()*1e9); return arr; }
  },
  document: {
    getElementById: el, createElement: () => ({ style:{}, click(){}, setAttribute(){} }),
    body: { appendChild(){}, removeChild(){}, className:"" },
    querySelectorAll: () => [], addEventListener(){}, hidden:false
  },
  URL: { createObjectURL: () => "blob:mock", revokeObjectURL(){} }, Blob: function(){}
};
ctx.window = ctx;
vm.createContext(ctx);
const root = path.resolve(__dirname, "..");
["cloud-mock.js", "charts.js", "app.js"].forEach(f => {
  vm.runInContext(fs.readFileSync(path.join(root, f), "utf8"), ctx, { filename: f });
});

const C = ctx.window.ClassFlowCloud;
const A = ctx.window.ClassFlowApp;
const CH = ctx.window.ClassFlowCharts;
let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log("PASS  " + name + (detail ? "  -> " + detail : "")); }
  else { fail++; console.log("FAIL  " + name + (detail ? "  -> " + detail : "")); }
}

(async () => {
  console.log("=== ClassFlow 雨课堂式平台 · 自动化测试 ===");
  // 示例种子
  const db0 = C.getDB();
  check("示例课堂种子：名单 16 人", db0.roster && db0.roster.length === 16, db0.roster && db0.roster.length + " 人");
  check("示例课堂种子：题库 6 题", db0.questions.length === 6, db0.questions.length + " 题");
  check("示例课堂种子：弹幕/答卷已有内容", db0.danmaku.length >= 10 && db0.answers.length >= 50,
    "弹幕 " + db0.danmaku.length + " / 答卷 " + db0.answers.length);

  // A1 名单健壮性
  const parsed = A.parseRosterText("学号,姓名,专业\n2503408001,张三,信息资源管理\n2503408002,李四,\n2503408001,重复,档案学\n123,非法,情报学");
  const res = A.validateRoster(parsed);
  check("A1 重复学号与非法格式被拦截", res.issues.length === 2,
    "成功 " + res.valid.length + " / 跳过 " + res.issues.length);
  check("A1 专业缺省填「未填写」", res.valid.every(s => s.专业 === "未填写" || s.专业));
  check("A1 issue 含行号", res.issues.every(i => i.line >= 2),
    res.issues.map(i => "行" + i.line + " " + i.reason).join("; "));

  // A3 教师身份
  const code = "482913", salt = "testsalt";
  const hash = require("crypto").createHash("sha256").update(code + salt).digest("hex");
  A.getState().classroom = { code, salt, teacherHash: hash };
  check("A3 正确课堂码通过哈希校验", await A.checkTeacherCode(code) === true);
  check("A3 错误课堂码被拒", await A.checkTeacherCode("000000") === false);
  check("A3 源码不含明文口令", !fs.readFileSync(path.join(root, "app.js"), "utf8").includes("isad-teacher-2026"));

  // 8 云端方法同形
  C.setIdentity("teacher", "T1", "教师");
  const pq = await C.publishQuestion({ stem:"测试题", options:["A","B","C","D"], answer_index:0, slide_no:3 });
  check("发布题目并拉取", pq.length === 1 && pq[0].stem === "测试题");
  const d1 = await C.sendDanmaku("测试弹幕"), d2 = await C.sendDanmaku("测试弹幕2");
  check("弹幕按 id 递增（可去重）", d2[0].id > d1[0].id, "id=" + d1[0].id + "," + d2[0].id);
  await C.hideDanmaku(d1[0].id);
  check("隐藏弹幕生效", (await C.fetchDanmaku(0)).some(r => r.visible === false));

  // A4 统计与防重复
  C.setIdentity("student", "T1", "测试同学");
  await C.submitAnswer(pq[0].id, 0);
  let dup = "no-error";
  try { await C.submitAnswer(pq[0].id, 1); } catch (e) { dup = e.message; }
  check("A4 防重复作答", dup.indexOf("已作答") > -1, dup);
  let rls = "no-error";
  try { await C.fetchAnswers(pq[0].id); } catch (e) { rls = "code=" + e.code; }
  check("鉴权点A 学生读答卷报 42501", rls === "code=42501", rls);
  C.setIdentity("teacher", "T1", "教师");
  check("A4 教师可拉取答卷", (await C.fetchAnswers(pq[0].id)).length === 1);

  // 动态能力：点赞 / 投票 / 模拟引擎 / 图表
  const before = C.getDB().moods.reduce((a,m)=>a+m.count,0);
  C.addMood("👍");
  check("动态点赞计数增加", C.getDB().moods.reduce((a,m)=>a+m.count,0) === before + 1);
  const p0 = C.getPolls()[0].votes[0];
  C.votePoll(1, 0);
  check("动态投票计数增加", C.getPolls()[0].votes[0] === p0 + 1);
  C.startSim(100000);
  check("模拟课堂引擎可启动", C.isSimOn() === true);
  C.stopSim();
  check("模拟课堂引擎可停止", C.isSimOn() === false);
  const svgHost = el("chartBars");
  CH.bar(svgHost, ["A","B"], [3,7]);
  check("动态柱状图渲染 SVG", svgHost.innerHTML.indexOf("<svg") > -1);
  const donutHost = el("chartAttend");
  CH.donut(donutHost, 66, "出勤率");
  check("动态环形图渲染 SVG", donutHost.innerHTML.indexOf("66%") > -1);

  // 可复现点名与脱敏
  const s1 = A.xorshift32("ISAD-2026-W15")(), s2 = A.xorshift32("ISAD-2026-W15")();
  check("可复现随机点名", s1 === s2, s1.toFixed(6));
  check("学号脱敏", A.maskSid("2503408001") === "****8001", A.maskSid("2503408001"));

  console.log("=== 结果: " + pass + " passed, " + fail + " failed ===");
  process.exit(fail ? 1 : 0);
})();
