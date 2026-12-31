(function () {
  "use strict";

  // Phosphor icon paths (inline SVG, matches website/index.html pattern)
  const PH = {
    star: "M234.29,114.85l-45,38.83L203,211.75a16.4,16.4,0,0,1-24.5,17.82L128,198.49,77.47,229.57A16.4,16.4,0,0,1,53,211.75l13.76-58.07-45-38.83A16.46,16.46,0,0,1,31.08,86l59-4.76,22.76-55.08a16.36,16.36,0,0,1,30.27,0l22.75,55.08,59,4.76a16.46,16.46,0,0,1,9.37,28.86Z",
    lightning: "M215.79,118.17a8,8,0,0,0-5-5.66L153.18,90.9l14.66-73.33a8,8,0,0,0-13.69-7l-112,120a8,8,0,0,0,3,13l57.63,21.61L88.16,238.43a8,8,0,0,0,13.69,7l112-120A8,8,0,0,0,215.79,118.17ZM109.37,214l10.47-52.38a8,8,0,0,0-5-9.06L62,132.71l84.62-90.66L136.16,94.43a8,8,0,0,0,5,9.06l52.8,19.8Z",
    sparkle: "M197.58,129.06,146,110l-19-51.62a15.92,15.92,0,0,0-29.88,0L78,110l-51.62,19a15.92,15.92,0,0,0,0,29.88L78,178l19,51.62a15.92,15.92,0,0,0,29.88,0L146,178l51.62-19a15.92,15.92,0,0,0,0-29.88ZM137,164.22a8,8,0,0,0-4.74,4.74L112,223.85,91.78,169A8,8,0,0,0,87,164.22L32.15,144,87,123.78A8,8,0,0,0,91.78,119L112,64.15,132.22,119a8,8,0,0,0,4.74,4.74L191.85,144ZM144,40a8,8,0,0,1,8-8h16V16a8,8,0,0,1,16,0V32h16a8,8,0,0,1,0,16H184V64a8,8,0,0,1-16,0V48H152A8,8,0,0,1,144,40ZM248,88a8,8,0,0,1-8,8h-8v8a8,8,0,0,1-16,0V96h-8a8,8,0,0,1,0-16h8V72a8,8,0,0,1,16,0v8h8A8,8,0,0,1,248,88Z",
    check: "M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z",
    caretUpDown: "M181.66,170.34a8,8,0,0,1,0,11.32l-48,48a8,8,0,0,1-11.32,0l-48-48a8,8,0,0,1,11.32-11.32L128,212.69l42.34-42.35A8,8,0,0,1,181.66,170.34Zm-96-84.68L128,43.31l42.34,42.35a8,8,0,0,0,11.32-11.32l-48-48a8,8,0,0,0-11.32,0l-48,48A8,8,0,0,0,85.66,85.66Z",
    caretUp: "M213.66,165.66a8,8,0,0,1-11.32,0L128,91.31,53.66,165.66a8,8,0,0,1-11.32-11.32l80-80a8,8,0,0,1,11.32,0l80,80A8,8,0,0,1,213.66,165.66Z",
    caretDown: "M213.66,101.66l-80,80a8,8,0,0,1-11.32,0l-80-80A8,8,0,0,1,53.66,90.34L128,164.69l74.34-74.35a8,8,0,0,1,11.32,11.32Z",
    arrowUpRight: "M200,64V168a8,8,0,0,1-16,0V83.31L69.66,197.66a8,8,0,0,1-11.32-11.32L172.69,72H88a8,8,0,0,1,0-16H192A8,8,0,0,1,200,64Z"
  };

  function phIcon(name, size = 14) {
    const d = PH[name];
    if (!d) return "";
    return `<svg class="ph-icon" width="${size}" height="${size}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
  }

  function stripTierMarks(name) {
    return String(name || "").replace(/[★✦]/g, "").replace(/\s{2,}/g, " ").trim();
  }

  function formatTierLabelHtml(name) {
    return stripTierMarks(name);
  }

  // Full-corpus scorecard (N=1,050)
  const benchmarkData = [
    {
      id: "Normal",
      tier: "Normal Proofread (LT Only)",
      shortName: "Normal (Rules)",
      color: "var(--color-normal)",
      hex: "#1F6C9F",
      score: { f05: 61.88, prec: 100.0, rec: 24.51, latency: 31.2, jfleg: "215/668", bea: "74/511", cleanFpr: 0.0 },
      params: "0B (Deterministic Rules)",
      desc: "Deterministic rule-based grammar engine. Instant keystroke response (~31 ms) with zero clean false alarms on the full suite."
    },
    {
      id: "Light",
      tier: "Light Tier (MiniCPM 1B Hybrid)",
      shortName: "Light (1B)",
      color: "var(--color-light)",
      hex: "#D97706",
      score: { f05: 61.67, prec: 89.07, rec: 27.65, latency: 352.4, jfleg: "232/668", bea: "94/511", cleanFpr: 11.4 },
      params: "1.0B (Q8_0 Quant)",
      desc: "Ultra-compact local LLM hybrid. Full-corpus F₀.₅ 61.67 does not beat Normal on this suite; built for low-memory edge devices."
    },
    {
      id: "Standard",
      tier: "Standard Tier (Qwen3.5 4B Hybrid)",
      shortName: "Standard (4B)",
      color: "var(--color-standard)",
      hex: "#059669",
      score: { f05: 74.59, prec: 90.0, rec: 44.27, latency: 233.4, jfleg: "350/668", bea: "172/511", cleanFpr: 16.6 },
      params: "4.0B (Q4_K_M Quant)",
      desc: "Local hybrid tier with F₀.₅ 74.59 on this corpus and ~233 ms sequential inference latency."
    },
    {
      id: "Quality",
      tier: "Quality Tier (Qwen3.8 27B Hybrid)",
      shortName: "Quality (27B)",
      color: "var(--color-quality)",
      hex: "#7C3AED",
      score: { f05: 82.86, prec: 97.6, rec: 51.65, latency: 3784.1, jfleg: "395/668", bea: "214/511", cleanFpr: 4.3 },
      params: "27B (Q4_K_M Quant)",
      desc: "Highest Lexicon F₀.₅ on this suite (82.86) with 51.65% recall and 4.3% clean FPR, fully offline."
    },
    {
      id: "Grammarly",
      tier: "Grammarly (Free Docs Grammar Checker)",
      shortName: "Grammarly (Free)",
      color: "#0D9488",
      hex: "#0D9488",
      score: { f05: 73.35, prec: 86.71, rec: 45.38, latency: 750.0, jfleg: "290/668", bea: "245/511", cleanFpr: 23.4 },
      params: "Cloud Docs (Free)",
      desc: "Public Free Docs interface only (unlocked Accept; Pro cards dismissed). F₀.₅ 73.35 on this suite. Live grammar-check probe ~750 ms to first underlines (~0.6–1.0s). Not a Pro measurement."
    },
    {
      id: "QuillBot",
      tier: "QuillBot (Free Web Grammar Checker)",
      shortName: "QuillBot (Free)",
      color: "#0284C7",
      hex: "#0284C7",
      score: { f05: 66.11, prec: 84.84, rec: 35.11, latency: 950.0, jfleg: "259/668", bea: "155/511", cleanFpr: 21.1 },
      params: "Cloud Server API",
      desc: "Public Free web grammar checker (Accept-all). F₀.₅ 66.11 on this suite. Live grammar-check probe ~950 ms to first underlines (~0.8–1.2s). Not a paid-plan measurement."
    }
  ];

  let currentBarMetric = "f05";
  let currentParetoMetric = "f05";
  let currentParetoMode = "all";
  let showFrontierEnvelope = true;
  let activeTierSelection = null;

  const tooltip = document.getElementById("chart-tooltip");

  function showTooltip(e, html) {
    tooltip.innerHTML = html;
    tooltip.style.opacity = "1";
    tooltip.style.transform = "scale(1)";
    moveTooltip(e);
  }

  function moveTooltip(e) {
    const pad = 16;
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    if (x + 300 > window.innerWidth) x = e.clientX - 310;
    if (y + 190 > window.innerHeight) y = e.clientY - 200;
    tooltip.style.left = `${Math.max(10, x)}px`;
    tooltip.style.top = `${Math.max(10, y)}px`;
  }

  function hideTooltip() {
    tooltip.style.opacity = "0";
    tooltip.style.transform = "scale(0.96)";
  }

  window.addEventListener("mousemove", (e) => {
    if (tooltip.style.opacity === "1") moveTooltip(e);
  });

  // --- RENDER BAR CHART ---
  function renderBarChart() {
    const svg = document.getElementById("bar-chart-svg");
    const width = 540;
    const height = 330;
    const margin = { top: 32, right: 20, bottom: 42, left: 45 };
    const chartW = width - margin.left - margin.right;
    const chartH = height - margin.top - margin.bottom;

    const groupWidth = chartW / benchmarkData.length;
    const barWidth = 36;

    let svgHtml = ``;

    for (let pct = 0; pct <= 100; pct += 25) {
      const y = margin.top + chartH - (pct / 100) * chartH;
      svgHtml += `
        <line x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" stroke="rgba(0,0,0,0.06)" stroke-dasharray="3,3"/>
        <text x="${margin.left - 8}" y="${y + 4}" fill="#8A8A87" font-size="10.5" text-anchor="end" font-family="'JetBrains Mono', monospace">${pct}%</text>
      `;
    }

    benchmarkData.forEach((d, i) => {
      const isDimmed = activeTierSelection && activeTierSelection !== d.id;
      const groupOpacity = isDimmed ? 0.2 : 1.0;

      const cx = margin.left + i * groupWidth + groupWidth / 2;
      const val = currentBarMetric === "f05" ? d.score.f05 : currentBarMetric === "precision" ? d.score.prec : d.score.rec;
      const h = Math.max(2, (val / 100) * chartH);
      const y = margin.top + chartH - h;
      const x = cx - barWidth / 2;

      svgHtml += `<g opacity="${groupOpacity}" data-tier="${d.id}" style="transition: opacity 0.25s ease;">`;
      svgHtml += `
        <rect x="${x}" y="${y}" width="${barWidth}" height="${h}" rx="3" fill="${d.hex}"
              data-bar-tier="${d.id}"
              style="cursor:pointer;"/>
        <text x="${cx}" y="${y - 5}" fill="${d.hex}" font-size="10" font-weight="600" text-anchor="middle" font-family="'JetBrains Mono', monospace">${val.toFixed(0)}</text>
        <text x="${cx}" y="${height - margin.bottom + 16}" fill="#111111" font-size="11" font-weight="600" text-anchor="middle" font-family="'Geist', sans-serif">${d.id}</text>
        <text x="${cx}" y="${height - margin.bottom + 29}" fill="#8A8A87" font-size="9" text-anchor="middle" font-family="'JetBrains Mono', monospace">${d.params.split(' ')[0]}</text>
      `;
      svgHtml += `</g>`;
    });

    svg.innerHTML = svgHtml;
  }

  function showBarTooltip(e, tier, val, jfleg, bea, cleanFpr, latency) {
    const metricName = currentBarMetric === "f05" ? "F₀.₅ Score" : currentBarMetric === "precision" ? "Precision" : "Recall";
    const latencyLabel = latency === "Cloud" || latency == null || latency === "null"
      ? "Cloud (not timed)"
      : `${latency} ms`;
    const html = `
      <div class="tt-title"><span style="width: 8px; height: 8px; border-radius: 50%; background: #111827; display: inline-block;"></span> ${tier}</div>
      <div class="tt-row"><span>Corpus:</span><span class="tt-val">N=1,050</span></div>
      <div class="tt-row"><span>${metricName}:</span><span class="tt-val" style="color: #059669;">${val.toFixed(2)}%</span></div>
      <div class="tt-row"><span>JFLEG (Fluency):</span><span class="tt-val">${jfleg}</span></div>
      <div class="tt-row"><span>BEA (Grammar):</span><span class="tt-val">${bea}</span></div>
      <div class="tt-row"><span>Clean False Alarms:</span><span class="tt-val">${cleanFpr}%</span></div>
      <div class="tt-row"><span>Inference Latency:</span><span class="tt-val">${latencyLabel}</span></div>
    `;
    showTooltip(e, html);
  }

  // --- RENDER PARETO FRONTIER ---
  function renderParetoChart() {
    const svg = document.getElementById("pareto-chart-svg");
    const width = 580;
    const height = 330;
    const margin = { top: 25, right: 35, bottom: 42, left: 45 };
    const chartW = width - margin.left - margin.right;
    const chartH = height - margin.top - margin.bottom;

    const logMax = 4.0; // 10,000ms
    const logMin = 1.0; // 10ms

    function getX(latencyMs) {
      const clampLat = Math.max(10, Math.min(10000, latencyMs));
      const logVal = Math.log10(clampLat);
      const ratio = (logMax - logVal) / (logMax - logMin);
      return margin.left + ratio * chartW;
    }

    function getY(score) {
      const clampScore = Math.max(0, Math.min(100, score));
      return margin.top + chartH - (clampScore / 100) * chartH;
    }

    let svgHtml = ``;

    // Horizontal Grid Lines
    for (let pct = 0; pct <= 100; pct += 25) {
      const y = getY(pct);
      svgHtml += `
        <line x1="${margin.left}" y1="${y}" x2="${width - margin.right}" y2="${y}" stroke="rgba(0,0,0,0.06)" stroke-dasharray="3,3"/>
        <text x="${margin.left - 8}" y="${y + 4}" fill="#8A8A87" font-size="10.5" text-anchor="end" font-family="'JetBrains Mono', monospace">${pct}%</text>
      `;
    }

    // Vertical Grid Lines (Inverted Latency)
    const latTicks = [
      { val: 10000, label: "10s" },
      { val: 1000, label: "1s" },
      { val: 100, label: "100ms" },
      { val: 10, label: "10ms" }
    ];

    latTicks.forEach(t => {
      const x = getX(t.val);
      svgHtml += `
        <line x1="${x}" y1="${margin.top}" x2="${x}" y2="${height - margin.bottom}" stroke="rgba(0,0,0,0.06)" stroke-dasharray="3,3"/>
        <text x="${x}" y="${height - margin.bottom + 16}" fill="#8A8A87" font-size="10.5" text-anchor="middle" font-family="'JetBrains Mono', monospace">${t.label}</text>
      `;
    });

    // Axis Labels
    svgHtml += `
      <text x="${width - margin.right}" y="${height - margin.bottom + 32}" fill="#2E6835" font-size="10" font-weight="600" text-anchor="end" font-family="'Geist', sans-serif">Inference Latency (Faster --&gt;)</text>
      <text x="${margin.left}" y="${margin.top - 8}" fill="#636360" font-size="10.5" font-weight="600" font-family="'Geist', sans-serif">F₀.₅ Score (%)</text>
    `;

    // Pareto Frontier Envelope Curve
    if (showFrontierEnvelope) {
      const pQuality = benchmarkData.find(d => d.id === "Quality");
      const pStandard = benchmarkData.find(d => d.id === "Standard");
      const pNormal = benchmarkData.find(d => d.id === "Normal");

      const qX = getX(pQuality.score.latency);
      const qY = getY(pQuality.score.f05);
      const sX = getX(pStandard.score.latency);
      const sY = getY(pStandard.score.f05);
      const nX = getX(pNormal.score.latency);
      const nY = getY(pNormal.score.f05);

      // Shaded feasible region under the frontier curve
      const areaPath = `M ${qX} ${height - margin.bottom} L ${qX} ${qY} Q ${(qX + sX) / 2} ${qY - 4}, ${sX} ${sY} Q ${(sX + nX) / 2} ${sY + 8}, ${nX} ${nY} L ${nX} ${height - margin.bottom} Z`;
      svgHtml += `<path d="${areaPath}" fill="#EDF3EC" opacity="0.65" />`;

      // Frontier boundary line
      const linePath = `M ${qX} ${qY} Q ${(qX + sX) / 2} ${qY - 4}, ${sX} ${sY} Q ${(sX + nX) / 2} ${sY + 8}, ${nX} ${nY}`;
      svgHtml += `
        <path d="${linePath}" fill="none" stroke="#2E6835" stroke-width="2.2" opacity="0.9" />
      `;
    }

    // Nodes: full-corpus F₀.₅ vs latency (skip engines without timed latency)
    benchmarkData.forEach(d => {
      const latency = d.score.latency;
      if (latency == null || !Number.isFinite(latency)) return;

      const isSelected = activeTierSelection === d.id;
      const isDimmed = activeTierSelection && !isSelected;
      const tierOpacity = isDimmed ? 0.18 : 1.0;

      const score = d.score.f05;
      const x = getX(latency);
      const y = getY(score);

      svgHtml += `<g opacity="${tierOpacity}" data-tier="${d.id}" style="transition: opacity 0.25s ease;">`;

      svgHtml += `
        <circle cx="${x}" cy="${y}" r="${isSelected ? 9 : 7}" fill="${d.hex}" stroke="#FFFFFF" stroke-width="2.2"
                data-pareto-tier="${d.id}" data-x="${x}" data-y="${y}"
                style="cursor:pointer; filter: drop-shadow(0 2px 5px rgba(0,0,0,0.18));"/>
      `;

      // Explicit non-overlapping label placement with subtle leader lines
      const placements = {
        Quality:   { dx: -12, dy: -6,  anchor: "end" },
        Standard:  { dx: 12,  dy: -24, anchor: "start" },
        Grammarly: { dx: -8,  dy: -48, anchor: "end" },
        QuillBot:  { dx: -18, dy: 28,  anchor: "end" },
        Light:     { dx: 14,  dy: 32,  anchor: "start" },
        Normal:    { dx: -4,  dy: 28,  anchor: "end" }
      };
      const pl = placements[d.id] || { dx: 12, dy: -6, anchor: "start" };
      const lx = x + pl.dx;
      const ly = y + pl.dy;
      const dist = Math.hypot(pl.dx, pl.dy);
      if (dist > 16) {
        svgHtml += `<line x1="${x}" y1="${y}" x2="${lx + (pl.anchor === "end" ? 3 : -3)}" y2="${ly + 2}" stroke="${d.hex}" stroke-width="1" opacity="0.45" />`;
      }
      svgHtml += `
        <text x="${lx}" y="${ly}" fill="${d.hex}" font-size="11" font-weight="700" text-anchor="${pl.anchor}" font-family="'Geist', sans-serif">
          ${d.id}
        </text>
        <text x="${lx}" y="${ly + 12}" fill="#50504D" font-size="9.5" text-anchor="${pl.anchor}" font-family="'JetBrains Mono', monospace">
          ${score.toFixed(1)}% (${latency.toFixed(0)}ms)
        </text>
      `;

      svgHtml += `</g>`;
    });

    // Crosshairs placeholder layer
    svgHtml += `<g id="crosshair-layer"></g>`;

    svg.innerHTML = svgHtml;
  }

  function showParetoCrosshairs(x, y, latency, score) {
    const layer = document.getElementById("crosshair-layer");
    if (!layer) return;
    const height = 330;
    const margin = { bottom: 42, left: 45 };

    layer.innerHTML = `
      <line x1="${margin.left}" y1="${y}" x2="${x}" y2="${y}" stroke="#111111" stroke-dasharray="2,2" stroke-width="1.2" opacity="0.35"/>
      <line x1="${x}" y1="${y}" x2="${x}" y2="${height - margin.bottom}" stroke="#111111" stroke-dasharray="2,2" stroke-width="1.2" opacity="0.35"/>
      <rect x="${margin.left - 42}" y="${y - 9}" width="38" height="18" rx="4" fill="#111111"/>
      <text x="${margin.left - 23}" y="${y + 4}" fill="#FFFFFF" font-size="9" font-weight="600" text-anchor="middle" font-family="'JetBrains Mono', monospace">${score.toFixed(0)}%</text>
      
      <rect x="${x - 26}" y="${height - margin.bottom + 4}" width="52" height="18" rx="4" fill="#111111"/>
      <text x="${x}" y="${height - margin.bottom + 16}" fill="#FFFFFF" font-size="9" font-weight="600" text-anchor="middle" font-family="'JetBrains Mono', monospace">${latency.toFixed(0)}ms</text>
    `;
  }

  function hideParetoCrosshairs() {
    const layer = document.getElementById("crosshair-layer");
    if (layer) layer.innerHTML = "";
  }

  function showParetoTooltip(e, tier, score, latency, prec, rec, params, desc) {
    const html = `
      <div class="tt-title"><span style="width: 8px; height: 8px; border-radius: 50%; background: #059669; display: inline-block;"></span> ${tier}</div>
      <div class="tt-row"><span>Corpus:</span><span class="tt-val">N=1,050</span></div>
      <div class="tt-row"><span>F₀.₅:</span><span class="tt-val" style="color: #2E6835; font-weight: 700;">${score.toFixed(2)}%</span></div>
      <div class="tt-row"><span>Inference Latency:</span><span class="tt-val">${latency.toFixed(1)} ms</span></div>
      <div class="tt-row"><span>Precision:</span><span class="tt-val">${prec.toFixed(1)}%</span></div>
      <div class="tt-row"><span>Recall:</span><span class="tt-val">${rec.toFixed(1)}%</span></div>
      <div class="tt-row"><span>Model Parameters:</span><span class="tt-val">${params}</span></div>
      <div style="margin-top: 8px; padding-top: 6px; border-top: 1px solid rgba(0,0,0,0.08); font-size: 0.76rem; color: #636360; line-height: 1.35;">
        ${desc}
      </div>
    `;
    showTooltip(e, html);
  }

  // --- SELECTION & CONTROLLERS ---
  function selectTier(tierId) {
    if (activeTierSelection === tierId) {
      activeTierSelection = null;
    } else {
      activeTierSelection = tierId;
    }

    updateTableHighlight();
    updateLegendHighlight();
    renderBarChart();
    renderParetoChart();
  }
  // Full-corpus rows (one definitive score per engine)
  const matrixTableData = [
    { id: 1, tier: "Normal", tierName: "Normal Proofread (LT Only)", color: "#1F6C9F", runType: "mean", runLabel: "Full Corpus", sentences: 1050, expected: 1179, correct: 289, fp: 0, prec: 100.00, rec: 24.51, f05: 61.88, cleanFpr: 0, cleanFprDisplay: "0% (0/350)", latency: 31.2, jfleg: "215 / 668 (32.2%)", jflegVal: 215 / 668, bea: "74 / 511 (14.5%)", beaVal: 74 / 511 },
    { id: 2, tier: "Light", tierName: "Light Tier (MiniCPM 1B Hybrid)", color: "#D97706", runType: "mean", runLabel: "Full Corpus", sentences: 1050, expected: 1179, correct: 326, fp: 40, prec: 89.07, rec: 27.65, f05: 61.67, cleanFpr: 11.4, cleanFprDisplay: "11.4% (40/350)", latency: 352.4, jfleg: "232 / 668 (34.7%)", jflegVal: 232 / 668, bea: "94 / 511 (18.4%)", beaVal: 94 / 511 },
    { id: 3, tier: "Standard", tierName: "Standard Tier (Qwen3.5 4B)", color: "#059669", runType: "mean", runLabel: "Full Corpus", sentences: 1050, expected: 1179, correct: 522, fp: 58, prec: 90.00, rec: 44.27, f05: 74.59, cleanFpr: 16.6, cleanFprDisplay: "16.6% (58/350)", latency: 233.4, jfleg: "350 / 668 (52.4%)", jflegVal: 350 / 668, bea: "172 / 511 (33.7%)", beaVal: 172 / 511 },
    { id: 4, tier: "Quality", tierName: "Quality Tier (Qwen3.8 27B)", color: "#7C3AED", runType: "mean", runLabel: "Full Corpus", sentences: 1050, expected: 1179, correct: 609, fp: 15, prec: 97.60, rec: 51.65, f05: 82.86, cleanFpr: 4.3, cleanFprDisplay: "4.3% (15/350)", latency: 3784.1, jfleg: "395 / 668 (59.1%)", jflegVal: 395 / 668, bea: "214 / 511 (41.9%)", beaVal: 214 / 511 },
    { id: 5, tier: "Grammarly", tierName: "Grammarly (Free Docs)", color: "#0D9488", runType: "mean", runLabel: "Full Corpus", sentences: 1050, expected: 1179, correct: 535, fp: 82, prec: 86.71, rec: 45.38, f05: 73.35, cleanFpr: 23.4, cleanFprDisplay: "23.4% (82/350)", latency: 750.0, jfleg: "290 / 668 (43.4%)", jflegVal: 290 / 668, bea: "245 / 511 (47.9%)", beaVal: 245 / 511 },
    { id: 6, tier: "QuillBot", tierName: "QuillBot (Free Web)", color: "#0284C7", runType: "mean", runLabel: "Full Corpus", sentences: 1050, expected: 1179, correct: 414, fp: 74, prec: 84.84, rec: 35.11, f05: 66.11, cleanFpr: 21.1, cleanFprDisplay: "21.1% (74/350)", latency: 950.0, jfleg: "259 / 668 (38.8%)", jflegVal: 259 / 668, bea: "155 / 511 (30.3%)", beaVal: 155 / 511 }
  ];

  let currentTableViewMode = "leaderboard"; // "leaderboard" | "matrix"
  let currentTableFilter = "all"; // "all" | "mean" | "runs"
  let currentTableSort = { col: null, dir: "desc" };
  const tierMetadata = {
    Quality: {
      rank: 1,
      shortName: "Quality (27B)",
      name: "Quality Tier",
      modelSubtitle: "Qwen3.8 27B · UD-Q4_K_M",
      accent: "#7C3AED",
      notes: "Highest Lexicon F₀.₅ (82.86) and recall (51.7%) on this suite; 4.3% clean FPR; offline."
    },
    Standard: {
      rank: 2,
      shortName: "Standard (4B)",
      name: "Standard Tier",
      modelSubtitle: "Qwen3.5 4B · Q4_K_M",
      accent: "#059669",
      notes: "Strong local speed/quality balance on this suite (~233 ms sequential inference)."
    },
    Grammarly: {
      rank: 3,
      shortName: "Grammarly (Free)",
      name: "Grammarly Free",
      modelSubtitle: "Cloud Docs · Free only",
      accent: "#0D9488",
      notes: "Public Free Docs only (Pro dismissed). F₀.₅ 73.35 on this suite; clean FPR 23.4%. Probe latency ~750 ms."
    },
    QuillBot: {
      rank: 4,
      shortName: "QuillBot (Free)",
      name: "QuillBot Free",
      modelSubtitle: "Cloud Web · Free only",
      accent: "#0284C7",
      notes: "Public Free Accept-all only. F₀.₅ 66.11 on this suite; clean FPR 21.1%. Probe latency ~950 ms."
    },
    Normal: {
      rank: 5,
      shortName: "Normal (LT)",
      name: "Normal Proofread",
      modelSubtitle: "LanguageTool · Rule-Based",
      accent: "#1F6C9F",
      notes: "Instant rule-based baseline (~31 ms), zero clean FPR, no GPU."
    },
    Light: {
      rank: 6,
      shortName: "Light (1B)",
      name: "Light Tier",
      modelSubtitle: "MiniCPM5 1B · Q8_0",
      accent: "#D97706",
      notes: "Compact edge model; full-corpus score does not beat Normal."
    }
  };

  function renderScoreBar(f05, color) {
    const fillPct = Math.min(100, Math.max(0, f05));
    return `
      <div class="score-bar-wrapper">
        <div class="score-bar-container" title="F₀.₅: ${f05.toFixed(2)}% on N=1,050">
          <div class="score-bar-fill" style="width: ${fillPct.toFixed(1)}%; background: ${color};"></div>
        </div>
        <div class="score-bar-text">
          <span style="color: ${color};">${f05.toFixed(2)}%</span>
        </div>
      </div>
    `;
  }

  function toggleDrawer() { /* seed drawers retired for full-corpus scorecard */ }
  function toggleAllDrawers() { /* no-op */ }

  function setTableViewMode(mode) {
    currentTableViewMode = mode;
    document.querySelectorAll("#table-view-ctrl .segment-btn").forEach(b => {
      if (b.getAttribute("data-view") === mode) b.classList.add("active");
      else b.classList.remove("active");
    });

    const scrollHint = document.getElementById("matrix-scroll-hint");
    const titleEm = document.getElementById("table-title-em");
    const descP = document.getElementById("table-desc-p");
    const matrixTable = document.getElementById("matrix-table");

    if (mode === "leaderboard") {
      if (matrixTable) matrixTable.classList.add("is-leaderboard");
      if (scrollHint) scrollHint.style.display = "none";
      if (titleEm) titleEm.textContent = "Leaderboard";
      if (descP) descP.innerHTML = "Scores for 6 configurations on this 1,050-sentence corpus (Free cloud tools where noted). Toggle to <strong>Detailed Matrix</strong> for edit counts, JFLEG/BEA hit rates, and latency. Rankings are for this suite only.";
    } else {
      if (matrixTable) matrixTable.classList.remove("is-leaderboard");
      if (scrollHint) scrollHint.style.display = "block";
      if (titleEm) titleEm.textContent = "Matrix";
      if (descP) descP.innerHTML = "Full-corpus metrics for all 6 configurations (1,050 sentences each, 1,179 expected errors). One row per configuration. Third-party rows are Free interfaces only unless stated otherwise.";
    }

    renderMatrixTable();
  }

  function shortTierName(tierId, tierName) {
    const map = {
      Normal: "Normal (LT)",
      Light: "Light (1B)",
      Standard: "Standard (4B)",
      Quality: "Quality (27B)",
      Grammarly: "Grammarly (Free)",
      QuillBot: "QuillBot (Free)"
    };
    return map[tierId] || stripTierMarks(tierName);
  }

  function formatRunCell(r) {
    return `<div class="run-cell"><span class="run-pill mean">Full Corpus</span><span class="run-cell-sub">N=${r.sentences}</span></div>`;
  }

  function formatRatioCell(display) {
    const m = String(display).match(/^([\d.]+%?)\s*(?:\(([^)]+)\))?/);
    if (!m) return `<span class="cell-num">${display}</span>`;
    const main = m[1];
    const sub = m[2] || "";
    if (!sub) return `<span class="cell-num">${main}</span>`;
    return `<span class="cell-split"><span class="cell-split-main">${main}</span><span class="cell-split-sub">${sub}</span></span>`;
  }

  function formatScoreRatio(text) {
    // "27 / 39 (69.2%)" or "6 / 9"
    const m = String(text).match(/^(\d+\s*\/\s*\d+)\s*(?:\(([^)]+)\))?/);
    if (!m) return `<span class="cell-num">${text}</span>`;
    const main = m[1].replace(/\s+/g, " ");
    const sub = m[2] || "";
    if (!sub) return `<span class="cell-num">${main}</span>`;
    return `<span class="cell-split"><span class="cell-split-main">${main}</span><span class="cell-split-sub">${sub}</span></span>`;
  }

  function formatLatency(ms) {
    if (ms == null || !Number.isFinite(ms)) return "Cloud";
    if (ms >= 1000) return `${(ms / 1000).toFixed(2)} s`;
    return `${ms.toFixed(1)} ms`;
  }

  function renderMatrixThead() {
    const thead = document.getElementById("matrix-thead");
    if (!thead) return;

    if (currentTableViewMode === "leaderboard") {
      thead.innerHTML = `
        <tr>
          <th class="sortable col-engine" data-col="tier" title="Tier &amp; Engine" style="width: 235px;">Tier &amp; Engine <span class="sort-icon" id="sort-tier">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable score-bar-cell" data-col="f05" title="F₀.₅: combined score weighting precision ~2× over recall (standard for grammar correction)" style="min-width: 240px;">F₀.₅ <span class="sort-icon" id="sort-f05">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="prec" title="Precision: share of suggested edits that were correct" style="min-width: 88px;">Precision <span class="sort-icon" id="sort-prec">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="rec" title="Recall: share of real errors that were caught" style="min-width: 88px;">Recall <span class="sort-icon" id="sort-rec">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="cleanFpr" title="Clean FPR: how often already-correct sentences were wrongly edited" style="min-width: 85px;">Clean FPR <span class="sort-icon" id="sort-cleanFpr">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="latency" title="Average inference time per sentence" style="min-width: 80px;">Speed <span class="sort-icon" id="sort-latency">${phIcon("caretUpDown", 12)}</span></th>
        </tr>
      `;
    } else {
      thead.innerHTML = `
        <tr>
          <th class="sortable col-sticky" data-col="tier" title="Tier / Engine">Tier <span class="sort-icon" id="sort-tier">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable col-sticky-2" data-col="runLabel" title="Dataset Run">Run <span class="sort-icon" id="sort-runLabel">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="sentences" title="Sentences evaluated">N <span class="sort-icon" id="sort-sentences">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="expected" title="Expected corrections">Exp <span class="sort-icon" id="sort-expected">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="correct" title="Correct fixes">Fixes <span class="sort-icon" id="sort-correct">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="fp" title="False positives">FP <span class="sort-icon" id="sort-fp">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="prec" title="Precision: share of suggested edits that were correct">Prec <span class="sort-icon" id="sort-prec">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="rec" title="Recall: share of real errors that were caught">Rec <span class="sort-icon" id="sort-rec">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="f05" title="F₀.₅: combined score weighting precision ~2× over recall">F₀.₅ <span class="sort-icon" id="sort-f05">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="cleanFpr" title="Clean FPR: how often already-correct sentences were wrongly edited">Clean FPR <span class="sort-icon" id="sort-cleanFpr">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="latency" title="Average inference time per sentence">Latency <span class="sort-icon" id="sort-latency">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="jflegVal" title="JFLEG: fluency / natural phrasing corpus hit rate">JFLEG <span class="sort-icon" id="sort-jflegVal">${phIcon("caretUpDown", 12)}</span></th>
          <th class="sortable num" data-col="beaVal" title="BEA: grammar / usage corpus hit rate">BEA <span class="sort-icon" id="sort-beaVal">${phIcon("caretUpDown", 12)}</span></th>
        </tr>
      `;
    }
  }

  function renderMatrixTable() {
    const tbody = document.getElementById("matrix-tbody");
    if (!tbody) return;

    renderMatrixThead();

    if (currentTableViewMode === "leaderboard") {
      renderLeaderboardRows(tbody);
    } else {
      renderDetailedMatrixRows(tbody);
    }

    // 5. Update sortable header icons and classes
    document.querySelectorAll("table.benchmark-table th.sortable").forEach(th => {
      const col = th.getAttribute("data-col");
      const icon = th.querySelector(".sort-icon");
      if (currentTableSort.col === col) {
        th.classList.add("sort-active");
        if (icon) icon.innerHTML = currentTableSort.dir === "asc" ? phIcon("caretUp", 12) : phIcon("caretDown", 12);
      } else {
        th.classList.remove("sort-active");
        if (icon) icon.innerHTML = phIcon("caretUpDown", 12);
      }
    });
  }

  function renderLeaderboardRows(tbody) {
    let meanRows = matrixTableData.filter(r => r.runType === "mean");

    if (currentTableSort.col) {
      const col = currentTableSort.col;
      const dir = currentTableSort.dir === "asc" ? 1 : -1;
      meanRows.sort((a, b) => {
        let va = a[col];
        let vb = b[col];
        if (typeof va === "string") return va.localeCompare(vb) * dir;
        const aMissing = va == null || !Number.isFinite(va);
        const bMissing = vb == null || !Number.isFinite(vb);
        if (aMissing && bMissing) return 0;
        if (aMissing) return 1;
        if (bMissing) return -1;
        return (va - vb) * dir;
      });
    } else {
      meanRows.sort((a, b) => b.f05 - a.f05);
    }

    const maxF05 = Math.max(...meanRows.map(r => r.f05));
    const maxPrec = Math.max(...meanRows.map(r => r.prec));
    const timedLatencies = meanRows.map(r => r.latency).filter((v) => v != null && Number.isFinite(v));
    const minLatency = timedLatencies.length ? Math.min(...timedLatencies) : Infinity;

    tbody.innerHTML = meanRows.map((r, idx) => {
      const isActive = activeTierSelection && r.tier === activeTierSelection;
      const meta = tierMetadata[r.tier] || {};
      let trClass = "";
      if (isActive) trClass += " row-active";

      const isTopPrec = r.prec === maxPrec && maxPrec >= 99.9;
      const isFastest = r.latency != null && Number.isFinite(r.latency) && r.latency === minLatency;
      const fprClass = r.cleanFpr === 0 ? "val-good" : "val-warn";

      const precCellHtml = `<span class="cell-num">${r.prec.toFixed(1)}%</span>`;
      const recCellHtml = `<span class="cell-num">${r.rec.toFixed(1)}%</span>`;
      const latCellHtml = r.latency == null || !Number.isFinite(r.latency)
        ? `<span class="cell-split"><span class="cell-split-main">Cloud</span><span class="cell-split-sub">not timed</span></span>`
        : `<span class="cell-split"><span class="cell-split-main">${formatLatency(r.latency)}</span><span class="cell-split-sub">per sentence</span></span>`;

      return `
        <tr class="${trClass.trim()}" data-tier="${r.tier}" style="cursor: pointer;">
          <td class="col-engine" title="${stripTierMarks(r.tierName)}">
            <div class="leaderboard-engine-cell">
              <span class="engine-rank-badge">#${idx + 1}</span>
              <span class="legend-swatch circle" style="background: ${r.color};"></span>
              <div class="leaderboard-engine-info">
                <div class="leaderboard-engine-title">${formatTierLabelHtml(meta.name || r.tierName, r.tier, 13)}</div>
                <div class="leaderboard-engine-sub">${meta.modelSubtitle}</div>
              </div>
            </div>
          </td>
          <td class="score-bar-cell">
            ${renderScoreBar(r.f05, r.color)}
          </td>
          <td class="cell-score num${isTopPrec ? " is-best" : ""}" data-label="Precision">${precCellHtml}</td>
          <td class="cell-num num" data-label="Recall">${recCellHtml}</td>
          <td class="num ${fprClass}" data-label="Clean FPR">${formatRatioCell(r.cleanFprDisplay)}</td>
          <td class="cell-score num${isFastest ? " is-best" : ""}" data-label="Speed">${latCellHtml}</td>
        </tr>
      `;
    }).join("");
  }

  function renderDetailedMatrixRows(tbody) {
    let rows = matrixTableData.slice();

    if (currentTableSort.col) {
      const col = currentTableSort.col;
      const dir = currentTableSort.dir === "asc" ? 1 : -1;
      rows.sort((a, b) => {
        let va = a[col];
        let vb = b[col];
        if (typeof va === "string") {
          return va.localeCompare(vb) * dir;
        }
        const aMissing = va == null || !Number.isFinite(va);
        const bMissing = vb == null || !Number.isFinite(vb);
        if (aMissing && bMissing) return 0;
        if (aMissing) return 1;
        if (bMissing) return -1;
        return (va - vb) * dir;
      });
    } else {
      rows.sort((a, b) => b.f05 - a.f05);
    }

    const maxF05 = rows.length ? Math.max(...rows.map(r => r.f05)) : -Infinity;
    const maxPrec = rows.length ? Math.max(...rows.map(r => r.prec)) : -Infinity;
    const maxJfleg = rows.length ? Math.max(...rows.map(r => r.jflegVal)) : -Infinity;
    const timedLatencies = rows.map(r => r.latency).filter((v) => v != null && Number.isFinite(v));
    const minLatency = timedLatencies.length ? Math.min(...timedLatencies) : Infinity;

    tbody.innerHTML = rows.map(r => {
      const isActive = activeTierSelection && r.tier === activeTierSelection;
      let trClass = "row-mean-highlight";
      if (isActive) trClass += " row-active";

      const isTopF05 = r.f05 === maxF05;
      const isTopPrec = r.prec === maxPrec && maxPrec >= 99.9;
      const isTopJfleg = r.jflegVal === maxJfleg && maxJfleg > 0.5;
      const isFastest = r.latency != null && Number.isFinite(r.latency) && r.latency === minLatency;

      const tierLabel = shortTierName(r.tier, r.tierName);
      const fprClass = r.cleanFpr === 0 ? "val-good" : "val-warn";

      return `
        <tr class="${trClass.trim()}" data-tier="${r.tier}">
          <td class="col-sticky" title="${stripTierMarks(r.tierName)}">
            <span class="tier-cell">
              <span class="legend-swatch circle" style="background: ${r.color};"></span>
              <span class="tier-name">${tierLabel}</span>
            </span>
          </td>
          <td class="col-sticky-2" title="${r.runLabel}">${formatRunCell(r)}</td>
          <td class="cell-num num">${r.sentences}</td>
          <td class="cell-num num">${r.expected}</td>
          <td class="cell-num num val-tier" style="color: ${r.color};">${r.correct}</td>
          <td class="cell-num num ${r.fp > 0 ? "val-warn" : ""}">${r.fp}</td>
          <td class="cell-score num${isTopPrec ? " is-best" : ""}"><span class="cell-num">${r.prec.toFixed(1)}%</span></td>
          <td class="cell-num num"><span class="cell-num">${r.rec.toFixed(1)}%</span></td>
          <td class="cell-score num${isTopF05 ? " is-best" : ""}"><span class="cell-score num" style="color: ${r.color};">${r.f05.toFixed(2)}</span></td>
          <td class="num ${fprClass}">${formatRatioCell(r.cleanFprDisplay)}</td>
          <td class="cell-score num${isFastest ? " is-best" : ""}"><span class="cell-score num">${formatLatency(r.latency)}</span></td>
          <td class="num${isTopJfleg ? " is-best" : ""}">${formatScoreRatio(r.jfleg)}</td>
          <td class="num">${formatScoreRatio(r.bea)}</td>
        </tr>
      `;
    }).join("");
  }

  function handleTableSort(col) {
    if (currentTableSort.col === col) {
      if (currentTableSort.dir === "desc") {
        currentTableSort.dir = "asc";
      } else {
        // Toggle off sort back to default canonical
        currentTableSort.col = null;
        currentTableSort.dir = "desc";
      }
    } else {
      currentTableSort.col = col;
      // Ascending preferred by default for latency & FPR (lower is better)
      if (col === "latency" || col === "cleanFpr") {
        currentTableSort.dir = "asc";
      } else {
        currentTableSort.dir = "desc";
      }
    }
    syncSortButtonsWithCol();
    renderMatrixTable();
  }

  function resetTableSort() {
    currentTableSort = { col: null, dir: "desc" };
    syncSortButtonsWithCol();
    renderMatrixTable();
  }

  function syncSortButtonsWithCol() {
    const sortButtons = document.querySelectorAll("#table-sort-ctrl .segment-btn");
    sortButtons.forEach(btn => {
      const sortVal = btn.getAttribute("data-sort");
      if (!currentTableSort.col && sortVal === "default") {
        btn.classList.add("active");
      } else if (sortVal === `${currentTableSort.col}-${currentTableSort.dir}`) {
        btn.classList.add("active");
      } else if (currentTableSort.col === "jflegVal" && sortVal === "jfleg-desc" && currentTableSort.dir === "desc") {
        btn.classList.add("active");
      } else {
        btn.classList.remove("active");
      }
    });
  }

  function updateTableHighlight() {
    const rows = document.querySelectorAll("#matrix-table tbody tr");
    rows.forEach(r => {
      const rTier = r.getAttribute("data-tier");
      if (activeTierSelection && rTier === activeTierSelection) {
        r.classList.add("row-active");
      } else {
        r.classList.remove("row-active");
      }
    });
  }

  function updateLegendHighlight() {
    const items = document.querySelectorAll("#pareto-legend .legend-entry");
    items.forEach(item => {
      const itemTier = item.getAttribute("data-tier");
      if (activeTierSelection && itemTier === activeTierSelection) {
        item.classList.add("active");
      } else {
        item.classList.remove("active");
      }
    });
  }

  function setPreset(preset) {
    document.querySelectorAll(".filter-chip").forEach(c => c.classList.remove("active"));
    const chip = document.getElementById(`filter-${preset}`);
    if (chip) chip.classList.add("active");

    if (preset === "all") {
      activeTierSelection = null;
    } else if (preset === "sweet") {
      activeTierSelection = "Standard";
    } else if (preset === "speed") {
      activeTierSelection = "Normal";
    } else if (preset === "quality") {
      activeTierSelection = "Quality";
    }

    updateTableHighlight();
    updateLegendHighlight();
    renderBarChart();
    renderParetoChart();
  }

  function toggleEnvelope() {
    showFrontierEnvelope = !showFrontierEnvelope;
    const btn = document.getElementById("frontier-toggle-btn");
    if (showFrontierEnvelope) {
      btn.classList.add("active");
      btn.innerHTML = `${phIcon("check", 14)} Frontier Curve`;
    } else {
      btn.classList.remove("active");
      btn.innerHTML = `Frontier Curve`;
    }
    renderParetoChart();
  }

  // Bar metric toggle
  document.getElementById("bar-metric-ctrl").addEventListener("click", (e) => {
    if (e.target.tagName === "BUTTON") {
      document.querySelectorAll("#bar-metric-ctrl .segment-btn").forEach(b => b.classList.remove("active"));
      e.target.classList.add("active");
      currentBarMetric = e.target.getAttribute("data-metric");
      renderBarChart();
    }
  });

  // Pareto metric toggle (optional)
  const paretoMetricCtrl = document.getElementById("pareto-metric-ctrl");
  if (paretoMetricCtrl) {
    paretoMetricCtrl.addEventListener("click", (e) => {
      if (e.target.tagName === "BUTTON") {
        document.querySelectorAll("#pareto-metric-ctrl .segment-btn").forEach(b => b.classList.remove("active"));
        e.target.classList.add("active");
        currentParetoMetric = e.target.getAttribute("data-metric");
        renderParetoChart();
      }
    });
  }

  // Pareto mode toggle (optional)
  const paretoModeCtrl = document.getElementById("pareto-mode-ctrl");
  if (paretoModeCtrl) {
    paretoModeCtrl.addEventListener("click", (e) => {
      if (e.target.tagName === "BUTTON") {
        document.querySelectorAll("#pareto-mode-ctrl .segment-btn").forEach(b => b.classList.remove("active"));
        e.target.classList.add("active");
        currentParetoMode = e.target.getAttribute("data-mode");
        renderParetoChart();
      }
    });
  }

  // Table view mode toggle (Leaderboard vs Detailed Matrix)
  const tableViewCtrl = document.getElementById("table-view-ctrl");
  if (tableViewCtrl) {
    tableViewCtrl.addEventListener("click", (e) => {
      const btn = e.target.closest(".segment-btn");
      if (btn) {
        const mode = btn.getAttribute("data-view");
        if (mode) setTableViewMode(mode);
      }
    });
  }

  // Runs filter retired: full-corpus scorecard has one row per engine.

  // Table quick rank toggle
  const tableSortCtrl = document.getElementById("table-sort-ctrl");
  if (tableSortCtrl) {
    tableSortCtrl.addEventListener("click", (e) => {
      const btn = e.target.closest(".segment-btn");
      if (btn) {
        document.querySelectorAll("#table-sort-ctrl .segment-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        const sortMode = btn.getAttribute("data-sort");
        if (sortMode === "default") {
          currentTableSort = { col: null, dir: "desc" };
        } else if (sortMode === "f05-desc") {
          currentTableSort = { col: "f05", dir: "desc" };
        } else if (sortMode === "prec-desc") {
          currentTableSort = { col: "prec", dir: "desc" };
        } else if (sortMode === "jfleg-desc") {
          currentTableSort = { col: "jflegVal", dir: "desc" };
        } else if (sortMode === "latency-asc") {
          currentTableSort = { col: "latency", dir: "asc" };
        } else if (sortMode === "cleanFpr-asc") {
          currentTableSort = { col: "cleanFpr", dir: "asc" };
        }
        renderMatrixTable();
      }
    });
  }

  // Delegated listeners replace inline HTML event handlers for strict script-src 'self'.
  document.querySelectorAll("[data-preset]").forEach((el) => {
    const preset = el.getAttribute("data-preset");
    el.addEventListener("click", () => setPreset(preset));
    if (el.getAttribute("role") === "button") {
      el.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          setPreset(preset);
        }
      });
    }
  });

  const frontierToggleBtn = document.getElementById("frontier-toggle-btn");
  if (frontierToggleBtn) {
    frontierToggleBtn.addEventListener("click", toggleEnvelope);
  }

  const resetSortBtn = document.getElementById("btn-reset-sort");
  if (resetSortBtn) {
    resetSortBtn.addEventListener("click", resetTableSort);
  }

  const paretoLegend = document.getElementById("pareto-legend");
  if (paretoLegend) {
    paretoLegend.addEventListener("click", (e) => {
      const entry = e.target.closest(".legend-entry[data-tier]");
      if (entry) selectTier(entry.getAttribute("data-tier"));
    });
  }

  const barSvg = document.getElementById("bar-chart-svg");
  if (barSvg) {
    const triggerBarTooltip = (e, rect) => {
      const tierId = rect.getAttribute("data-bar-tier");
      const d = benchmarkData.find(item => item.id === tierId);
      if (!d) return;
      const val = currentBarMetric === "f05" ? d.score.f05 : currentBarMetric === "precision" ? d.score.prec : d.score.rec;
      const tipLatency = d.score.latency == null ? "Cloud" : d.score.latency;
      showBarTooltip(e, d.tier, val, d.score.jfleg, d.score.bea, d.score.cleanFpr, tipLatency);
    };
    barSvg.addEventListener("mouseover", (e) => {
      const rect = e.target.closest("rect[data-bar-tier]");
      if (rect) triggerBarTooltip(e, rect);
    });
    barSvg.addEventListener("mouseout", (e) => {
      if (e.target.closest("rect[data-bar-tier]")) hideTooltip();
    });
    barSvg.addEventListener("click", (e) => {
      const rect = e.target.closest("rect[data-bar-tier]");
      if (rect) {
        triggerBarTooltip(e, rect);
        return;
      }
      const group = e.target.closest("g[data-tier]");
      if (group) selectTier(group.getAttribute("data-tier"));
    });
  }

  const paretoSvg = document.getElementById("pareto-chart-svg");
  if (paretoSvg) {
    paretoSvg.addEventListener("mouseover", (e) => {
      const circle = e.target.closest("circle[data-pareto-tier]");
      if (!circle) return;
      const tierId = circle.getAttribute("data-pareto-tier");
      const d = benchmarkData.find(item => item.id === tierId);
      if (!d) return;
      const x = Number(circle.getAttribute("data-x"));
      const y = Number(circle.getAttribute("data-y"));
      showParetoCrosshairs(x, y, d.score.latency, d.score.f05);
      showParetoTooltip(e, d.tier, d.score.f05, d.score.latency, d.score.prec, d.score.rec, d.params, d.desc);
    });
    paretoSvg.addEventListener("mouseout", (e) => {
      if (e.target.closest("circle[data-pareto-tier]")) {
        hideParetoCrosshairs();
        hideTooltip();
      }
    });
    paretoSvg.addEventListener("click", (e) => {
      const group = e.target.closest("g[data-tier]");
      if (group) selectTier(group.getAttribute("data-tier"));
    });
  }

  const matrixThead = document.getElementById("matrix-thead");
  if (matrixThead) {
    matrixThead.addEventListener("click", (e) => {
      const th = e.target.closest("th.sortable[data-col]");
      if (th) handleTableSort(th.getAttribute("data-col"));
    });
  }

  const matrixTbody = document.getElementById("matrix-tbody");
  if (matrixTbody) {
    matrixTbody.addEventListener("click", (e) => {
      if (currentTableViewMode !== "leaderboard") return;
      const tr = e.target.closest("tr[data-tier]");
      if (tr) selectTier(tr.getAttribute("data-tier"));
    });
  }

  // Initial Render
  renderBarChart();
  renderParetoChart();
  renderMatrixTable();
})();
