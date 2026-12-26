/* ClearVoice Studio 研究・ベンチマーク総合ポータル v3.0
 * 外部ライブラリ非依存・純SVGチャート・スマホカード/下部スティッキードック・JSON駆動UI
 */

(function () {
  "use strict";

  const FEATURED_MODEL_IDS = [
    "input",
    "reference",
    "v14_1_full_mic_v3",
    "v15b_full_mic_v3",
    "v15_stage15c",
    "v15c_full_mic_v3",
    "deepfilternet3",
  ];

  const isMobileInit = () => window.matchMedia("(max-width: 767px)").matches;

  const state = {
    data: null,
    activeView: "all",
    lbGroup: "all",
    lbMode: isMobileInit() ? "cards" : "table",
    lbModeManual: false,
    lbSortKey: "v5_score",
    lbSortDir: "desc",
    expandedIds: new Set(["v15c_full_mic_v3"]),
    waveFilter: "active",
    refreshSec: 0,
    timerId: null,
    audio: {
      packs: { public: null, local54: null },
      activePack: "public",
      sceneId: null,
      modelId: null,
      modelFilter: "featured",
      slotA: "input",
      slotB: "v15c_full_mic_v3",
      isPlaying: false,
      loop: true,
      volume: 0.9,
      localSearch: "",
      localCategory: "all",
      currentEl: null,
      pool: new Map(),
      rafId: null,
      seeking: false,
      transportInView: true,
    },
  };

  const DEFAULT_EXCLUDED_MODELS = {
    sidon: "JSUT 非商用混入のため公開試聴対象外",
    mossformer2_48k: "大型非リアルタイムのため対象外",
    s1_b12000_then_sidon: "Sidon（非商用混入）連結のため対象外",
  };

  const $ = (id) => document.getElementById(id);

  function escHtml(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cleanLabel(s) {
    return String(s ?? "").replace(/★/g, "").replace(/!+/g, "").trim();
  }

  function fmtNum(val, digits = 1, suffix = "", reason = "") {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      const label = reason || "未計測";
      return `<span class="unmeasured" title="${escHtml(label)}">${escHtml(label)}</span>`;
    }
    return `${Number(val).toFixed(digits)}${suffix}`;
  }

  function fmtTimeSec(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00.0";
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
  }

  function showTooltip(clientX, clientY, html) {
    const tip = $("svg-tooltip");
    if (!tip) return;
    tip.innerHTML = html;
    tip.classList.remove("hidden");
    const pad = 12;
    let x = clientX + pad;
    let y = clientY + pad;
    const rect = tip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 8) x = clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 8) y = clientY - rect.height - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }

  function hideTooltip() {
    const tip = $("svg-tooltip");
    if (tip) tip.classList.add("hidden");
  }

  function applyViewFilter(viewName) {
    state.activeView = viewName;
    document.querySelectorAll("[data-view]").forEach((btn) => {
      const active = btn.getAttribute("data-view") === viewName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("[data-views]").forEach((sec) => {
      const views = (sec.getAttribute("data-views") || "").split(/\s+/);
      const show = viewName === "all" || views.includes(viewName);
      sec.classList.toggle("hidden", !show);
    });
    updateMiniDockVisibility();
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /* ===== 1. ヘッダー & KPI ===== */
  function renderHeader(data) {
    $("generated-at").textContent = data.generated_at_display || data.generated_at || "--";
    const m = data.mission || {};
    const c = m.constraints || {};
    $("mission-phase-badge").textContent = cleanLabel(m.phase_badge || "v15-C 完走 → v16 開発中");
    $("mission-goal").textContent = m.goal || "";

    const lbCount = $("nav-lb-count");
    if (lbCount && Array.isArray(data.leaderboard)) lbCount.textContent = String(data.leaderboard.length);

    const chips = [
      { label: "帯域", val: c.sample_rate || "48 kHz" },
      { label: "実行環境", val: c.runtime || "CPU 1T INT8" },
      { label: "RTF 上限", val: `≤ ${c.max_rtf ?? 0.35} (${c.max_hop_ms ?? 3.5} ms)` },
      { label: "ライセンス", val: c.license || "商用クリーン" },
      {
        label: "Colab 残高",
        val: `${Number(c.colab_cu_balance ?? 0).toLocaleString("ja-JP", { minimumFractionDigits: 2 })} CU / VM ${c.colab_active_vm ?? 0}`,
        cls: "highlight-cu",
      },
    ];
    $("constraints-bar").innerHTML = chips
      .map(
        (ch) =>
          `<span class="constraint-chip ${ch.cls || ""}"><span>${escHtml(ch.label)}:</span><strong class="mono">${escHtml(ch.val)}</strong></span>`
      )
      .join("");

    const lb = data.leaderboard || [];
    const byId = Object.fromEntries(lb.map((x) => [x.id, x]));
    const v15b = byId.v15b_full_mic_v3 || byId.v15_full_mic_v3;
    const v15c = byId.v15c_full_mic_v3 || byId.v15_stage15c;
    const v141 = byId.v14_1_full_mic_v3;

    const kpis = [
      {
        cls: "is-accent",
        label: "総合王者 v5.0（v15-B Full）",
        value: v15b && v15b.v5_score != null ? `${v15b.v5_score.toFixed(1)} 点` : "--",
        sub: v15b ? `v5.1 ${v15b.v51_score?.toFixed(1) ?? "--"} / DNSMOS ${v15b.dnsmos_54?.toFixed(2) ?? "--"}` : "",
      },
      {
        cls: "is-ok",
        label: "知覚王者 NISQA（v15-C Full）",
        value: v15c && v15c.nisqa_54 != null ? `${v15c.nisqa_54.toFixed(2)}` : "--",
        sub: v15c && v141 ? `24場面 ${v15c.nisqa_24?.toFixed(2) ?? "3.60"}（v14.1 比 +${(v15c.nisqa_54 - v141.nisqa_54).toFixed(2)}）` : "全世代初の 3.60 突破",
      },
      {
        cls: "is-ok",
        label: "CPU 1T 純 C 速度（v15 Full）",
        value: v15c && v15c.cpu_ms_mean != null ? `${v15c.cpu_ms_mean.toFixed(2)} ms` : "1.84 ms",
        sub: `p99 ${v15c?.cpu_ms_p99?.toFixed(2) ?? "2.30"} ms / 目標 3.50 ms（RTF 0.18）`,
      },
      {
        cls: "is-warn",
        label: "次世代 v16（Stage 16-A）",
        value: "コア 38/38",
        sub: "0-CU プローブ検挙 5 点を修正監査中",
      },
      {
        cls: "is-ok",
        label: "Colab CU 残高",
        value: `${Number(c.colab_cu_balance ?? 0).toLocaleString("ja-JP", { minimumFractionDigits: 2 })} CU`,
        sub: `Active VM: ${c.colab_active_vm ?? 0}（待機・課金なし）`,
      },
    ];
    $("kpi-strip").innerHTML = kpis
      .map(
        (k) => `
      <div class="kpi-card ${k.cls}">
        <span class="kpi-label">${escHtml(k.label)}</span>
        <span class="kpi-value mono">${escHtml(k.value)}</span>
        <span class="kpi-sub">${escHtml(k.sub)}</span>
      </div>`
      )
      .join("");
  }

  /* ===== 2. 進行中 ETA ===== */
  function renderLiveEta(data) {
    const sec = $("sec-live-eta");
    const grid = $("live-eta-grid");
    const r0El = $("gate-r0-banner");
    const eta = data.live_eta;
    if (!sec || !grid || !eta) return;
    sec.classList.remove("hidden");
    const sub = $("live-eta-sub");
    if (sub) sub.textContent = `更新基準: ${eta.updated_jst || data.generated_at_display || "--"}`;

    if (r0El && eta.gate_r0) {
      r0El.innerHTML = `
        <div class="eta-headline-box">
          <div class="eta-headline-title">${escHtml(cleanLabel(eta.gate_r0.headline))}</div>
          <p class="eta-headline-desc">${escHtml(cleanLabel(eta.gate_r0.detail))}</p>
        </div>`;
    }

    grid.innerHTML = (eta.items || [])
      .map((it) => {
        const isQueued = it.status === "queued";
        const isDone = it.status === "done";
        const badgeCls = isDone ? "pill-ok" : isQueued ? "pill-muted" : "pill-accent";
        const badgeTxt = isDone ? "完了" : isQueued ? "次期予定" : "進行中";
        return `
        <article class="eta-card ${isQueued ? "queued" : ""}">
          <div class="eta-card-top">
            <span class="pill ${badgeCls}">${badgeTxt}</span>
            <span class="pill ${isDone ? "pill-ok" : "pill-muted"} mono">${escHtml(it.eta)}</span>
          </div>
          <div class="eta-card-title">${escHtml(cleanLabel(it.title))}</div>
          <p class="eta-card-detail">${escHtml(cleanLabel(it.detail))}</p>
        </article>`;
      })
      .join("");
  }

  /* ===== 3. リーダーボード ===== */
  function getSortedLeaderboard(data) {
    const items = (data.leaderboard || []).filter((item) => {
      if (state.lbGroup === "all") return true;
      if (state.lbGroup === "featured") return FEATURED_MODEL_IDS.includes(item.id) || item.id === "v15_stage15b";
      if (state.lbGroup === "v14v15") return String(item.id || "").startsWith("v14_") || String(item.id || "").startsWith("v15");
      if (state.lbGroup === "baseline") return item.group === "baseline" || item.group === "reference";
      return item.group === state.lbGroup;
    });

    const key = state.lbSortKey;
    const dir = state.lbSortDir === "asc" ? 1 : -1;
    return items.slice().sort((a, b) => {
      if (key === "name") return a.name.localeCompare(b.name, "ja") * dir;
      const va = a[key];
      const vb = b[key];
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return (va - vb) * dir;
    });
  }

  function statusPill(item) {
    const map = {
      reference: "pill-ok",
      candidate: "pill-accent",
      research: "pill-accent",
      sota: "pill-muted",
      rejected: "pill-warn",
      archive: "pill-muted",
      baseline: "pill-muted",
    };
    const cls = map[item.status] || "pill-muted";
    return `<span class="pill ${cls}">${escHtml(cleanLabel(item.tag || item.status))}</span>`;
  }

  function catColor(score) {
    if (score >= 85) return "oklch(0.73 0.14 155)";
    if (score >= 72) return "oklch(0.74 0.125 220)";
    if (score >= 60) return "oklch(0.79 0.135 80)";
    return "oklch(0.71 0.155 20)";
  }

  function renderDetailHtml(item, cats) {
    const p = item.v5_parts || {};
    const extra24 = [];
    if (item.nisqa_24 != null) extra24.push(`NISQA(24): ${item.nisqa_24.toFixed(2)}`);
    if (item.dnsmos_24 != null) extra24.push(`DNSMOS(24): ${item.dnsmos_24.toFixed(2)}`);
    if (item.wer_24_pct != null) extra24.push(`CER(24): ${item.wer_24_pct.toFixed(1)}%`);

    const catBars = cats
      .map((c) => {
        const val = item.v5_categories ? item.v5_categories[c.key] : null;
        if (val == null) return "";
        return `
          <div class="cat-bar-item">
            <div class="cat-bar-head">
              <span>${escHtml(c.label)}</span>
              <span class="mono">${val.toFixed(1)}</span>
            </div>
            <div class="cat-bar-track">
              <div class="cat-bar-fill" style="width:${Math.min(100, val)}%;background:${catColor(val)}"></div>
            </div>
          </div>`;
      })
      .join("");

    return `
      <div class="detail-box">
        <div class="detail-top">
          <div>${escHtml(cleanLabel(item.note || "—"))}</div>
          <div class="mono">${escHtml(item.cpu_note || "CPU 速度未計測")}</div>
        </div>
        <div class="parts-strip">
          <span class="part-chip">声の保持 <strong class="mono">${p.voice != null ? p.voice.toFixed(1) : "--"}</strong></span>
          <span class="part-chip">雑音除去 <strong class="mono">${p.noise != null ? p.noise.toFixed(1) : "--"}</strong></span>
          <span class="part-chip">音色 <strong class="mono">${p.tone != null ? p.tone.toFixed(1) : "--"}</strong></span>
          <span class="part-chip">自然さ <strong class="mono">${p.natural != null ? p.natural.toFixed(1) : "--"}</strong></span>
          ${extra24.map((t) => `<span class="part-chip mono">${escHtml(t)}</span>`).join("")}
        </div>
        <div class="cat-bars-grid">${catBars}</div>
      </div>
    `;
  }

  function renderLeaderboardListenCell(item) {
    const pack = getActiveAudioPack();
    const excluded = getExcludedMap(pack);
    if (excluded[item.id]) {
      const shortBadge = item.id.includes("sidon") ? "非商用" : "非RT";
      return `<span class="unmeasured" title="${escHtml(excluded[item.id])}">${shortBadge}</span>`;
    }
    if (!pack) return `<span class="unmeasured">準備中</span>`;
    const scene = getCurrentScene(pack);
    if (!scene || !scene.tracks || !scene.tracks[item.id]) return `<span class="unmeasured">未収録</span>`;
    const isNow = state.audio.modelId === item.id && state.audio.isPlaying;
    return `<button type="button" class="btn-lb-listen ${isNow ? "playing-now" : ""}" data-listen-model="${escHtml(item.id)}">${isNow ? "再生中" : "試聴"}</button>`;
  }

  function renderLeaderboard(data) {
    const rows = getSortedLeaderboard(data);
    const cats = data.v5_categories || [];
    const cardsWrap = $("leaderboard-cards");
    const tableWrap = $("leaderboard-table-wrap");
    const mobileSort = $("lb-mobile-sort");
    const isCards = state.lbMode === "cards";

    cardsWrap.classList.toggle("hidden", !isCards);
    tableWrap.classList.toggle("hidden", isCards);
    mobileSort.classList.toggle("hidden", !isCards);

    $("btn-lb-cards").classList.toggle("active", isCards);
    $("btn-lb-cards").setAttribute("aria-pressed", String(isCards));
    $("btn-lb-table").classList.toggle("active", !isCards);
    $("btn-lb-table").setAttribute("aria-pressed", String(!isCards));

    // カード描画（スマホ最適）
    cardsWrap.innerHTML = rows
      .map((item, idx) => {
        const isExp = state.expandedIds.has(item.id);
        const mr = item.missing_reason || {};
        return `
        <article class="lb-card ${item.group === "reference" ? "is-ref" : ""}">
          <div class="lb-card-head">
            <div class="lb-card-title-wrap">
              <div class="lb-card-name-row">
                <span class="lb-rank mono">#${idx + 1}</span>
                <span class="lb-card-name">${escHtml(item.name)}</span>
              </div>
              <div class="model-sub-badges">
                ${item.code_name ? `<span class="code-id-badge mono">${escHtml(item.code_name)}</span>` : ""}
                ${statusPill(item)}
              </div>
            </div>
          </div>
          <div class="lb-card-metrics">
            <div class="lb-metric-cell"><span>v5.0</span><strong class="mono">${item.v5_score != null ? item.v5_score.toFixed(1) : "—"}</strong></div>
            <div class="lb-metric-cell"><span>NISQA</span><strong class="mono">${item.nisqa_54 != null ? item.nisqa_54.toFixed(2) : "—"}</strong></div>
            <div class="lb-metric-cell"><span>CER/WER</span><strong class="mono">${item.wer_pct != null ? item.wer_pct.toFixed(1) + "%" : "—"}</strong></div>
            <div class="lb-metric-cell"><span>CPU ms</span><strong class="mono">${item.cpu_ms_mean != null ? item.cpu_ms_mean.toFixed(2) : (mr.cpu || "—")}</strong></div>
          </div>
          <div class="lb-card-actions">
            <button type="button" class="lb-card-expand" data-expand-id="${escHtml(item.id)}" aria-expanded="${isExp}">
              ${isExp ? "9 分類内訳を閉じる" : "9 分類内訳・詳細"}
            </button>
            ${renderLeaderboardListenCell(item)}
          </div>
          ${isExp ? `<div class="lb-card-detail">${renderDetailHtml(item, cats)}</div>` : ""}
        </article>`;
      })
      .join("");

    // テーブル描画（PC 最適）
    const tbody = $("leaderboard-tbody");
    const htmlParts = [];
    for (const item of rows) {
      const isExp = state.expandedIds.has(item.id);
      const mr = item.missing_reason || {};
      const barColor =
        item.group === "reference"
          ? "oklch(0.73 0.14 155)"
          : item.id === "v15c_full_mic_v3" || item.id === "v15b_full_mic_v3"
          ? "oklch(0.74 0.125 220)"
          : "oklch(0.6 0.01 255)";
      const v5Cell =
        item.v5_score != null
          ? `<div class="v5-mini-bar-wrap">
               <div class="v5-mini-track"><div class="v5-mini-fill" style="width:${Math.min(100, item.v5_score)}%;background:${barColor}"></div></div>
               <span class="mono val-strong">${item.v5_score.toFixed(1)}</span>
             </div>`
          : '<span class="unmeasured">未計測</span>';
      const cpuCell =
        item.cpu_ms_mean != null
          ? `<span class="mono ${item.cpu_ms_mean > 3.5 ? "val-warn" : "val-best"}">${item.cpu_ms_mean.toFixed(2)}</span>` +
            (item.cpu_ms_p99 != null
              ? ` <span class="mono" style="color:var(--text-dim);font-size:0.74rem">/ ${item.cpu_ms_p99.toFixed(2)}</span>`
              : "")
          : `<span class="unmeasured" title="${escHtml(item.cpu_note || mr.cpu || "未計測")}">${escHtml(mr.cpu || "未計測")}</span>`;

      htmlParts.push(`
        <tr class="lb-row ${isExp ? "expanded" : ""} ${item.group === "reference" ? "row-reference" : ""}" data-id="${escHtml(item.id)}" tabindex="0" role="button" aria-expanded="${isExp}">
          <td class="sticky-col">
            <div class="model-cell">
              <span class="expand-chevron" aria-hidden="true">▸</span>
              <div class="model-name-wrap">
                <span class="model-name">${escHtml(item.name)}</span>
                <div class="model-sub-badges">${item.code_name ? `<span class="code-id-badge mono">${escHtml(item.code_name)}</span>` : ""}${statusPill(item)}</div>
              </div>
            </div>
          </td>
          <td class="num">${v5Cell}</td>
          <td class="num mono">${fmtNum(item.v51_score, 1, "", mr.v51 || "")}</td>
          <td class="num mono">${fmtNum(item.nisqa_54, 2, "", mr.nisqa || "")}</td>
          <td class="num mono">${fmtNum(item.dnsmos_54, 2, "", mr.dnsmos || "")}</td>
          <td class="num mono">${fmtNum(item.wer_pct, 1, "%", mr.wer || "")}</td>
          <td class="num mono">${fmtNum(item.match_24, 3, "", mr.match_24 || "")}</td>
          <td class="num">${cpuCell}</td>
          <td class="num">${renderLeaderboardListenCell(item)}</td>
        </tr>
      `);
      if (isExp) {
        htmlParts.push(`<tr class="detail-row"><td colspan="9">${renderDetailHtml(item, cats)}</td></tr>`);
      }
    }
    tbody.innerHTML = htmlParts.join("");

    document.querySelectorAll("#leaderboard-table th.sortable").forEach((th) => {
      const k = th.getAttribute("data-sort");
      const active = k === state.lbSortKey;
      th.classList.toggle("active-sort", active);
      const oldInd = th.querySelector(".sort-ind");
      if (oldInd) oldInd.remove();
      if (active) {
        const span = document.createElement("span");
        span.className = "sort-ind";
        span.textContent = state.lbSortDir === "asc" ? " ▲" : " ▼";
        th.appendChild(span);
      }
    });
  }

  /* ===== 4. ブラインド聴取＆実音診断 ===== */
  function renderAstra(data) {
    const prog = data.listening_progression;
    const focusBox = $("listening-focus-box");
    const histGrid = $("listening-history-grid");

    if (prog && prog.current_focus && focusBox) {
      const cf = prog.current_focus;
      $("astra-subtitle").textContent = prog.summary || "Clean 原音 = 100 点基準";
      focusBox.innerHTML = `
        <div class="focus-card">
          <div class="focus-head">
            <span class="focus-title">${escHtml(cf.title)}</span>
            <span class="pill pill-ok mono">${escHtml(cf.badge)}</span>
          </div>
          <p class="focus-verdict">${escHtml(cf.verdict)}</p>
          <div class="astra-grid" style="margin-block-end:12px">
            ${(cf.axes || [])
              .map(
                (ax) => `
              <div class="astra-card">
                <div class="astra-head">
                  <span class="astra-axis">${escHtml(ax.label)}</span>
                  <span class="pill pill-muted mono">${ax.diff >= 0 ? "+" : ""}${ax.diff.toFixed(2)}</span>
                </div>
                <div class="astra-bar-row">
                  <span style="color:var(--text-muted)">15-B</span>
                  <div class="astra-track"><div class="astra-fill-v82" style="width:${Math.min(100, ax.base)}%"></div></div>
                  <span class="mono" style="text-align:end">${ax.base.toFixed(2)}</span>
                </div>
                <div class="astra-bar-row">
                  <span style="color:var(--accent)">15-C</span>
                  <div class="astra-track"><div class="astra-fill-accent" style="width:${Math.min(100, ax.cand)}%"></div></div>
                  <span class="mono" style="text-align:end">${ax.cand.toFixed(2)}</span>
                </div>
              </div>`
              )
              .join("")}
          </div>
          <div class="cat-bars-grid">
            ${(cf.conditions || [])
              .map(
                (c) => `
              <div class="cat-bar-item">
                <div class="cat-bar-head">
                  <span style="${c.bottleneck ? "color:var(--danger);font-weight:600" : ""}">${escHtml(c.label)}</span>
                  <span class="mono" style="${c.bottleneck ? "color:var(--danger);font-weight:600" : ""}">${c.score.toFixed(1)}</span>
                </div>
                <div class="cat-bar-track">
                  <div class="cat-bar-fill" style="width:${Math.min(100, c.score)}%;background:${c.bottleneck ? "oklch(0.71 0.155 20)" : c.score >= 95 ? "oklch(0.73 0.14 155)" : "oklch(0.74 0.125 220)"}"></div>
                </div>
              </div>`
              )
              .join("")}
          </div>
          <p class="focus-insight"><strong>次の突破点:</strong> ${escHtml(cf.insight)}</p>
        </div>`;
    }

    if (prog && Array.isArray(prog.history) && histGrid) {
      histGrid.innerHTML = prog.history
        .map(
          (h) => `
        <article class="lh-card">
          <div class="lh-gen">${escHtml(h.gen)}</div>
          <div class="lh-scope mono">${escHtml(h.scope)}</div>
          <div class="lh-result">${escHtml(h.result)}</div>
          <p class="lh-detail">${escHtml(h.detail)}</p>
        </article>`
        )
        .join("");
    }

    const a = data.astra_listening;
    if (!a) return;
    $("astra-grid").innerHTML = (a.axes || [])
      .map(
        (ax) => `
      <div class="astra-card ${ax.significant ? "sig" : ""}">
        <div class="astra-head">
          <span class="astra-axis">${escHtml(ax.label)}</span>
          <span class="pill ${ax.significant ? "pill-ok" : "pill-muted"} mono">${ax.diff >= 0 ? "+" : ""}${ax.diff.toFixed(2)}</span>
        </div>
        <div class="astra-bar-row">
          <span style="color:var(--text-muted)">v8.2</span>
          <div class="astra-track"><div class="astra-fill-v82" style="width:${Math.min(100, ax.v82)}%"></div></div>
          <span class="mono" style="text-align:end">${ax.v82.toFixed(2)}</span>
        </div>
        <div class="astra-bar-row">
          <span style="color:var(--ok)">R4</span>
          <div class="astra-track"><div class="astra-fill-r4" style="width:${Math.min(100, ax.r4)}%"></div></div>
          <span class="mono" style="text-align:end">${ax.r4.toFixed(2)}</span>
        </div>
        <div class="astra-ci mono">95% CI: ${escHtml(ax.ci)}${ax.significant ? "（有意）" : ""}</div>
      </div>`
      )
      .join("");
    $("astra-notes").innerHTML = (a.notes || []).map((n) => `<li>${escHtml(n)}</li>`).join("");

    const v13a = a.v13_step1500_30;
    const slot = $("astra-v13-slot");
    if (v13a && slot) {
      slot.innerHTML = `<div class="lh-card" style="margin-block-start:10px">
        <div class="lh-gen">v13 step_01500 30 場面（${escHtml(v13a.comparison)}）</div>
        <div class="lh-scope mono">${escHtml(v13a.integrity)}</div>
        <p class="lh-detail">${escHtml(v13a.conclusion)}</p>
      </div>`;
    }
  }

  /* ===== 5. 純 SVG チャート 4 種 ===== */
  function bindSvgTooltips(container) {
    container.querySelectorAll(".chart-bar-hit").forEach((el) => {
      el.style.cursor = "pointer";
      const showFromEvt = (evt) => {
        const title = el.getAttribute("data-tip-title") || "";
        const body = el.getAttribute("data-tip-body") || "";
        const x = evt.clientX ?? (evt.touches && evt.touches[0] ? evt.touches[0].clientX : window.innerWidth / 2);
        const y = evt.clientY ?? (evt.touches && evt.touches[0] ? evt.touches[0].clientY : window.innerHeight / 2);
        showTooltip(x, y, `<strong>${escHtml(title)}</strong><div class="mono" style="margin-block-start:2px;color:var(--text-muted)">${escHtml(body)}</div>`);
      };
      el.addEventListener("mousemove", showFromEvt);
      el.addEventListener("click", showFromEvt);
      el.addEventListener("mouseleave", hideTooltip);
    });
  }

  function renderV5BarChart(data) {
    const host = $("chart-v5-bars");
    const order = [
      "input", "v54_default", "v82", "restore1200", "s1_b12000", "follow_breath",
      "v13_fullchain_native", "v14_0_div4", "v14_1_full_mic_v3", "v15_stage15b",
      "v15b_full_mic_v3", "v15c_full_mic_v3", "deepfilternet3", "mossformer2_48k", "sidon",
    ];
    const byId = Object.fromEntries((data.leaderboard || []).map((x) => [x.id, x]));
    const items = order.map((id) => byId[id]).filter(Boolean);

    const W = 600, padL = 136, padR = 46, padT = 16, padB = 26;
    const H = Math.max(300, items.length * 22 + padT + padB);
    const cw = W - padL - padR;
    const ch = H - padT - padB;
    const rowH = ch / items.length;
    const xScale = (v) => padL + (v / 100) * cw;

    const colorFor = (it) => {
      if (it.id === "v15c_full_mic_v3" || it.id === "v15b_full_mic_v3") return "oklch(0.74 0.125 220)";
      if (it.id.startsWith("v15") || it.id.startsWith("v14")) return "oklch(0.73 0.14 155)";
      if (it.group === "sota") return "oklch(0.68 0.04 265)";
      return "oklch(0.5 0.01 255)";
    };

    const gridSvg = [0, 25, 50, 75, 100]
      .map((t) => {
        const x = xScale(t);
        const isRef = t === 100;
        return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="${isRef ? "oklch(0.73 0.14 155)" : "rgba(255,255,255,0.08)"}" stroke-dasharray="${isRef ? "4,3" : "2,3"}" />
                <text x="${x}" y="${H - 8}" text-anchor="middle" fill="${isRef ? "#7ee2b8" : "#8e96a4"}" font-size="11" class="mono">${t}</text>`;
      })
      .join("");

    const barsSvg = items
      .map((it, i) => {
        const y = padT + i * rowH + 3;
        const bh = Math.max(10, rowH - 6);
        const bw = (it.v5_score / 100) * cw;
        return `<g class="chart-bar-hit" data-tip-title="${escHtml(it.name)}" data-tip-body="v5.0: ${it.v5_score.toFixed(1)} / NISQA: ${it.nisqa_54 != null ? it.nisqa_54.toFixed(2) : "未計測"}">
          <text x="${padL - 8}" y="${y + bh * 0.75}" text-anchor="end" fill="#cfd6e2" font-size="11">${escHtml(it.short_name)}</text>
          <rect x="${padL}" y="${y}" width="${cw}" height="${bh}" rx="3" fill="rgba(255,255,255,0.05)" />
          <rect x="${padL}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="${colorFor(it)}" />
          <text x="${padL + bw + 5}" y="${y + bh * 0.75}" fill="#e6eaf0" font-size="11" class="mono">${it.v5_score.toFixed(1)}</text>
        </g>`;
      })
      .join("");

    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Benchmark v5.0 歴代推移">${gridSvg}${barsSvg}</svg>`;
    bindSvgTooltips(host);
  }

  function renderV5NisqaScatter(data) {
    const host = $("chart-v5-nisqa");
    const items = (data.leaderboard || []).filter((x) => x.v5_score != null && x.nisqa_54 != null);
    const W = 600, H = 310, padL = 50, padR = 24, padT = 20, padB = 38;
    const cw = W - padL - padR, ch = H - padT - padB;
    const xMin = 48, xMax = 102, yMin = 2.2, yMax = 4.25;
    const xScale = (v) => padL + ((v - xMin) / (xMax - xMin)) * cw;
    const yScale = (v) => padT + ch - ((v - yMin) / (yMax - yMin)) * ch;

    const gridSvg =
      [50, 60, 70, 80, 90, 100]
        .map((t) => `<line x1="${xScale(t)}" y1="${padT}" x2="${xScale(t)}" y2="${H - padB}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="2,3" />
                     <text x="${xScale(t)}" y="${H - 20}" text-anchor="middle" fill="#8e96a4" font-size="11" class="mono">${t}</text>`)
        .join("") +
      [2.5, 3.0, 3.5, 4.0]
        .map((t) => `<line x1="${padL}" y1="${yScale(t)}" x2="${W - padR}" y2="${yScale(t)}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="2,3" />
                     <text x="${padL - 8}" y="${yScale(t) + 4}" text-anchor="end" fill="#8e96a4" font-size="11" class="mono">${t.toFixed(1)}</text>`)
        .join("") +
      `<text x="${padL + cw / 2}" y="${H - 4}" text-anchor="middle" fill="#a8b1bf" font-size="11">Benchmark v5.0 総合点</text>` +
      `<text x="14" y="${padT + ch / 2}" text-anchor="middle" fill="#a8b1bf" font-size="11" transform="rotate(-90 14 ${padT + ch / 2})">NISQA (54場面)</text>`;

    const zoneSvg = `<rect x="${xScale(76)}" y="${yScale(4.2)}" width="${xScale(102) - xScale(76)}" height="${yScale(3.6) - yScale(4.2)}" fill="rgba(74,200,150,0.08)" stroke="rgba(74,200,150,0.35)" stroke-dasharray="3,3" rx="4" />
                     <text x="${xScale(77.2)}" y="${yScale(4.08)}" text-anchor="start" fill="#7ee2b8" font-size="10.5">目標域 (NISQA ≥ 3.60)</text>`;

    const showLabelIds = new Set(["input", "v82", "restore1200", "follow_breath", "v13_fullchain_native", "v14_1_full_mic_v3", "v15b_full_mic_v3", "v15c_full_mic_v3", "sidon", "deepfilternet3", "mossformer2_48k", "reference"]);
    const labelOffset = {
      input: [8, 4], v82: [-8, -8], restore1200: [-8, -8], follow_breath: [-8, 14],
      v13_fullchain_native: [-8, 4], v14_1_full_mic_v3: [-8, 14], v15b_full_mic_v3: [8, 14],
      v15c_full_mic_v3: [8, -8], sidon: [-8, -6], deepfilternet3: [-8, -8], mossformer2_48k: [-8, -8], reference: [-8, 14],
    };

    const ptsSvg = items
      .map((it) => {
        const cx = xScale(it.v5_score), cy = yScale(it.nisqa_54);
        const isHero = it.id === "v15c_full_mic_v3" || it.id === "v15b_full_mic_v3";
        const color = isHero ? "oklch(0.74 0.125 220)" : it.group === "reference" ? "oklch(0.73 0.14 155)" : it.group === "sota" ? "oklch(0.72 0.04 265)" : "oklch(0.58 0.02 255)";
        const r = isHero ? 7 : it.id === "reference" || it.id === "sidon" ? 6 : 4.5;
        const [dx, dy] = labelOffset[it.id] || [7, -6];
        const anchor = dx < 0 ? "end" : "start";
        const lbl = showLabelIds.has(it.id)
          ? `<text x="${cx + dx}" y="${cy + dy}" text-anchor="${anchor}" fill="${isHero ? "#ffffff" : "#b8c0cc"}" font-size="${isHero ? 11 : 10}" font-weight="${isHero ? 600 : 400}">${escHtml(it.short_name)}</text>`
          : "";
        return `<g class="chart-bar-hit" data-tip-title="${escHtml(it.name)}" data-tip-body="v5.0: ${it.v5_score.toFixed(1)} / NISQA: ${it.nisqa_54.toFixed(2)} / CER: ${it.wer_pct != null ? it.wer_pct.toFixed(1) + "%" : "未計測"}">
          <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="#101216" stroke-width="1.5" />
          ${lbl}
        </g>`;
      })
      .join("");

    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="v5.0 対 NISQA 散布図">${gridSvg}${zoneSvg}${ptsSvg}</svg>`;
    bindSvgTooltips(host);
  }

  function renderRtfBudget(data) {
    const host = $("chart-rtf-budget");
    const rtf = data.charts?.rtf_budget;
    if (!rtf) return;
    const bars = rtf.bars || [];
    const maxMs = 7.5, W = 600, H = 220, padL = 178, padR = 64, padT = 20, padB = 30;
    const cw = W - padL - padR, ch = H - padT - padB;
    const rowH = ch / bars.length;
    const xScale = (ms) => padL + (Math.min(ms, maxMs) / maxMs) * cw;

    const gridSvg = [0, 1, 2, 3.5, 5, 7]
      .map((t) => {
        const x = xScale(t);
        const isTarget = t === rtf.target_ms;
        return `<line x1="${x}" y1="${padT}" x2="${x}" y2="${H - padB}" stroke="${isTarget ? "oklch(0.73 0.14 155)" : "rgba(255,255,255,0.08)"}" stroke-width="${isTarget ? 2 : 1}" stroke-dasharray="${isTarget ? "4,3" : "2,3"}" />
                <text x="${x}" y="${H - 10}" text-anchor="middle" fill="${isTarget ? "#7ee2b8" : "#8e96a4"}" font-size="11" class="mono">${t}ms</text>`;
      })
      .join("") + `<text x="${xScale(rtf.target_ms)}" y="${padT - 6}" text-anchor="middle" fill="#7ee2b8" font-size="10.5">目標 3.5ms</text>`;

    const barsSvg = bars
      .map((b, i) => {
        const y = padT + i * rowH + 6, bh = Math.max(14, rowH - 12);
        let acc = 0;
        const segs = (b.segments || [])
          .map((s) => {
            const x = xScale(acc), w = xScale(acc + s.ms) - x;
            acc += s.ms;
            return `<rect x="${x}" y="${y}" width="${Math.max(2, w)}" height="${bh}" rx="3" fill="${s.color}" />`;
          })
          .join("");
        const endX = xScale(b.total_ms);
        return `<g class="chart-bar-hit" data-tip-title="${escHtml(b.label)}" data-tip-body="平均 ${b.total_ms.toFixed(2)} ms${b.p99_ms ? ` / p99 ${b.p99_ms.toFixed(2)} ms` : ""}">
          <text x="${padL - 8}" y="${y + bh * 0.7}" text-anchor="end" fill="#cfd6e2" font-size="11">${escHtml(cleanLabel(b.label))}</text>
          <rect x="${padL}" y="${y}" width="${cw}" height="${bh}" rx="3" fill="rgba(255,255,255,0.05)" />
          ${segs}
          <text x="${endX + 6}" y="${y + bh * 0.7}" fill="${b.total_ms <= 3.5 ? "#7ee2b8" : "#f28b82"}" font-size="11" class="mono">${b.total_ms.toFixed(2)}ms</text>
        </g>`;
      })
      .join("");

    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="CPU 処理時間予算">${gridSvg}${barsSvg}</svg>`;
    bindSvgTooltips(host);

    const macs = rtf.macs_breakdown || [];
    const totalM = (rtf.macs_total / 1e6).toFixed(2);
    $("macs-breakdown").innerHTML = `
      <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;font-size:0.75rem;color:var(--text-muted)">
        <span>1 ホップ演算量内訳（合計 <strong class="mono">${totalM}M MACs</strong>）</span>
        <span>GRU 時間占有: <strong class="mono">${rtf.gru_time_pct}%</strong></span>
      </div>
      <div class="macs-bar">${macs.map((m) => `<div style="width:${m.pct}%;background:${m.color}" title="${escHtml(m.name)}: ${m.pct}%"></div>`).join("")}</div>
      <div class="macs-legend">${macs.map((m) => `<span><i class="legend-dot" style="background:${m.color}"></i>${escHtml(m.name)} <strong class="mono">${m.pct}%</strong></span>`).join("")}</div>
    `;
  }

  function renderGraftingChart(data) {
    const host = $("chart-grafting");
    const gr = data.charts?.grafting_ceiling;
    if (!gr) return;
    const items = gr.items || [];
    const W = 600, H = 300, padL = 160, padR = 76, padT = 16, padB = 28;
    const cw = W - padL - padR, ch = H - padT - padB;
    const rowH = ch / items.length;
    const xScale = (v) => padL + ((Math.max(2.5, v) - 2.5) / 2.1) * cw;

    const gridSvg = [2.5, 3.0, 3.5, 4.0, 4.5]
      .map((t) => `<line x1="${xScale(t)}" y1="${padT}" x2="${xScale(t)}" y2="${H - padB}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="2,3" />
                   <text x="${xScale(t)}" y="${H - 8}" text-anchor="middle" fill="#8e96a4" font-size="11" class="mono">${t.toFixed(1)}</text>`)
      .join("") + `<line x1="${xScale(gr.baseline_nisqa)}" y1="${padT}" x2="${xScale(gr.baseline_nisqa)}" y2="${H - padB}" stroke="oklch(0.71 0.155 20)" stroke-dasharray="3,3" />`;

    const barsSvg = items
      .map((it, i) => {
        const y = padT + i * rowH + 2.5, bh = Math.max(8, rowH - 5);
        const bw = Math.max(2, xScale(it.nisqa) - padL);
        const fill = it.category === "target" || it.category === "ref" ? "oklch(0.73 0.14 155)" : it.category === "high" ? "oklch(0.74 0.125 220)" : "oklch(0.5 0.015 255)";
        return `<g class="chart-bar-hit" data-tip-title="${escHtml(it.label)}" data-tip-body="NISQA: ${it.nisqa.toFixed(2)} / v5: ${it.v5.toFixed(1)} / WER: ${it.wer.toFixed(1)}%">
          <text x="${padL - 8}" y="${y + bh * 0.78}" text-anchor="end" fill="#cfd6e2" font-size="10.5">${escHtml(it.label)}</text>
          <rect x="${padL}" y="${y}" width="${cw}" height="${bh}" rx="3" fill="rgba(255,255,255,0.05)" />
          <rect x="${padL}" y="${y}" width="${bw}" height="${bh}" rx="3" fill="${fill}" />
          <text x="${padL + bw + 5}" y="${y + bh * 0.78}" fill="#e6eaf0" font-size="10" class="mono">${it.nisqa.toFixed(2)}</text>
        </g>`;
      })
      .join("");

    host.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Grafting 上限診断">${gridSvg}${barsSvg}</svg>`;
    bindSvgTooltips(host);
  }

  /* ===== 6. 3つの壁 & 反証済み仮説 ===== */
  function renderDiagnosis(data) {
    const diag = data.plateau_diagnosis;
    if (!diag) return;

    $("walls-grid").innerHTML = (diag.walls || [])
      .map(
        (w) => `
      <article class="wall-card ${escHtml(w.severity)}">
        <div><span class="pill ${w.severity === "solved" ? "pill-ok" : w.severity === "critical" ? "pill-danger" : "pill-warn"}">${escHtml(w.num)}</span></div>
        <h3 class="wall-title">${escHtml(cleanLabel(w.title))}</h3>
        <div class="wall-headline">${escHtml(cleanLabel(w.headline))}</div>
        <p class="wall-summary">${escHtml(w.summary)}</p>
        <ul class="wall-evidence">${(w.evidence || []).map((e) => `<li>${escHtml(e)}</li>`).join("")}</ul>
        <div class="wall-next"><strong>次の手:</strong> ${escHtml(w.next_step)}</div>
      </article>`
      )
      .join("");

    $("refuted-list").innerHTML = (diag.refuted_hypotheses || [])
      .map(
        (r) => `
      <article class="refuted-item">
        <div class="refuted-item-top">
          <span class="refuted-hyp">${escHtml(r.hypothesis)}</span>
          <span class="pill pill-danger">${escHtml(r.result)}</span>
        </div>
        <div class="refuted-ev">${escHtml(r.evidence)}</div>
      </article>`
      )
      .join("");

    const ev = diag.eval_upgrade;
    if (ev) {
      $("eval-upgrade-card").innerHTML = `
        <p style="margin:0 0 8px;font-size:0.8rem;color:var(--text-muted)">${escHtml(ev.summary)}</p>
        <div class="eval-findings-grid">
          ${(ev.findings || [])
            .map(
              (f) => `
            <div class="eval-finding">
              <div class="eval-finding-title">${escHtml(f.label)}</div>
              <div class="eval-finding-num mono">${escHtml(f.numbers)}</div>
              <div class="eval-finding-desc">${escHtml(f.detail)}</div>
            </div>`
            )
            .join("")}
        </div>`;
    }
  }

  /* ===== 7. 世代進化 & v16 アーキテクチャ ===== */
  function renderGenerationArch(data) {
    const ga = data.generation_architecture;
    const tl = $("gen-timeline");
    const pg = $("v16-pillars-grid");
    if (ga && tl) {
      tl.innerHTML = (ga.timeline || [])
        .map(
          (g) => `
        <article class="gen-step ${g.state === "active" ? "active" : ""}">
          <span class="gen-step-name mono">${escHtml(g.gen)}</span>
          <span class="gen-step-title">${escHtml(g.title)}</span>
          <span class="gen-step-metrics mono">${escHtml(g.metrics)}</span>
          <p class="gen-step-summary">${escHtml(g.summary)}</p>
        </article>`
        )
        .join("");
    }
    if (ga && pg) {
      pg.innerHTML = (ga.pillars_v16 || [])
        .map(
          (p) => `
        <article class="pillar-card">
          <div class="pillar-head">
            <span class="pill pill-accent">${escHtml(p.num)}</span>
            <span class="pillar-budget mono">${escHtml(p.budget)}</span>
          </div>
          <h3 class="pillar-title">${escHtml(p.title)}</h3>
          <p class="pillar-summary">${escHtml(p.summary)}</p>
        </article>`
        )
        .join("");
    }

    // アーカイブ（旧 v13 Wave 1〜3）
    const audit = data.wave1_audit;
    const g0 = data.wave2_g0;
    const theory = data.v13_theory;
    if (audit) {
      const c = audit.counts || {};
      $("wave1-badges").innerHTML = `
        <span class="pill pill-danger mono">Critical ${c.critical ?? 0}</span>
        <span class="pill pill-warn mono">High ${c.high ?? 0}</span>
        <span class="pill pill-muted mono">計 ${audit.total ?? 0} 件</span>`;
      $("wave1-audit-box").innerHTML = `<div class="audit-findings-grid">
        ${(audit.top_findings || [])
          .map(
            (f) => `<article class="audit-finding-card">
              <strong style="font-size:0.82rem">${escHtml(f.title)}</strong>
              <ul class="audit-finding-list">${(f.details || []).map((d) => `<li>${escHtml(d)}</li>`).join("")}</ul>
            </article>`
          )
          .join("")}
      </div>`;
    }
    if (g0) {
      $("wave2-g0-box").innerHTML = `<div class="g0-disc-grid">
        ${(g0.discoveries || [])
          .map(
            (d) => `<article class="g0-disc-card">
              <span class="pill pill-muted mono">${escHtml(d.id)}</span>
              <div style="font-size:0.8rem;font-weight:600;margin-block:4px">${escHtml(d.headline)}</div>
              <p style="margin:0;font-size:0.75rem;color:var(--text-muted)">${escHtml(d.detail)}</p>
            </article>`
          )
          .join("")}
      </div>`;
    }
    if (theory) {
      $("wave1-theory-box").innerHTML = `<p style="font-size:0.78rem;color:var(--text-muted);margin-block:8px">${escHtml(theory.unified_diagnosis || "")}</p>`;
    }
  }

  /* ===== 8. トラッカー & コミット履歴（動的 Wave タブ） ===== */
  function renderTracker(data) {
    const all = data.v13_tracker || [];
    const doneCount = all.filter((x) => x.status === "done").length;
    const runCount = all.filter((x) => x.status === "in_progress").length;
    const sub = $("tracker-summary-sub");
    if (sub) sub.textContent = `完了 ${doneCount} 件 / 進行中 ${runCount} 件 / 全 ${all.length} 件`;

    const waves = Array.from(new Set(all.map((t) => t.wave).filter(Boolean))).reverse();
    const tabsEl = $("wave-filter-tabs");
    if (tabsEl) {
      const defs = [
        { key: "active", label: `進行中・最新 (${runCount})` },
        { key: "all", label: `すべて (${all.length})` },
        ...waves.map((w) => ({
          key: w,
          label: `${w} (${all.filter((x) => x.wave === w).length})`,
        })),
      ];
      tabsEl.innerHTML = defs
        .map(
          (d) => `<button type="button" class="tab-btn ${state.waveFilter === d.key ? "active" : ""}" data-wave="${escHtml(d.key)}" role="tab" aria-selected="${state.waveFilter === d.key}">${escHtml(d.label)}</button>`
        )
        .join("");
    }

    const filtered = all.filter((t) => {
      if (state.waveFilter === "all") return true;
      if (state.waveFilter === "active") return t.status === "in_progress" || String(t.wave || "").startsWith("Wave 6");
      return t.wave === state.waveFilter;
    });

    const stMap = {
      done: { label: "完了", cls: "pill-ok", bar: "oklch(0.73 0.14 155)" },
      in_progress: { label: "進行中", cls: "pill-accent", bar: "oklch(0.74 0.125 220)" },
      blocked: { label: "課題", cls: "pill-danger", bar: "oklch(0.71 0.155 20)" },
      planned: { label: "予定", cls: "pill-muted", bar: "oklch(0.6 0.01 255)" },
    };

    $("tracker-grid").innerHTML = filtered
      .slice()
      .reverse()
      .map((t) => {
        const st = stMap[t.status] || stMap.planned;
        const pct = Math.max(0, Math.min(100, Number(t.progress_pct || 0)));
        return `
        <article class="tracker-card">
          <div class="tracker-top">
            <span class="pill pill-muted">${escHtml(t.wave)}</span>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              ${t.eta && t.status === "in_progress" ? `<span class="pill pill-warn mono">${escHtml(t.eta)}</span>` : ""}
              <span class="pill ${st.cls}">${st.label}</span>
            </div>
          </div>
          <h3 class="tracker-title">${escHtml(cleanLabel(t.title))}</h3>
          <div class="tracker-metrics mono">${escHtml(cleanLabel(t.metrics || ""))}</div>
          <p class="tracker-summary">${escHtml(cleanLabel(t.summary || ""))}</p>
          <div class="tracker-prog-row">
            <div class="tracker-track"><div class="tracker-fill" style="width:${pct}%;background:${st.bar}"></div></div>
            <span class="mono" style="font-size:0.74rem">${pct}%</span>
          </div>
          <div class="tracker-meta mono">
            <span>${escHtml(t.owner || "--")}</span>
            <span>${escHtml(t.updated_at || "--")}</span>
          </div>
        </article>`;
      })
      .join("");

    const commits = data.recent_commits || [];
    $("commits-list").innerHTML = commits.length
      ? commits
          .map(
            (c) => `
          <li>
            <span class="commit-hash mono">${escHtml(c.hash)}</span>
            <span class="commit-date mono">${escHtml(c.date)}</span>
            <span class="commit-subj" title="${escHtml(c.subject)}">${escHtml(c.subject || "（件名なし）")}</span>
          </li>`
          )
          .join("")
      : "<li>コミット情報なし</li>";
  }

  /* ===== 9. 試聴スタジオ & 下部スティッキードック ===== */
  function getActiveAudioPack() {
    const a = state.audio;
    if (a.activePack === "local54" && a.packs.local54) return a.packs.local54;
    return a.packs.public || a.packs.local54 || null;
  }

  function getCurrentScene(pack) {
    if (!pack || !Array.isArray(pack.scenes) || !pack.scenes.length) return null;
    return pack.scenes.find((s) => s.id === state.audio.sceneId) || pack.scenes[0];
  }

  function getModelMeta(pack, modelId) {
    if (pack && Array.isArray(pack.models)) {
      const m = pack.models.find((x) => x.id === modelId);
      if (m) return m;
    }
    const lb = state.data && Array.isArray(state.data.leaderboard) ? state.data.leaderboard : [];
    const lbItem = lb.find((x) => x.id === modelId);
    if (lbItem) {
      return { id: lbItem.id, label: lbItem.name, short_name: lbItem.short_name || lbItem.name, group: lbItem.group || "ours", note: lbItem.note || "" };
    }
    return { id: modelId, label: modelId, short_name: modelId, group: "ours", note: "" };
  }

  function getExcludedMap(pack) {
    const base = { ...DEFAULT_EXCLUDED_MODELS };
    if (pack && pack.excluded_models && typeof pack.excluded_models === "object") {
      for (const [k, v] of Object.entries(pack.excluded_models)) base[k] = String(v);
    }
    return base;
  }

  function getOrCreateAudioEl(url) {
    let el = state.audio.pool.get(url);
    if (!el) {
      el = new Audio();
      el.preload = "auto";
      el.src = url;
      state.audio.pool.set(url, el);
    }
    el.loop = state.audio.loop;
    el.volume = state.audio.volume;
    return el;
  }

  function updateMiniDockVisibility() {
    const dock = $("mini-dock");
    if (!dock) return;
    const pack = getActiveAudioPack();
    if (!pack) {
      dock.classList.add("hidden");
      return;
    }
    const show = isMobileInit() || state.audio.isPlaying || !state.audio.transportInView;
    dock.classList.toggle("hidden", !show);
  }

  function updateSeekUi() {
    const cur = state.audio.currentEl;
    const seek = $("audio-seek"), tCur = $("audio-time-cur"), tDur = $("audio-time-dur");
    const fill = $("mini-dock-fill"), dockScene = $("dock-scene-time");
    if (!cur || !seek || !tCur || !tDur) return;
    const dur = Number.isFinite(cur.duration) && cur.duration > 0 ? cur.duration : 0;
    const ct = Number.isFinite(cur.currentTime) ? cur.currentTime : 0;
    tCur.textContent = fmtTimeSec(ct);
    tDur.textContent = fmtTimeSec(dur);
    if (!state.audio.seeking && dur > 0) seek.value = String(Math.round((ct / dur) * 1000));
    if (fill) fill.style.inlineSize = dur > 0 ? `${(ct / dur) * 100}%` : "0%";
    if (dockScene) {
      const scene = getCurrentScene(getActiveAudioPack());
      dockScene.textContent = `${scene ? (scene.title || scene.id) : "--"} · ${fmtTimeSec(ct)} / ${fmtTimeSec(dur)}`;
    }
  }

  function startSeekLoop() {
    if (state.audio.rafId) cancelAnimationFrame(state.audio.rafId);
    const tick = () => {
      updateSeekUi();
      if (state.audio.isPlaying) {
        state.audio.rafId = requestAnimationFrame(tick);
      } else {
        state.audio.rafId = null;
      }
    };
    state.audio.rafId = requestAnimationFrame(tick);
  }

  function updateTransportButtonsUi() {
    const btnPlay = $("btn-audio-play"), dockPlay = $("dock-btn-play");
    const playLabel = state.audio.isPlaying ? "一時停止" : "再生";
    if (btnPlay) {
      btnPlay.textContent = playLabel;
      btnPlay.classList.toggle("playing", state.audio.isPlaying);
    }
    if (dockPlay) {
      dockPlay.textContent = playLabel;
      dockPlay.classList.toggle("playing", state.audio.isPlaying);
    }
    const btnLoop = $("btn-audio-loop");
    if (btnLoop) {
      btnLoop.classList.toggle("active", state.audio.loop);
      btnLoop.setAttribute("aria-pressed", String(state.audio.loop));
    }

    const pack = getActiveAudioPack();
    const scene = getCurrentScene(pack);
    if (pack && scene && state.audio.modelId) {
      const meta = getModelMeta(pack, state.audio.modelId);
      const tr = scene.tracks ? scene.tracks[state.audio.modelId] : null;
      if ($("np-model-name")) $("np-model-name").textContent = cleanLabel(meta.short_name || meta.label || state.audio.modelId);
      if ($("dock-model-name")) $("dock-model-name").textContent = cleanLabel(meta.short_name || meta.label || state.audio.modelId);
      if ($("np-model-stats") && tr) {
        const parts = [];
        if (tr.v5_score != null) parts.push(`場面 v5.0: ${Number(tr.v5_score).toFixed(1)}`);
        if (tr.rms_dbfs != null) parts.push(`RMS ${Number(tr.rms_dbfs).toFixed(1)} dBFS`);
        $("np-model-stats").textContent = parts.join(" / ");
      }
      const mA = getModelMeta(pack, state.audio.slotA);
      const mB = getModelMeta(pack, state.audio.slotB);
      if ($("ab-slot-summary")) {
        $("ab-slot-summary").textContent = `A: ${cleanLabel(mA.short_name || state.audio.slotA)} / B: ${cleanLabel(mB.short_name || state.audio.slotB)}`;
      }
    }

    document.querySelectorAll(".model-listen-chip").forEach((el) => {
      el.classList.toggle("active", el.getAttribute("data-model-id") === state.audio.modelId);
    });
    document.querySelectorAll(".btn-lb-listen").forEach((btn) => {
      const isNow = btn.getAttribute("data-listen-model") === state.audio.modelId && state.audio.isPlaying;
      btn.classList.toggle("playing-now", isNow);
      btn.textContent = isNow ? "再生中" : "試聴";
    });
    updateMiniDockVisibility();
  }

  function switchAudioTrack(sceneId, modelId, { preserveTime = true, autoPlay = null } = {}) {
    const pack = getActiveAudioPack();
    if (!pack) return;
    const scene = (pack.scenes || []).find((s) => s.id === sceneId) || pack.scenes[0];
    if (!scene || !scene.tracks) return;
    const availIds = Object.keys(scene.tracks);
    if (!availIds.length) return;
    const nextModel = scene.tracks[modelId] ? modelId : availIds[0];
    const tr = scene.tracks[nextModel];
    const url = typeof tr === "string" ? tr : tr.url;
    if (!url) return;

    const prevEl = state.audio.currentEl;
    const savedTime = preserveTime && prevEl && Number.isFinite(prevEl.currentTime) ? prevEl.currentTime : 0;
    const shouldPlay = autoPlay !== null ? Boolean(autoPlay) : state.audio.isPlaying;
    if (prevEl && prevEl.src !== new URL(url, window.location.href).href) {
      try { prevEl.pause(); } catch (_e) {}
    }

    const nextEl = getOrCreateAudioEl(url);
    state.audio.sceneId = scene.id;
    state.audio.modelId = nextModel;
    state.audio.currentEl = nextEl;
    nextEl.onended = () => {
      if (!state.audio.loop) {
        state.audio.isPlaying = false;
        updateTransportButtonsUi();
        updateSeekUi();
      }
    };

    const syncAndPlay = () => {
      const dur = Number.isFinite(nextEl.duration) && nextEl.duration > 0 ? nextEl.duration : 0;
      if (preserveTime && savedTime > 0 && dur > 0) nextEl.currentTime = Math.min(savedTime, Math.max(0, dur - 0.05));
      else if (!preserveTime) nextEl.currentTime = 0;
      updateSeekUi();
      if (shouldPlay) {
        const p = nextEl.play();
        state.audio.isPlaying = true;
        startSeekLoop();
        updateTransportButtonsUi();
        if (p && typeof p.catch === "function") p.catch(() => { state.audio.isPlaying = false; updateTransportButtonsUi(); });
      } else {
        state.audio.isPlaying = false;
        updateTransportButtonsUi();
      }
    };

    if (nextEl.readyState >= 1) syncAndPlay();
    else {
      const onReady = () => { nextEl.removeEventListener("loadedmetadata", onReady); if (state.audio.currentEl === nextEl) syncAndPlay(); };
      nextEl.addEventListener("loadedmetadata", onReady);
      if (shouldPlay) { const p = nextEl.play(); if (p && typeof p.catch === "function") p.catch(() => {}); }
    }
    updateTransportButtonsUi();
  }

  function togglePlayPause() {
    const el = state.audio.currentEl;
    if (!el) return;
    if (state.audio.isPlaying) {
      el.pause();
      state.audio.isPlaying = false;
      updateTransportButtonsUi();
    } else {
      const p = el.play();
      state.audio.isPlaying = true;
      startSeekLoop();
      updateTransportButtonsUi();
      if (p && typeof p.catch === "function") p.catch(() => { state.audio.isPlaying = false; updateTransportButtonsUi(); });
    }
  }

  function toggleAB() {
    if (!state.audio.sceneId) return;
    const target = state.audio.modelId === state.audio.slotA ? state.audio.slotB : state.audio.slotA;
    switchAudioTrack(state.audio.sceneId, target, { preserveTime: true, autoPlay: state.audio.isPlaying });
  }

  function matchesModelFilter(mid, group, filterKey) {
    if (filterKey === "all") return true;
    if (filterKey === "featured") return FEATURED_MODEL_IDS.includes(mid);
    if (filterKey === "v15") return String(mid).startsWith("v15");
    if (filterKey === "v14") return String(mid).startsWith("v14");
    if (filterKey === "sota") return group === "sota";
    if (filterKey === "legacy") return !String(mid).startsWith("v15") && !String(mid).startsWith("v14") && group !== "sota" && group !== "reference" && group !== "baseline";
    return true;
  }

  function renderListeningStudio() {
    const emptyEl = $("listening-empty"), studioEl = $("listening-studio");
    const pack = getActiveAudioPack();
    if (!emptyEl || !studioEl) return;

    const hasBoth = Boolean(state.audio.packs.public && state.audio.packs.local54);
    const swEl = $("listening-pack-switch");
    if (swEl) {
      swEl.classList.toggle("hidden", !hasBoth);
      swEl.querySelectorAll(".tab-btn").forEach((b) => {
        const active = b.getAttribute("data-pack") === state.audio.activePack;
        b.classList.toggle("active", active);
        b.setAttribute("aria-selected", String(active));
      });
    }
    if ($("listening-source-badge") && pack) {
      const cnt = (pack.scenes || []).length;
      const mCnt = (pack.models || []).length;
      $("listening-source-badge").textContent = pack.mode === "local_all54" ? `ローカル ${cnt} 場面` : `公開 ${cnt} 場面・${mCnt} モデル`;
    }

    if (!pack || !Array.isArray(pack.scenes) || !pack.scenes.length) {
      emptyEl.classList.remove("hidden");
      studioEl.classList.add("hidden");
      updateMiniDockVisibility();
      return;
    }

    emptyEl.classList.add("hidden");
    studioEl.classList.remove("hidden");

    const scene = getCurrentScene(pack);
    state.audio.sceneId = scene.id;
    const availIds = Object.keys(scene.tracks || {});
    if (!state.audio.modelId || !scene.tracks[state.audio.modelId]) {
      state.audio.modelId = scene.tracks.v15c_full_mic_v3 ? "v15c_full_mic_v3" : scene.tracks.v15b_full_mic_v3 ? "v15b_full_mic_v3" : availIds[0];
    }
    if (!scene.tracks[state.audio.slotA]) state.audio.slotA = scene.tracks.input ? "input" : availIds[0];
    if (!scene.tracks[state.audio.slotB]) state.audio.slotB = scene.tracks.v15c_full_mic_v3 ? "v15c_full_mic_v3" : availIds[Math.min(1, availIds.length - 1)];
    if (!state.audio.currentEl && state.audio.modelId) {
      switchAudioTrack(scene.id, state.audio.modelId, { preserveTime: false, autoPlay: false });
    }

    // ローカル 54 場面フィルタ
    const isLocal = pack.mode === "local_all54" || pack.scenes.length > 10;
    const lfEl = $("listening-local-filter");
    let visibleScenes = pack.scenes;
    if (lfEl) {
      lfEl.classList.toggle("hidden", !isLocal);
      if (isLocal) {
        const cats = Array.from(new Set(pack.scenes.map((s) => s.category || "other")));
        $("listening-cat-tabs").innerHTML = [`<button type="button" class="tab-btn ${state.audio.localCategory === "all" ? "active" : ""}" data-lcat="all">すべて (${pack.scenes.length})</button>`]
          .concat(cats.map((c) => `<button type="button" class="tab-btn ${state.audio.localCategory === c ? "active" : ""}" data-lcat="${escHtml(c)}">${escHtml(c)}</button>`))
          .join("");
        const q = (state.audio.localSearch || "").trim().toLowerCase();
        visibleScenes = pack.scenes.filter((s) => {
          if (state.audio.localCategory !== "all" && (s.category || "other") !== state.audio.localCategory) return false;
          if (q && !`${s.id} ${s.title || ""} ${s.category || ""} ${s.highlight || ""}`.toLowerCase().includes(q)) return false;
          return true;
        });
      }
    }

    // シチュエーションタブ
    $("listening-scene-tabs").innerHTML = visibleScenes
      .map(
        (s) => `<button type="button" class="scene-tab-btn ${s.id === scene.id ? "active" : ""}" data-scene-id="${escHtml(s.id)}" role="tab" aria-selected="${s.id === scene.id}">
          <span>${escHtml(s.title || s.id)}</span>
          ${s.duration_sec != null ? `<span class="mono" style="font-size:0.7rem;color:var(--text-dim)">${Number(s.duration_sec).toFixed(1)}s</span>` : ""}
        </button>`
      )
      .join("");

    // シチュエーション説明
    $("listening-scene-meta").innerHTML = `
      <div class="scene-meta-head">
        <span class="scene-meta-title">${escHtml(scene.title || scene.id)} <span class="code-id-badge mono">${escHtml(scene.id)}</span></span>
        ${scene.bandwidth_hz ? `<span class="pill pill-accent mono">${(Number(scene.bandwidth_hz) / 1000).toFixed(1)} kHz</span>` : ""}
      </div>
      <p class="scene-meta-desc"><strong>聴きどころ:</strong> ${escHtml(scene.highlight || "ノイズ抑制・残響低減・声の自然さの違いを同じ位置で聴き比べできます。")}</p>
      <div class="scene-meta-credit">出典: ${escHtml(scene.license || pack.license_notice || "CC-BY-4.0 / CC0-1.0 / 物理合成")}</div>`;

    // ワンタップ A/B プリセット
    const presets = [
      { label: "未処理 vs v15-C", a: "input", b: "v15c_full_mic_v3" },
      { label: "v14.1 vs v15-C", a: "v14_1_full_mic_v3", b: "v15c_full_mic_v3" },
      { label: "v15-B vs v15-C", a: "v15b_full_mic_v3", b: "v15c_full_mic_v3" },
      { label: "正解 vs v15-C", a: "reference", b: "v15c_full_mic_v3" },
    ].filter((pr) => scene.tracks[pr.a] && scene.tracks[pr.b]);
    $("ab-presets-row").innerHTML = `<span class="ab-preset-label">比較セット:</span>` +
      presets.map((pr) => `<button type="button" class="ab-preset-btn" data-ab-a="${pr.a}" data-ab-b="${pr.b}">${escHtml(pr.label)}</button>`).join("");

    // モデルフィルタタブ active 更新
    document.querySelectorAll("#listening-model-filter .tab-btn").forEach((b) => {
      const act = b.getAttribute("data-mfilter") === state.audio.modelFilter;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", String(act));
    });

    // モデルチップ描画
    const modelOrder = Array.isArray(pack.models) && pack.models.length
      ? pack.models.map((m) => m.id).filter((id) => scene.tracks && scene.tracks[id])
      : availIds;
    const filteredIds = modelOrder.filter((mid) => {
      const m = getModelMeta(pack, mid);
      return matchesModelFilter(mid, m.group, state.audio.modelFilter);
    });
    const listToShow = filteredIds.length ? filteredIds : modelOrder;

    $("listening-model-groups").innerHTML = `
      <div class="listening-model-grid">
        ${listToShow
          .map((mid) => {
            const m = getModelMeta(pack, mid);
            const tr = scene.tracks[mid];
            const scoreTxt = tr && tr.v5_score != null ? `v5.0 ${Number(tr.v5_score).toFixed(1)}` : mid;
            const abTags =
              (state.audio.slotA === mid ? '<span class="ab-tag ab-tag-a">A</span>' : "") +
              (state.audio.slotB === mid ? '<span class="ab-tag ab-tag-b">B</span>' : "");
            return `
            <button type="button" class="model-listen-chip ${mid === state.audio.modelId ? "active" : ""}" data-model-id="${escHtml(mid)}">
              <div class="model-listen-chip-top">
                <span class="model-listen-name">${escHtml(cleanLabel(m.short_name || m.label))}</span>
                <span style="display:inline-flex;gap:3px">${abTags}</span>
              </div>
              <div class="model-listen-meta mono">
                <span>${escHtml(scoreTxt)}</span>
                ${tr && tr.rms_dbfs != null ? `<span>${Number(tr.rms_dbfs).toFixed(0)} dB</span>` : ""}
              </div>
            </button>`;
          })
          .join("")}
      </div>`;

    const exMap = getExcludedMap(pack);
    $("listening-excluded-note").innerHTML = `<span><strong>非掲載理由:</strong></span>` +
      Object.entries(exMap).map(([k, v]) => `<span><strong>${escHtml(k)}</strong>: ${escHtml(v)}</span>`).join("");

    updateTransportButtonsUi();
    updateSeekUi();
    if (state.data) renderLeaderboard(state.data);
  }

  async function fetchAudioManifests() {
    const tryJson = async (url) => {
      try {
        const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
        if (!res.ok) return null;
        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (ct && !ct.includes("json") && !ct.includes("text/plain")) return null;
        return await res.json();
      } catch (_e) { return null; }
    };
    const [pubData, localData] = await Promise.all([tryJson("./audio_manifest.json"), tryJson("/local_audio/manifest.json")]);
    state.audio.packs.public = pubData && Array.isArray(pubData.scenes) ? pubData : null;
    state.audio.packs.local54 = localData && Array.isArray(localData.scenes) ? localData : null;
    if (!state.audio.packs.public && state.audio.packs.local54) state.audio.activePack = "local54";
    renderListeningStudio();
  }

  /* ===== 全体描画・データ取得・イベント ===== */
  function renderAll(data) {
    state.data = data;
    renderHeader(data);
    renderLiveEta(data);
    renderLeaderboard(data);
    renderAstra(data);
    renderV5BarChart(data);
    renderV5NisqaScatter(data);
    renderRtfBudget(data);
    renderGraftingChart(data);
    renderDiagnosis(data);
    renderGenerationArch(data);
    renderTracker(data);
    if (getActiveAudioPack()) renderListeningStudio();
  }

  async function fetchStatus() {
    const errEl = $("error-banner");
    try {
      const res = await fetch(`./status.json?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      errEl.classList.add("hidden");
      renderAll(data);
    } catch (err) {
      errEl.textContent = `status.json の読み込みに失敗しました: ${err.message}`;
      errEl.classList.remove("hidden");
    }
  }

  function setAutoRefresh(sec) {
    state.refreshSec = sec;
    if (state.timerId) { clearInterval(state.timerId); state.timerId = null; }
    if (sec > 0) state.timerId = setInterval(fetchStatus, sec * 1000);
    document.querySelectorAll(".reload-group .seg-btn").forEach((b) => {
      const active = Number(b.getAttribute("data-refresh-sec")) === sec;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
  }

  function bindEvents() {
    // ビュー切替
    $("view-nav").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-view]");
      if (btn) applyViewFilter(btn.getAttribute("data-view"));
    });

    // ヘッダー更新
    $("btn-refresh").addEventListener("click", () => { fetchStatus(); fetchAudioManifests(); });
    document.querySelectorAll(".reload-group .seg-btn").forEach((b) => {
      b.addEventListener("click", () => setAutoRefresh(Number(b.getAttribute("data-refresh-sec") || 0)));
    });

    // リーダーボード切替・ソート・展開
    $("lb-filter-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-group]");
      if (!btn) return;
      state.lbGroup = btn.getAttribute("data-group");
      document.querySelectorAll("#lb-filter-tabs .tab-btn").forEach((b) => {
        const act = b === btn;
        b.classList.toggle("active", act);
        b.setAttribute("aria-selected", String(act));
      });
      if (state.data) renderLeaderboard(state.data);
    });

    $("btn-lb-cards").addEventListener("click", () => { state.lbMode = "cards"; state.lbModeManual = true; if (state.data) renderLeaderboard(state.data); });
    $("btn-lb-table").addEventListener("click", () => { state.lbMode = "table"; state.lbModeManual = true; if (state.data) renderLeaderboard(state.data); });

    $("lb-sort-select").addEventListener("change", (e) => {
      const [k, d] = String(e.target.value).split(":");
      state.lbSortKey = k;
      state.lbSortDir = d || "desc";
      if (state.data) renderLeaderboard(state.data);
    });

    document.querySelectorAll("#leaderboard-table th.sortable").forEach((th) => {
      th.addEventListener("click", () => {
        const k = th.getAttribute("data-sort");
        if (state.lbSortKey === k) state.lbSortDir = state.lbSortDir === "asc" ? "desc" : "asc";
        else { state.lbSortKey = k; state.lbSortDir = k === "wer_pct" || k === "cpu_ms_mean" || k === "name" ? "asc" : "desc"; }
        if (state.data) renderLeaderboard(state.data);
      });
    });

    const handleLbClick = (e) => {
      const listenBtn = e.target.closest("[data-listen-model]");
      if (listenBtn) {
        e.stopPropagation();
        const mid = listenBtn.getAttribute("data-listen-model");
        const pack = getActiveAudioPack();
        const scene = getCurrentScene(pack);
        if (pack && scene && scene.tracks[mid]) {
          if (state.audio.modelId === mid && state.audio.isPlaying) togglePlayPause();
          else switchAudioTrack(scene.id, mid, { preserveTime: true, autoPlay: true });
        }
        return;
      }
      const expBtn = e.target.closest("[data-expand-id]");
      if (expBtn) {
        const id = expBtn.getAttribute("data-expand-id");
        if (state.expandedIds.has(id)) state.expandedIds.delete(id);
        else state.expandedIds.add(id);
        if (state.data) renderLeaderboard(state.data);
        return;
      }
      const row = e.target.closest("tr.lb-row");
      if (row) {
        const id = row.getAttribute("data-id");
        if (state.expandedIds.has(id)) state.expandedIds.delete(id);
        else state.expandedIds.add(id);
        if (state.data) renderLeaderboard(state.data);
      }
    };
    $("leaderboard-tbody").addEventListener("click", handleLbClick);
    $("leaderboard-cards").addEventListener("click", handleLbClick);

    // 画面幅リサイズ時の自動カード/表追従（手動切替前のみ）
    window.addEventListener("resize", () => {
      if (!state.lbModeManual && state.data) {
        const next = isMobileInit() ? "cards" : "table";
        if (next !== state.lbMode) { state.lbMode = next; renderLeaderboard(state.data); }
      }
      updateMiniDockVisibility();
    });

    // トラッカー Wave フィルタ
    $("wave-filter-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-wave]");
      if (!btn) return;
      state.waveFilter = btn.getAttribute("data-wave");
      if (state.data) renderTracker(state.data);
    });

    // 試聴スタジオイベント
    $("listening-pack-switch").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-pack]");
      if (!btn) return;
      state.audio.activePack = btn.getAttribute("data-pack");
      state.audio.sceneId = null;
      renderListeningStudio();
    });

    $("listening-scene-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-scene-id]");
      if (!btn) return;
      const sid = btn.getAttribute("data-scene-id");
      switchAudioTrack(sid, state.audio.modelId, { preserveTime: false, autoPlay: state.audio.isPlaying });
      renderListeningStudio();
    });

    $("listening-local-filter").addEventListener("input", (e) => {
      if (e.target.id === "listening-scene-search") { state.audio.localSearch = e.target.value; renderListeningStudio(); }
    });
    $("listening-cat-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-lcat]");
      if (btn) { state.audio.localCategory = btn.getAttribute("data-lcat"); renderListeningStudio(); }
    });

    $("listening-model-filter").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mfilter]");
      if (btn) { state.audio.modelFilter = btn.getAttribute("data-mfilter"); renderListeningStudio(); }
    });

    $("listening-model-groups").addEventListener("click", (e) => {
      const chip = e.target.closest("[data-model-id]");
      if (!chip) return;
      switchAudioTrack(state.audio.sceneId, chip.getAttribute("data-model-id"), { preserveTime: true, autoPlay: state.audio.isPlaying });
    });

    $("ab-presets-row").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ab-a]");
      if (!btn) return;
      state.audio.slotA = btn.getAttribute("data-ab-a");
      state.audio.slotB = btn.getAttribute("data-ab-b");
      switchAudioTrack(state.audio.sceneId, state.audio.slotB, { preserveTime: true, autoPlay: state.audio.isPlaying });
      renderListeningStudio();
    });

    $("btn-audio-play").addEventListener("click", togglePlayPause);
    $("dock-btn-play").addEventListener("click", togglePlayPause);
    $("btn-audio-restart").addEventListener("click", () => {
      if (state.audio.currentEl) { state.audio.currentEl.currentTime = 0; updateSeekUi(); }
    });
    $("btn-audio-loop").addEventListener("click", () => {
      state.audio.loop = !state.audio.loop;
      if (state.audio.currentEl) state.audio.currentEl.loop = state.audio.loop;
      updateTransportButtonsUi();
    });
    $("btn-set-a").addEventListener("click", () => { if (state.audio.modelId) { state.audio.slotA = state.audio.modelId; renderListeningStudio(); } });
    $("btn-set-b").addEventListener("click", () => { if (state.audio.modelId) { state.audio.slotB = state.audio.modelId; renderListeningStudio(); } });
    $("btn-ab-toggle").addEventListener("click", toggleAB);
    $("dock-btn-ab").addEventListener("click", toggleAB);

    const seek = $("audio-seek");
    seek.addEventListener("input", () => {
      state.audio.seeking = true;
      const el = state.audio.currentEl;
      if (el && Number.isFinite(el.duration) && el.duration > 0) {
        $("audio-time-cur").textContent = fmtTimeSec((Number(seek.value) / 1000) * el.duration);
      }
    });
    seek.addEventListener("change", () => {
      const el = state.audio.currentEl;
      if (el && Number.isFinite(el.duration) && el.duration > 0) {
        el.currentTime = (Number(seek.value) / 1000) * el.duration;
      }
      state.audio.seeking = false;
      updateSeekUi();
    });

    $("audio-volume").addEventListener("input", (e) => {
      state.audio.volume = Number(e.target.value);
      if (state.audio.currentEl) state.audio.currentEl.volume = state.audio.volume;
    });

    // トランスポート可視監視（PC でスクロールして離れたときにミニドック表示）
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        state.audio.transportInView = entries[0]?.isIntersecting ?? true;
        updateMiniDockVisibility();
      }, { threshold: 0.1 });
      const trEl = $("listening-transport");
      if (trEl) io.observe(trEl);
    }

    // SVG 以外のタップでツールチップを閉じる
    document.addEventListener("click", (e) => {
      if (!e.target.closest(".chart-bar-hit")) hideTooltip();
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    fetchStatus();
    fetchAudioManifests();
  });
})();
