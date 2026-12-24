/* ===========================================================
   ClassFlow Charts · 零依赖动态 SVG 图表
   提供：柱状图、环形图、雷达图、折线趋势、词云条
   =========================================================== */
(function () {
  "use strict";
  var PALETTE = ["#2563eb", "#7c3aed", "#0891b2", "#f59e0b", "#16a34a", "#ec4899", "#ef4444"];

  function esc(v) {
    return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  // 动态柱状图（支持动画过渡）
  function bar(container, labels, values, opts) {
    opts = opts || {};
    var max = Math.max.apply(null, values.concat([1]));
    var w = opts.width || 320, h = opts.height || 150;
    var pad = 26, gw = (w - pad * 2) / Math.max(labels.length, 1);
    var bw = Math.min(gw * 0.62, 44);
    var s = '<svg viewBox="0 0 ' + w + " " + h + '" class="chart-svg" role="img" aria-label="柱状图">';
    for (var g = 0; g <= 4; g++) {
      var gy = pad + (h - pad * 2) * g / 4;
      s += '<line x1="' + pad + '" y1="' + gy + '" x2="' + (w - pad / 2) + '" y2="' + gy +
        '" stroke="#e8eef8" stroke-width="1"/>';
    }
    labels.forEach(function (lb, i) {
      var bh = Math.max(2, (values[i] / max) * (h - pad * 2));
      var x = pad + i * gw + (gw - bw) / 2;
      var y = h - pad - bh;
      var color = PALETTE[i % PALETTE.length];
      s += '<rect class="chart-bar" x="' + x + '" y="' + y + '" width="' + bw + '" height="' + bh +
        '" rx="5" fill="' + color + '"><title>' + esc(lb) + ": " + values[i] + "</title></rect>";
      s += '<text x="' + (x + bw / 2) + '" y="' + (y - 5) + '" text-anchor="middle" font-size="11" font-weight="600" fill="#334155">' +
        values[i] + "</text>";
      s += '<text x="' + (x + bw / 2) + '" y="' + (h - 8) + '" text-anchor="middle" font-size="11" fill="#64748b">' +
        esc(lb) + "</text>";
    });
    s += "</svg>";
    container.innerHTML = s;
  }

  // 环形图（出勤率 / 正确率）
  function donut(container, percent, label, color) {
    percent = Math.max(0, Math.min(100, Math.round(percent)));
    color = color || "#2563eb";
    var r = 52, c = 2 * Math.PI * r;
    var off = c * (1 - percent / 100);
    var s = '<svg viewBox="0 0 140 140" class="donut-svg" role="img" aria-label="' + esc(label) + ' ' + percent + '%">';
    s += '<circle cx="70" cy="70" r="' + r + '" fill="none" stroke="#e8eef8" stroke-width="14"/>';
    s += '<circle class="donut-arc" cx="70" cy="70" r="' + r + '" fill="none" stroke="' + color +
      '" stroke-width="14" stroke-linecap="round" stroke-dasharray="' + c + '" stroke-dashoffset="' + off +
      '" transform="rotate(-90 70 70)"/>';
    s += '<text x="70" y="66" text-anchor="middle" font-size="26" font-weight="700" fill="#1f2738">' + percent + "%</text>";
    s += '<text x="70" y="88" text-anchor="middle" font-size="11" fill="#64748b">' + esc(label) + "</text>";
    s += "</svg>";
    container.innerHTML = s;
  }

  // 雷达图（学情画像：知识点掌握度）
  function radar(container, labels, values) {
    var n = labels.length, w = 260, h = 220, cx = w / 2, cy = h / 2 + 6, R = 76;
    function pt(i, ratio) {
      var a = -Math.PI / 2 + i * 2 * Math.PI / n;
      return [cx + Math.cos(a) * R * ratio, cy + Math.sin(a) * R * ratio];
    }
    var s = '<svg viewBox="0 0 ' + w + " " + h + '" class="chart-svg" role="img" aria-label="学情雷达图">';
    [0.25, 0.5, 0.75, 1].forEach(function (t) {
      var pts = [];
      for (var i = 0; i < n; i++) { var p = pt(i, t); pts.push(p[0] + "," + p[1]); }
      s += '<polygon points="' + pts.join(" ") + '" fill="none" stroke="#e2e9f5" stroke-width="1"/>';
    });
    for (var i = 0; i < n; i++) {
      var p = pt(i, 1);
      s += '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="#e2e9f5"/>';
      var lp = pt(i, 1.22);
      s += '<text x="' + lp[0] + '" y="' + lp[1] + '" text-anchor="middle" font-size="10" fill="#64748b">' + esc(labels[i]) + "</text>";
    }
    var vp = values.map(function (v, i) { var p = pt(i, Math.max(0.05, v / 100)); return p[0] + "," + p[1]; });
    s += '<polygon class="radar-area" points="' + vp.join(" ") + '" fill="rgba(37,99,235,.22)" stroke="#2563eb" stroke-width="2"/>';
    values.forEach(function (v, i) {
      var p = pt(i, Math.max(0.05, v / 100));
      s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3.5" fill="#2563eb"><title>' + esc(labels[i]) + ": " + v + "%</title></circle>";
    });
    s += "</svg>";
    container.innerHTML = s;
  }

  // 折线趋势（课堂活跃度）
  function line(container, values, labels) {
    var w = 320, h = 130, pad = 24;
    var max = Math.max.apply(null, values.concat([1]));
    var step = (w - pad * 2) / Math.max(values.length - 1, 1);
    var pts = values.map(function (v, i) {
      return [pad + i * step, h - pad - (v / max) * (h - pad * 2)];
    });
    var s = '<svg viewBox="0 0 ' + w + " " + h + '" class="chart-svg" role="img" aria-label="活跃度趋势">';
    s += '<defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="rgba(37,99,235,.28)"/><stop offset="100%" stop-color="rgba(37,99,235,0)"/></linearGradient></defs>';
    var path = pts.map(function (p, i) { return (i ? "L" : "M") + p[0].toFixed(1) + " " + p[1].toFixed(1); }).join(" ");
    s += '<path d="' + path + " L " + pts[pts.length - 1][0] + " " + (h - pad) + " L " + pts[0][0] +
      " " + (h - pad) + ' Z" fill="url(#areaGrad)"/>';
    s += '<path class="chart-line" d="' + path + '" fill="none" stroke="#2563eb" stroke-width="2.5" stroke-linecap="round"/>';
    pts.forEach(function (p, i) {
      s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3" fill="#fff" stroke="#2563eb" stroke-width="2"><title>' +
        (labels && labels[i] ? esc(labels[i]) : "") + ": " + values[i] + "</title></circle>";
    });
    s += "</svg>";
    container.innerHTML = s;
  }

  window.ClassFlowCharts = { bar: bar, donut: donut, radar: radar, line: line, palette: PALETTE };
})();
