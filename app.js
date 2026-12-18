/**
 * ClearVoice Studio 研究・学習進捗ダッシュボード フロントエンド (v1.2)
 * 外部ライブラリ不使用（Vanilla JS + インライン SVG）
 */
(function () {
  "use strict";

  const STATE = {
    data: null,
    selectedLossKey: "tot",
    selectedBenchMetric: "stress10_clean_stem",
    selectedSuiteKey: "stress10_clean_stem",
    suiteModelSelection: {},
    scenarioBaseModel: null,
    scenarioTargetModel: null,
    showAllScenarioCols: false,
    vetoSimCategories: new Set(),
    expandedScenarioId: null,
    expandedDetailModelId: null,
    refreshIntervalSec: 60,
    refreshTimerId: null,
    fetchController: null,
    fetchSeq: 0,
    lastFetchAt: 0,
    lastDataSignature: null,
    chartSize: { W: 800, H: 260 },
    chartContext: null,
    lastHoverStep: null,
    resizeRafId: null,
  };

  const AXIS_META = [
    { key: "naturalness", short: "Nat", label: "Naturalness" },
    { key: "cleanliness", short: "Cln", label: "Cleanliness" },
    { key: "dereverb_quality", short: "Der", label: "Dereverb" },
    { key: "timbre_fidelity", short: "Tim", label: "Timbre" },
    { key: "continuity", short: "Con", label: "Continuity" },
    { key: "dynamics", short: "Dyn", label: "Dynamics" },
  ];

  const DEFAULT_AXIS_VETO_FLOORS = {
    naturalness: 55.0,
    cleanliness: 51.0,
    dereverb_quality: 71.5,
    timbre_fidelity: 55.0,
    continuity: 62.5,
    dynamics: 55.5,
  };

  const LOSS_KEYS = ["tot", "rec", "harm", "vad", "s1k", "rev", "tim", "cln", "disc", "lr"];

  const LOSS_LABELS = {
    tot: "Total Loss (tot)",
    rec: "Complex Spec (rec)",
    harm: "3-Stem MR-STFT (harm)",
    vad: "Silence/Excess (vad)",
    s1k: "Magnitude (s1k)",
    rev: "Dereverb / R+N (rev)",
    tim: "Perceptual / SSL (tim)",
    cln: "HF Floor / Clean (cln)",
    disc: "GAN Discriminator (disc)",
    lr: "Learning Rate (lr)",
  };

  const DEFAULT_V8_LOSS_GUIDES = {
    tot: {
      title: "tot（総合損失）",
      desc: "v8.0 Global9-UC 全損失の重み付き合計。0.22 未満で良好。",
      goodMax: 0.22,
      convMax: 0.32,
      goodText: "< 0.22",
      convText: "0.22〜0.32",
      warnText: "> 0.32",
    },
    rec: {
      title: "rec（複素スペクトル再構成）",
      desc: "クリーン音声の複素 STFT 忠実度（l_comp）。位相・明瞭度に直結。",
      goodMax: 0.075,
      convMax: 0.105,
      goodText: "< 0.075",
      convText: "0.075〜0.105",
      warnText: "> 0.105",
    },
    harm: {
      title: "harm（3-Stem 独立 MR-STFT）",
      desc: "多重解像度 STFT による倍音・輪郭の再現性（l_stem_mrstft）。",
      goodMax: 0.15,
      convMax: 0.23,
      goodText: "< 0.15",
      convText: "0.15〜0.23",
      warnText: "> 0.23",
    },
    vad: {
      title: "vad（無音床・過抑圧バランス）",
      desc: "無音区間の残留雑音と過剰ゲート抑制のバランス（l_sil_exc）。",
      goodMax: 0.015,
      convMax: 0.035,
      goodText: "< 0.015",
      convText: "0.015〜0.035",
      warnText: "> 0.035",
    },
    s1k: {
      title: "s1k（振幅スペクトル）",
      desc: "振幅スペクトル誤差（l_mag）。低中域の雑音抑圧と声量安定に直結。",
      goodMax: 0.028,
      convMax: 0.045,
      goodText: "< 0.028",
      convText: "0.028〜0.045",
      warnText: "> 0.045",
    },
    rev: {
      title: "rev（残響・雑音分離）",
      desc: "3-Stem 残響・雑音分離誤差（l_rn）。浴室・部屋反響の除去性能に直結。",
      goodMax: 0.065,
      convMax: 0.12,
      goodText: "< 0.065",
      convText: "0.065〜0.12",
      warnText: "> 0.12",
    },
    tim: {
      title: "tim（知覚・SSL 音色整合）",
      desc: "SSL / Judge 特徴量による音色・自然さ整合（l_judge / l_ssl）。",
      goodMax: 0.11,
      convMax: 0.18,
      goodText: "< 0.11",
      convText: "0.11〜0.18",
      warnText: "> 0.18",
    },
    cln: {
      title: "cln（高域休止床・クリーン保護）",
      desc: "4〜20 kHz 独立休止床（l_hf_floor）。0.0001〜0.004 が理想。常時 0 張り付きは過抑圧・飽和の兆候。",
      goodMin: 0.0001,
      goodMax: 0.004,
      convMax: 0.015,
      zeroSaturateWarn: true,
      goodText: "0.0001〜0.004",
      convText: "0.004〜0.015",
      warnText: "> 0.015 / 常時0張り付き",
    },
    disc: {
      title: "disc（GAN 識別器損失）",
      desc: "P2B 先行学習〜P3 の Discriminator 損失（0.50〜1.98 で均衡すれば健全）。",
      goodMin: 0.5,
      goodMax: 1.98,
      convMax: 2.15,
      goodText: "0.50〜1.98",
      convText: "1.98〜2.15",
      warnText: "> 2.15 / < 0.50",
    },
    lr: {
      title: "lr（学習率スケジュール）",
      desc: "スケジューラによる現在の学習率推移（参照値・評価対象外）。",
      infoOnly: true,
      goodText: "スケジュール参照",
      convText: "—",
      warnText: "—",
    },
  };

  const BENCH_METRIC_META = {
    stress10_clean_stem: { label: "Stress-10 (clean_stem)", unit: "%", defaultMax: 100, lowerBetter: false },
    stress10_v62_neutral: { label: "Stress-10 (v62_neutral)", unit: "%", defaultMax: 100, lowerBetter: false },
    rw_all: { label: "Real-World 28 All", unit: "%", defaultMax: 100, lowerBetter: false },
    rw_unpaired: { label: "Real-World Unpaired 14", unit: "%", defaultMax: 100, lowerBetter: false },
    rtf_bwe_active: { label: "1T INT8 RTF (BWE実発火)", unit: "", defaultMax: 0.45, lowerBetter: true },
    sqnr_db: { label: "INT8 SQNR", unit: " dB", defaultMax: 55, lowerBetter: false },
  };

  function el(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtNum(val, digits = 1, suffix = "") {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return "—";
    }
    return Number(val).toFixed(digits) + suffix;
  }

  function fmtMetricVal(key, val, compact = false) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return "—";
    }
    const num = Number(val);
    if (key === "lr") {
      return num.toExponential(2);
    }
    if (key === "cln") {
      return num.toFixed(4);
    }
    return compact ? num.toFixed(3) : num.toFixed(4);
  }

  function fmtAxisVal(v, ySpan, key) {
    if (key === "lr") {
      return v === 0 ? "0" : v.toExponential(1);
    }
    if (ySpan < 0.005) {
      return v.toFixed(4);
    }
    if (ySpan < 0.05) {
      return v.toFixed(3);
    }
    if (ySpan < 10) {
      return v.toFixed(2);
    }
    return v.toFixed(1);
  }

  function formatStageShort(stage) {
    if (!stage) return "";
    let s = String(stage).trim();
    s = s.replace(/^Phase(\d+)[_\s-]*/i, "P$1:");
    if (s.length > 18) {
      s = s.slice(0, 17) + "…";
    }
    return s;
  }

  function fmtDuration(sec) {
    if (sec === null || sec === undefined || sec < 0) return "--";
    const s = Math.round(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}時間${String(m).padStart(2, "0")}分`;
    if (m > 0) return `${m}分${String(r).padStart(2, "0")}秒`;
    return `${r}秒`;
  }

  function getLossGuides(data) {
    const overrides = data && typeof data.loss_guides === "object" && data.loss_guides ? data.loss_guides : null;
    const merged = {};
    for (const k of LOSS_KEYS) {
      const base = DEFAULT_V8_LOSS_GUIDES[k] || {};
      const ov = overrides && overrides[k] && typeof overrides[k] === "object" ? overrides[k] : null;
      merged[k] = ov ? Object.assign({}, base, ov) : base;
    }
    if (overrides) {
      for (const k of Object.keys(overrides)) {
        if (!merged[k] && overrides[k] && typeof overrides[k] === "object") {
          merged[k] = Object.assign({}, overrides[k]);
        }
      }
    }
    return merged;
  }

  function getAxisVetoFloors(data) {
    const overrides =
      data && typeof data.axis_veto_floors === "object" && data.axis_veto_floors ? data.axis_veto_floors : null;
    return overrides ? Object.assign({}, DEFAULT_AXIS_VETO_FLOORS, overrides) : Object.assign({}, DEFAULT_AXIS_VETO_FLOORS);
  }

  function isZeroSaturated(key, val, guide, history) {
    if (!guide || !guide.zeroSaturateWarn) return false;
    const floorMin = guide.goodMin != null ? Number(guide.goodMin) : 0.0001;
    if (val !== null && val !== undefined && !Number.isNaN(Number(val)) && Number(val) < floorMin) {
      return true;
    }
    if (Array.isArray(history) && history.length >= 5) {
      const recent = history
        .slice(-5)
        .map((h) => h[key])
        .filter((x) => x !== null && x !== undefined && !Number.isNaN(Number(x)));
      if (recent.length >= 5 && recent.every((x) => Number(x) < floorMin)) {
        return true;
      }
    }
    return false;
  }

  function evalLossStatus(key, val, guides, history) {
    const g = (guides || DEFAULT_V8_LOSS_GUIDES)[key];
    if (!g) {
      return { level: "neutral", label: "未定義", badgeCls: "badge badge-neutral", saturatedZero: false };
    }
    if (g.infoOnly) {
      return { level: "info", label: "参照値", badgeCls: "badge badge-neutral", saturatedZero: false };
    }
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return { level: "neutral", label: "未計測", badgeCls: "badge badge-neutral", saturatedZero: false };
    }
    const v = Number(val);
    const satZero = isZeroSaturated(key, v, g, history);
    if (g.goodMin != null && v < Number(g.goodMin)) {
      if (g.zeroSaturateWarn) {
        return { level: "warn", label: "0張り付き警告", badgeCls: "badge badge-warn", saturatedZero: true };
      }
      return { level: "warn", label: "要注意", badgeCls: "badge badge-warn", saturatedZero: false };
    }
    if (v < g.goodMax) {
      return {
        level: satZero ? "warn" : "good",
        label: satZero ? "0張り付き注意" : "良好",
        badgeCls: satZero ? "badge badge-warn" : "badge badge-ok",
        saturatedZero: satZero,
      };
    }
    if (v <= g.convMax) {
      return { level: "converging", label: "収束中", badgeCls: "badge badge-accent", saturatedZero: false };
    }
    return { level: "warn", label: "要注意", badgeCls: "badge badge-warn", saturatedZero: false };
  }

  function renderLossGuide(key, latestLosses, data, history) {
    const bar = el("loss-guide-bar");
    const guides = getLossGuides(data);
    const g = guides[key] || guides.tot;
    const curVal = latestLosses ? latestLosses[key] : null;
    const st = evalLossStatus(key, curVal, guides, history);

    bar.className = `loss-guide-bar status-${st.level}`;
    const valTxt =
      curVal !== null && curVal !== undefined && !Number.isNaN(Number(curVal))
        ? `現在値 ${fmtMetricVal(key, curVal)}`
        : "現在値 --";
    const dirTxt = g.infoOnly ? "スケジュール推移" : "低いほど良い (&darr;)";

    const rangeHtml = g.infoOnly
      ? `<span class="range-conv">参照指標（スケジューラ制御値）</span>`
      : `
        <span class="range-good">良好 ${escapeHtml(g.goodText)}</span>
        <span class="range-conv">収束中 ${escapeHtml(g.convText)}</span>
        <span class="range-warn">要注意 ${escapeHtml(g.warnText)}</span>
      `;

    const satWarnHtml = st.saturatedZero
      ? `<div class="loss-sat-warn">常時 0 張り付き飽和警告: ${escapeHtml(key)} が 0 付近に張り付いています（過抑圧・勾配消失の兆候を確認してください）。</div>`
      : "";

    bar.innerHTML = `
      <div class="loss-guide-top">
        <span class="loss-guide-name">${escapeHtml(g.title)}</span>
        <span class="loss-guide-dir">${dirTxt}</span>
        <span class="${st.badgeCls}">${escapeHtml(st.label)}</span>
        <span class="mono panel-meta">${escapeHtml(valTxt)}</span>
      </div>
      <p class="loss-guide-desc">${escapeHtml(g.desc)}</p>
      <div class="loss-guide-ranges mono">${rangeHtml}</div>
      ${satWarnHtml}
    `;

    const allGrid = el("loss-guide-all-grid");
    if (allGrid) {
      allGrid.innerHTML = LOSS_KEYS.map((k) => {
        const item = guides[k];
        if (!item) return "";
        const v = latestLosses ? latestLosses[k] : null;
        const s = evalLossStatus(k, v, guides, history);
        const vStr = fmtMetricVal(k, v, true);
        const rangeText = item.infoOnly
          ? "参照値（スケジューラ推移）"
          : `良好 ${item.goodText} / 収束中 ${item.convText} / 要注意 ${item.warnText}`;
        return `
          <div class="loss-guide-mini">
            <div class="loss-guide-mini-head">
              <strong class="mono">${escapeHtml(item.title)}</strong>
              <span><span class="mono">${escapeHtml(vStr)}</span> <span class="${s.badgeCls}">${escapeHtml(s.label)}</span></span>
            </div>
            <div style="color:var(--text-muted)">${escapeHtml(item.desc)}</div>
            <div class="mono" style="color:var(--text-dim)">${escapeHtml(rangeText)}</div>
          </div>
        `;
      }).join("");
    }
  }

  function setFetchErrorBanner(msg) {
    const banner = el("fetch-error-banner");
    if (!banner) return;
    if (!msg) {
      banner.classList.add("hidden");
      banner.textContent = "";
      return;
    }
    banner.textContent = msg;
    banner.classList.remove("hidden");
  }

  function setColabWarnBanner(msg) {
    const banner = el("colab-warn-banner");
    if (!banner) return;
    if (!msg) {
      banner.classList.add("hidden");
      banner.textContent = "";
      return;
    }
    banner.textContent = msg;
    banner.classList.remove("hidden");
  }

  /**
   * 1. ライブ学習カード描画
   */
  function renderLiveCard(data) {
    const live = data.live || {};
    const tr = live.training || {};
    const gpu = live.gpu || null;
    const cu = live.cu_estimate || {};

    const genEl = el("generated-at");
    genEl.textContent = data.generated_at_display || data.generated_at || "--";
    if (data.generated_at) {
      genEl.setAttribute("datetime", String(data.generated_at));
    } else {
      genEl.removeAttribute("datetime");
    }

    const dot = el("header-live-dot");
    dot.className = "status-dot";
    if (tr.status === "running") dot.classList.add("running");
    else if (tr.status === "completed") dot.classList.add("completed");
    else if (live.error) dot.classList.add("error");

    el("live-version-badge").textContent = tr.version || "--";

    const stateBadge = el("live-state-badge");
    const statusMap = {
      running: { text: "学習稼働中", cls: "badge badge-ok" },
      completed: { text: "学習完了", cls: "badge badge-accent" },
      stopped: { text: "停止中", cls: "badge badge-warn" },
      idle: { text: "待機中", cls: "badge badge-neutral" },
    };
    const stInfo = statusMap[tr.status] || statusMap.idle;
    stateBadge.textContent = stInfo.text;
    stateBadge.className = stInfo.cls;

    el("live-stage-label").textContent = tr.stage ? `Stage: ${tr.stage}` : "Stage: --";

    const cur = Number(tr.current_step || 0);
    const tot = Number(tr.total_steps || 0);
    const pct = Number(tr.progress_pct || 0);
    const clampedPct = Math.min(100, Math.max(0, pct));

    el("live-step-text").textContent = `${cur.toLocaleString("ja-JP")} / ${tot.toLocaleString("ja-JP")}`;
    el("live-progress-pct").textContent = `${pct.toFixed(1)}%`;

    const fill = el("live-progress-fill");
    fill.style.width = `${clampedPct}%`;
    fill.classList.toggle("completed", tr.status === "completed");
    const track = el("live-progress-track");
    track.setAttribute("aria-valuenow", String(Math.round(clampedPct)));
    track.setAttribute("aria-valuetext", `${pct.toFixed(1)}%`);

    // マルチセグメント全体進捗
    const globalEl = el("live-global-progress");
    const gTot = Number(tr.global_total_steps || 0);
    const gCur = Number(tr.global_current_step || 0);
    const gPct = Number(tr.global_progress_pct || 0);
    if (globalEl) {
      if (gTot > tot && gTot > 0) {
        globalEl.textContent = `Global: ${gCur.toLocaleString("ja-JP")} / ${gTot.toLocaleString("ja-JP")} (${gPct.toFixed(1)}%)`;
        globalEl.classList.remove("hidden");
      } else {
        globalEl.textContent = "";
        globalEl.classList.add("hidden");
      }
    }

    // KPIs
    el("kpi-pace").textContent = tr.sec_per_step ? `${tr.sec_per_step.toFixed(2)} s/step` : "--";
    el("kpi-elapsed").textContent = `経過: ${fmtDuration(tr.elapsed_sec)}`;

    el("kpi-eta").textContent = tr.eta_jst_short || "--";
    el("kpi-eta-rem").textContent =
      tr.eta_sec !== null && tr.eta_sec !== undefined ? `残り: ${fmtDuration(tr.eta_sec)}` : "残り: --";

    if (gpu) {
      el("kpi-gpu-util").textContent = `${fmtNum(gpu.utilization_pct, 0, "%")} / ${fmtNum(gpu.temperature_c, 0, "°C")}`;
      el("kpi-gpu-name").textContent = gpu.name || tr.gpu_from_log || "--";
      el("kpi-vram").textContent = `${fmtNum(gpu.vram_used_gb, 1)} / ${fmtNum(gpu.vram_total_gb, 1)} GiB`;
      el("kpi-power").textContent =
        gpu.power_draw_w != null
          ? `電力: ${fmtNum(gpu.power_draw_w, 0)} / ${fmtNum(gpu.power_limit_w, 0)} W (${fmtNum(gpu.vram_pct, 0, "%")})`
          : `VRAM使用率: ${fmtNum(gpu.vram_pct, 1, "%")}`;
    } else {
      el("kpi-gpu-util").textContent = "--";
      el("kpi-gpu-name").textContent = tr.gpu_from_log || "GPU情報未取得";
      el("kpi-vram").textContent = "--";
      el("kpi-power").textContent = "--";
    }

    if (cu.account_balance != null) {
      el("kpi-cu").textContent = `残 ${fmtNum(cu.account_balance, 1)} CU`;
    } else if (cu.used_this_run != null) {
      el("kpi-cu").textContent = `消費 ~${fmtNum(cu.used_this_run, 1)} CU`;
    } else {
      el("kpi-cu").textContent = "--";
    }
    const cuParts = [];
    if (cu.needed_to_finish != null) cuParts.push(`残り必要 ~${fmtNum(cu.needed_to_finish, 2)} CU`);
    if (cu.rate_per_hour != null) cuParts.push(`${fmtNum(cu.rate_per_hour, 1)} CU/h`);
    el("kpi-cu-sub").textContent = cuParts.length ? cuParts.join(" / ") : "推定レート未算出";

    const latest = tr.latest_losses || {};
    el("kpi-tot-loss").textContent = latest.tot != null ? Number(latest.tot).toFixed(4) : "--";
    el("kpi-lr").textContent = latest.lr != null ? `lr: ${Number(latest.lr).toExponential(2)}` : "lr: --";

    if (live.error) {
      setColabWarnBanner(`Colab リモート取得注意: ${live.error}（前回取得済みのデータを表示しています）`);
    } else {
      setColabWarnBanner("");
    }
  }

  /**
   * クライアント側防御層: 旧 status.json でも Resume 巻き戻り dedup と P2B disc 分離を自動適用する
   */
  function sanitizeHistoryClientSide(history) {
    if (!Array.isArray(history) || history.length === 0) return [];
    const gKeys = ["rec", "s1k", "rev", "tim", "cln", "harm", "vad"];
    const stride = 50;
    let deduped = [];
    for (const raw of history) {
      if (!raw || typeof raw !== "object") {
        continue;
      }
      if (raw.event === "resume" && raw.resume_step !== null && raw.resume_step !== undefined) {
        const rStep = Number(raw.resume_step);
        if (Number.isFinite(rStep) && deduped.length > 0 && Number(deduped[deduped.length - 1].step) > rStep) {
          deduped = deduped.filter((p) => Number(p.step) <= rStep);
        }
        continue;
      }
      if (raw.step === null || raw.step === undefined || Number.isNaN(Number(raw.step))) {
        continue;
      }
      const step = Number(raw.step);
      if (deduped.length > 0) {
        const prevStep = Number(deduped[deduped.length - 1].step);
        if (step <= prevStep) {
          const cutoff = Math.floor(Math.max(0, step - 1) / stride) * stride;
          deduped = deduped.filter((p) => Number(p.step) <= (cutoff < step ? cutoff : step - 1));
        } else if (
          prevStep > 1 &&
          step - prevStep < stride &&
          prevStep % stride !== step % stride &&
          step % stride === 0
        ) {
          const cutoff = step - stride;
          deduped = deduped.filter((p) => Number(p.step) <= cutoff);
        }
      }
      const item = Object.assign({}, raw);
      const stageLower = String(item.stage || "").toLowerCase();
      const allGNone = gKeys.every((k) => item[k] === null || item[k] === undefined);
      if (allGNone && (stageLower.includes("frozen_g") || stageLower.includes("disc"))) {
        if ((item.disc === null || item.disc === undefined) && item.tot !== null && item.tot !== undefined) {
          item.disc = item.tot;
        }
        item.tot = null;
      }
      deduped.push(item);
    }
    return deduped;
  }

  function syncChartDimensions() {
    const wrap = el("loss-chart-wrap");
    const svg = el("loss-svg");
    if (!wrap || !svg) return false;
    const rawW = svg.clientWidth > 0 ? svg.clientWidth : (wrap.clientWidth > 12 ? wrap.clientWidth - 12 : STATE.chartSize.W);
    const rawH = svg.clientHeight > 0 ? svg.clientHeight : STATE.chartSize.H;
    const W = Math.max(280, Math.round(rawW));
    const H = Math.max(180, Math.round(rawH));
    const changed = W !== STATE.chartSize.W || H !== STATE.chartSize.H;
    STATE.chartSize = { W, H };
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    return changed;
  }

  function hideLossTooltip() {
    const tooltip = el("loss-tooltip");
    if (tooltip) {
      tooltip.classList.add("hidden");
      tooltip.classList.remove("flip-left");
    }
    const vline = el("hover-vline");
    const hdot = el("hover-dot");
    if (vline) vline.setAttribute("visibility", "hidden");
    if (hdot) hdot.setAttribute("visibility", "hidden");
    STATE.lastHoverStep = null;
  }

  function handleLossChartPointer(ev) {
    const ctx = STATE.chartContext;
    if (!ctx || !ctx.pts || ctx.pts.length === 0) return;
    const svg = el("loss-svg");
    const tooltip = el("loss-tooltip");
    if (!svg || !tooltip) return;

    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const clientX = ev.touches && ev.touches.length > 0 ? ev.touches[0].clientX : ev.clientX;
    if (clientX == null) return;

    const { pts, W, padL, padR, plotW, minStep, maxStep, xOf, yOf, key } = ctx;
    const svgX = ((clientX - rect.left) / rect.width) * W;
    const clampedX = Math.max(padL, Math.min(W - padR, svgX));
    const targetStep = minStep + ((clampedX - padL) / plotW) * (maxStep - minStep);

    let nearest = pts[0];
    let bestDist = Infinity;
    for (const p of pts) {
      const d = Math.abs(p.step - targetStep);
      if (d < bestDist) {
        bestDist = d;
        nearest = p;
      }
    }

    const isRightHalf = clampedX > padL + plotW / 2;
    tooltip.classList.toggle("flip-left", isRightHalf);

    if (STATE.lastHoverStep === nearest.step && !tooltip.classList.contains("hidden")) {
      return;
    }
    STATE.lastHoverStep = nearest.step;

    const nx = xOf(nearest.step).toFixed(1);
    const ny = yOf(nearest.val).toFixed(1);
    const vline = el("hover-vline");
    const hdot = el("hover-dot");
    if (vline && hdot) {
      vline.setAttribute("x1", nx);
      vline.setAttribute("x2", nx);
      vline.setAttribute("visibility", "visible");
      hdot.setAttribute("cx", nx);
      hdot.setAttribute("cy", ny);
      hdot.setAttribute("visibility", "visible");
    }
    tooltip.innerHTML = `<span class="mono">step ${nearest.step}</span> | <strong>${escapeHtml(key)}=${escapeHtml(fmtMetricVal(key, nearest.val))}</strong><br><span style="color:var(--text-muted)">${escapeHtml(nearest.stage)}</span>`;
    tooltip.classList.remove("hidden");
  }

  /**
   * 2. ロス推移インライン SVG チャート描画
   */
  function renderLossChart(data) {
    const tr = (data.live || {}).training || {};
    const history = sanitizeHistoryClientSide(Array.isArray(tr.history) ? tr.history : []);
    const key = STATE.selectedLossKey;
    const svg = el("loss-svg");
    const strip = el("loss-summary-strip");

    syncChartDimensions();
    hideLossTooltip();

    const effectiveLatest = Object.assign({}, tr.latest_losses || {});
    if (history.length > 0) {
      const lastH = history[history.length - 1];
      if (effectiveLatest[key] === undefined && lastH[key] !== undefined) {
        effectiveLatest[key] = lastH[key];
      }
      if (effectiveLatest.disc == null) {
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i].disc != null) {
            effectiveLatest.disc = history[i].disc;
            break;
          }
        }
      }
    }

    renderLossGuide(key, effectiveLatest, data, history);

    const pts = history
      .filter((h) => h && h[key] !== null && h[key] !== undefined && !Number.isNaN(Number(h[key])))
      .map((h) => ({ step: Number(h.step), val: Number(h[key]), stage: h.stage || "" }))
      .sort((a, b) => a.step - b.step);

    el("loss-points-meta").textContent = `${LOSS_LABELS[key] || key} / ${pts.length} pts`;

    const { W, H } = STATE.chartSize;
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

    if (pts.length === 0) {
      STATE.chartContext = null;
      strip.innerHTML = "";
      svg.innerHTML = `<text x="${(W / 2).toFixed(1)}" y="${(H / 2).toFixed(1)}" text-anchor="middle" fill="#64748b" font-size="14">学習ログデータがありません（--fetch-colab で取得）</text>`;
      return;
    }

    const vals = pts.map((p) => p.val);
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const firstVal = pts[0].val;
    const lastVal = pts[pts.length - 1].val;
    const delta = lastVal - firstVal;
    const isLr = key === "lr";

    const deltaColor = isLr ? "var(--accent)" : delta <= 0 ? "var(--ok)" : "var(--warn)";
    const deltaStr = isLr
      ? `${delta >= 0 ? "+" : ""}${delta.toExponential(1)}`
      : `${delta >= 0 ? "+" : ""}${delta.toFixed(key === "cln" ? 4 : 3)}`;

    strip.innerHTML = `
      <div class="loss-stat">
        <span class="loss-stat-label">最新値 (step ${pts[pts.length - 1].step})</span>
        <span class="loss-stat-val mono">${escapeHtml(fmtMetricVal(key, lastVal))}</span>
      </div>
      <div class="loss-stat">
        <span class="loss-stat-label">最小 / 最大</span>
        <span class="loss-stat-val mono">${escapeHtml(fmtMetricVal(key, minVal, true))} / ${escapeHtml(fmtMetricVal(key, maxVal, true))}</span>
      </div>
      <div class="loss-stat">
        <span class="loss-stat-label">初回比変化</span>
        <span class="loss-stat-val mono" style="color:${deltaColor}">${escapeHtml(deltaStr)}</span>
      </div>
    `;

    const padL = 62;
    const padR = 20;
    const padT = 22;
    const padB = 30;
    const plotW = Math.max(100, W - padL - padR);
    const plotH = Math.max(80, H - padT - padB);

    const allSteps = history.map((h) => Number(h.step)).filter((s) => Number.isFinite(s));
    const globalMinStep = allSteps.length > 0 ? Math.min(...allSteps) : pts[0].step;
    const globalMaxStep =
      allSteps.length > 0 ? Math.max(...allSteps, Number(tr.total_steps || 0)) : pts[pts.length - 1].step;
    let minStep = globalMinStep;
    let maxStep = Math.max(globalMaxStep, minStep + 1);
    if (allSteps.length === 1) {
      minStep = allSteps[0] - 50;
      maxStep = allSteps[0] + 50;
    }

    let yLo;
    let yHi;
    const rawSpan = maxVal - minVal;
    if (rawSpan <= 1e-12) {
      if (maxVal === 0) {
        yLo = 0;
        yHi = key === "lr" ? 1e-4 : key === "cln" ? 0.004 : 0.01;
      } else {
        const pad = Math.max(Math.abs(maxVal) * 0.15, key === "lr" ? 1e-5 : 0.001);
        yLo = Math.max(0, minVal - pad);
        yHi = maxVal + pad;
      }
    } else {
      yLo = Math.max(0, minVal - rawSpan * 0.08);
      yHi = maxVal + rawSpan * 0.08;
    }
    const ySpan = Math.max(yHi - yLo, 1e-9);

    const xOf = (s) => padL + ((s - minStep) / (maxStep - minStep)) * plotW;
    const yOf = (v) => padT + (1 - (v - yLo) / ySpan) * plotH;

    // グリッド線 & レンジ適応型 Y軸ラベル
    let gridSvg = "";
    const yTicks = 4;
    for (let i = 0; i <= yTicks; i++) {
      const ratio = i / yTicks;
      const y = padT + ratio * plotH;
      const v = yHi - ratio * ySpan;
      gridSvg += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#1e293b" stroke-width="1" />`;
      gridSvg += `<text x="${padL - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#64748b" font-size="11" font-family="monospace">${escapeHtml(fmtAxisVal(v, ySpan, key))}</text>`;
    }

    // X軸ラベル
    const xTicks = 4;
    for (let i = 0; i <= xTicks; i++) {
      const ratio = i / xTicks;
      const x = padL + ratio * plotW;
      const st = Math.round(minStep + ratio * (maxStep - minStep));
      gridSvg += `<text x="${x.toFixed(1)}" y="${H - 8}" text-anchor="middle" fill="#64748b" font-size="11" font-family="monospace">${st}</text>`;
    }

    // ステージ変化点の破線縦線と短縮ラベル（P2B/G3 のような G損失 null ステージも全 history 基準で描画）
    let stageSvg = "";
    for (let i = 1; i < history.length; i++) {
      const curSt = history[i].stage || "";
      const prevSt = history[i - 1].stage || "";
      if (curSt && curSt !== prevSt) {
        const sx = xOf(Number(history[i].step));
        const shortLbl = formatStageShort(curSt);
        const nearRight = sx > W - padR - 88;
        const txtX = nearRight ? sx - 4 : sx + 4;
        const anchor = nearRight ? "end" : "start";
        stageSvg += `<line class="stage-divider" x1="${sx.toFixed(1)}" y1="${padT}" x2="${sx.toFixed(1)}" y2="${(padT + plotH).toFixed(1)}" stroke="#64748b" stroke-dasharray="4,3" stroke-width="1" opacity="0.85" />`;
        stageSvg += `<text class="stage-label" x="${txtX.toFixed(1)}" y="${(padT + 11).toFixed(1)}" text-anchor="${anchor}" fill="#94a3b8" font-size="10" font-family="monospace">${escapeHtml(shortLbl)}</text>`;
      }
    }

    let seriesSvg = "";
    if (pts.length > 1) {
      // 隣接ステップ差分の中央値を算出し、1.8倍超のギャップ（P2B欠損等）でセグメント分割
      const deltas = [];
      for (let i = 1; i < pts.length; i++) {
        const d = pts[i].step - pts[i - 1].step;
        if (d > 0) deltas.push(d);
      }
      deltas.sort((a, b) => a - b);
      const medianStepDelta = deltas.length > 0 ? deltas[Math.floor(deltas.length / 2)] : 50;
      const gapThreshold = Math.max(1, medianStepDelta * 1.8);

      const segments = [];
      let curSeg = [pts[0]];
      for (let i = 1; i < pts.length; i++) {
        if (pts[i].step - pts[i - 1].step > gapThreshold) {
          segments.push(curSeg);
          curSeg = [pts[i]];
        } else {
          curSeg.push(pts[i]);
        }
      }
      segments.push(curSeg);

      const segParts = [];
      for (let sIdx = 0; sIdx < segments.length; sIdx++) {
        const seg = segments[sIdx];
        if (sIdx > 0) {
          const prevSeg = segments[sIdx - 1];
          const pA = prevSeg[prevSeg.length - 1];
          const pB = seg[0];
          segParts.push(
            `<line class="gap-bridge" x1="${xOf(pA.step).toFixed(1)}" y1="${yOf(pA.val).toFixed(1)}" x2="${xOf(pB.step).toFixed(1)}" y2="${yOf(pB.val).toFixed(1)}" stroke="#38bdf8" stroke-opacity="0.38" stroke-dasharray="3,3" stroke-width="1.3" />`
          );
        }
        if (seg.length === 1) {
          const p0 = seg[0];
          segParts.push(
            `<circle cx="${xOf(p0.step).toFixed(1)}" cy="${yOf(p0.val).toFixed(1)}" r="2.8" fill="#38bdf8" />`
          );
          continue;
        }
        const segLinePath = seg
          .map((p, idx) => `${idx === 0 ? "M" : "L"}${xOf(p.step).toFixed(1)},${yOf(p.val).toFixed(1)}`)
          .join(" ");
        const segAreaPath =
          `${segLinePath} L${xOf(seg[seg.length - 1].step).toFixed(1)},${(padT + plotH).toFixed(1)} ` +
          `L${xOf(seg[0].step).toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

        // 5点移動平均はセグメント境界でリセット
        const maPts = seg.map((p, idx) => {
          const start = Math.max(0, idx - 4);
          let sum = 0;
          for (let j = start; j <= idx; j++) sum += seg[j].val;
          return { step: p.step, val: sum / (idx - start + 1) };
        });
        const maPath = maPts
          .map((p, idx) => `${idx === 0 ? "M" : "L"}${xOf(p.step).toFixed(1)},${yOf(p.val).toFixed(1)}`)
          .join(" ");

        segParts.push(`<path d="${segAreaPath}" fill="url(#lossAreaGrad)" />`);
        segParts.push(`<path d="${segLinePath}" fill="none" stroke="#38bdf8" stroke-opacity="0.45" stroke-width="1.5" />`);
        segParts.push(`<path d="${maPath}" fill="none" stroke="#38bdf8" stroke-width="2.4" />`);
      }
      seriesSvg = segParts.join("\n");
    }

    const lastPt = pts[pts.length - 1];
    const lx = xOf(lastPt.step).toFixed(1);
    const ly = yOf(lastPt.val).toFixed(1);

    svg.innerHTML = `
      <defs>
        <linearGradient id="lossAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.22" />
          <stop offset="100%" stop-color="#38bdf8" stop-opacity="0.01" />
        </linearGradient>
      </defs>
      ${gridSvg}
      ${stageSvg}
      ${seriesSvg}
      <circle cx="${lx}" cy="${ly}" r="4.5" fill="#38bdf8" stroke="#0b0f17" stroke-width="2" />
      <line id="hover-vline" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="#94a3b8" stroke-dasharray="3,3" stroke-width="1" visibility="hidden" />
      <circle id="hover-dot" cx="0" cy="0" r="4" fill="#fbbf24" stroke="#0b0f17" stroke-width="1.5" visibility="hidden" />
    `;

    STATE.chartContext = { pts, W, H, padL, padR, padT, plotW, plotH, minStep, maxStep, xOf, yOf, key };
  }

  function getBenchReferenceLines(metricKey, constraints) {
    const c = constraints && typeof constraints === "object" ? constraints : {};
    if (metricKey === "rtf_bwe_active") {
      const budget = c.max_rtf_budget != null ? Number(c.max_rtf_budget) : 0.35;
      return [{ value: budget, label: `RTF 上限 ${budget}`, cls: "" }];
    }
    if (metricKey === "stress10_clean_stem" || metricKey === "stress10_v62_neutral") {
      const tgt = c.target_stress10_layer2_pct != null ? Number(c.target_stress10_layer2_pct) : 88.5;
      return [{ value: tgt, label: `Layer 2 目標 ${tgt}%`, cls: "target-final" }];
    }
    if (metricKey === "rw_unpaired") {
      const mid = c.target_rw_unpaired_intermediate_pct != null ? Number(c.target_rw_unpaired_intermediate_pct) : 55.0;
      const fin = c.target_rw_unpaired_final_pct != null ? Number(c.target_rw_unpaired_final_pct) : 80.0;
      return [
        { value: mid, label: `中間目標 ${mid}%`, cls: "target-mid" },
        { value: fin, label: `最終目標 ${fin}%`, cls: "target-final" },
      ];
    }
    if (metricKey === "sqnr_db") {
      const minSqnr = c.min_sqnr_db != null ? Number(c.min_sqnr_db) : 40.0;
      return [{ value: minSqnr, label: `最小基準 ${minSqnr} dB`, cls: "target-final" }];
    }
    return [];
  }

  function formatVetoBadge(val, warnMax) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) {
      return "—";
    }
    const n = Number(val);
    const cls = n === 0 ? "badge-ok" : n <= warnMax ? "badge-warn" : "badge-danger";
    return `<span class="badge ${cls}">${n}</span>`;
  }

  /**
   * 3. ベンチマーク横棒グラフ＆比較テーブル描画
   */
  function renderBenchmarks(data) {
    const rows = data.benchmarks || [];
    const metricKey = STATE.selectedBenchMetric;
    const meta = BENCH_METRIC_META[metricKey] || BENCH_METRIC_META.stress10_clean_stem;
    const constraints = data.constraints || {};
    const refLines = getBenchReferenceLines(metricKey, constraints);

    let maxMeasured = 0;
    for (const r of rows) {
      const val = r[metricKey];
      if (val !== null && val !== undefined && !Number.isNaN(Number(val))) {
        maxMeasured = Math.max(maxMeasured, Number(val));
      }
    }
    const dynMax = Math.max(meta.defaultMax, maxMeasured * 1.08);
    const rtfBudget = constraints.max_rtf_budget != null ? Number(constraints.max_rtf_budget) : 0.35;
    const minSqnr = constraints.min_sqnr_db != null ? Number(constraints.min_sqnr_db) : 40.0;

    const legendHtml = refLines.length
      ? `<div class="bar-ref-legend">${refLines
          .map(
            (ln) =>
              `<span class="bar-ref-chip"><span class="bar-ref-swatch ${escapeHtml(ln.cls)}"></span>${escapeHtml(ln.label)}</span>`
          )
          .join("")}</div>`
      : "";

    // 棒グラフ
    const barHost = el("bench-bar-chart");
    barHost.innerHTML =
      legendHtml +
      rows
        .map((r) => {
          const val = r[metricKey];
          const hasVal = val !== null && val !== undefined && !Number.isNaN(Number(val));
          const pct = hasVal ? Math.min(100, Math.max(0, (Number(val) / dynMax) * 100)) : 0;

          let barClass = "bar-fill";
          if (r.status === "reference") {
            barClass += " ref";
          } else if (meta.lowerBetter && hasVal) {
            barClass += Number(val) <= rtfBudget ? " ok" : " danger";
          } else if (metricKey === "sqnr_db" && hasVal) {
            barClass += Number(val) >= minSqnr ? " ok" : " warn";
          }

          const linesHtml = refLines
            .map((ln) => {
              const leftPct = Math.min(100, Math.max(0, (ln.value / dynMax) * 100));
              return `<div class="bar-budget-line ${escapeHtml(ln.cls)}" style="left:${leftPct.toFixed(1)}%" title="${escapeHtml(ln.label)}"></div>`;
            })
            .join("");

          const displayVal = hasVal
            ? metricKey.startsWith("rtf")
              ? Number(val).toFixed(4)
              : `${Number(val).toFixed(1)}${meta.unit}`
            : r.status === "pending"
              ? "Pending"
              : "—";

          return `
            <div class="bar-row">
              <div class="bar-label" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</div>
              <div class="bar-track">
                ${hasVal ? `<div class="${barClass}" style="width:${pct.toFixed(1)}%"></div>` : ""}
                ${linesHtml}
              </div>
              <div class="bar-val mono">${escapeHtml(displayVal)}</div>
            </div>
          `;
        })
        .join("");

    // テーブル（S10 Veto / RW Veto 2列）
    const tbody = el("bench-tbody");
    tbody.innerHTML = rows
      .map((r) => {
        const stBadge =
          r.status === "measured"
            ? '<span class="badge badge-ok">実測</span>'
            : r.status === "pending"
              ? '<span class="badge badge-warn">Pending</span>'
              : '<span class="badge badge-neutral">基準</span>';

        const s10VetoHtml = formatVetoBadge(r.stress10_veto, 3);
        const rwVetoHtml = formatVetoBadge(r.rw_veto, 10);

        return `
          <tr>
            <td>
              <span class="model-cell-name">${escapeHtml(r.name)}</span>
              ${r.note ? `<span class="model-cell-note">${escapeHtml(r.note)}</span>` : ""}
            </td>
            <td>${stBadge}</td>
            <td class="num">${fmtNum(r.stress10_clean_stem, 1, "%")}</td>
            <td class="num">${fmtNum(r.stress10_v62_neutral, 1, "%")}</td>
            <td class="num">${s10VetoHtml}</td>
            <td class="num">${rwVetoHtml}</td>
            <td class="num">${fmtNum(r.rw_paired, 2, "%")}</td>
            <td class="num">${fmtNum(r.rw_unpaired, 2, "%")}</td>
            <td class="num">${fmtNum(r.rw_all, 2, "%")}</td>
            <td class="num">${fmtNum(r.rtf_fullband, 4)}</td>
            <td class="num">${fmtNum(r.rtf_bwe_active, 4)}</td>
            <td class="num">${fmtNum(r.sqnr_db, 2, " dB")}</td>
          </tr>
        `;
      })
      .join("");
  }

  function formatVetoPenalty(cell) {
    if (!cell || !cell.veto) return "";
    if (cell.final_pct == null || cell.raw_pct == null) return "";
    const diff = Number(cell.final_pct) - Number(cell.raw_pct);
    const sign = diff > 0 ? "+" : "";
    return `${sign}${diff.toFixed(1)}pt`;
  }

  /**
   * Veto 根絶シミュレータ診断カード描画
   */
  function renderVetoDiagnostics(suite, targetId, floors) {
    const panel = el("veto-diag-panel");
    if (!panel) return;
    if (!suite || !Array.isArray(suite.scenarios) || suite.scenarios.length === 0 || !targetId) {
      panel.classList.add("hidden");
      panel.innerHTML = "";
      return;
    }

    const scenarios = suite.scenarios;
    const targetModelObj = (suite.models || []).find((m) => m.id === targetId);
    const targetName = targetModelObj ? targetModelObj.name : targetId;

    const cats = {
      near_miss: { key: "near_miss", label: "惜敗 Near-Miss (≤3.5pt)", items: [] },
      sub_gate: { key: "sub_gate", label: "サブ指標ハードゲート", items: [] },
      severe_gate: { key: "severe_gate", label: "重度ゲート切断 (Con<25%)", items: [] },
      severe_other: { key: "severe_other", label: "重度音色・雑音欠損", items: [] },
    };

    let validCount = 0;
    let sumFinal = 0;
    let sumRaw = 0;
    let totalVeto = 0;
    const scenarioEntries = [];

    for (const sc of scenarios) {
      const cell = (sc.models || {})[targetId];
      if (!cell || cell.final_pct == null) continue;
      const fin = Number(cell.final_pct);
      const raw = cell.raw_pct != null ? Number(cell.raw_pct) : fin;
      validCount += 1;
      sumFinal += fin;
      sumRaw += raw;

      let catKey = null;
      if (cell.veto) {
        totalVeto += 1;
        const axes = cell.axes || {};
        const deficits = [];
        for (const ax of AXIS_META) {
          const v = axes[ax.key];
          const fl = floors[ax.key];
          if (v !== null && v !== undefined && !Number.isNaN(Number(v)) && fl != null && Number(v) < Number(fl)) {
            deficits.push(Number(fl) - Number(v));
          }
        }
        const conVal = axes.continuity;
        if (deficits.length === 0) {
          catKey = "sub_gate";
        } else if (deficits.every((d) => d <= 3.5)) {
          catKey = "near_miss";
        } else if (conVal !== null && conVal !== undefined && !Number.isNaN(Number(conVal)) && Number(conVal) < 25.0) {
          catKey = "severe_gate";
        } else {
          catKey = "severe_other";
        }
        cats[catKey].items.push({ id: sc.scenario_id, gain: Math.max(0, raw - fin) });
      }
      scenarioEntries.push({
        id: sc.scenario_id,
        fin,
        raw,
        veto: Boolean(cell.veto),
        catKey,
        split: sc.split || (STATE.selectedSuiteKey === "realworld28_clean_stem" ? "paired" : null),
      });
    }

    if (validCount === 0) {
      panel.classList.add("hidden");
      panel.innerHTML = "";
      return;
    }

    panel.classList.remove("hidden");
    const curAvg = sumFinal / validCount;
    const rawAvg = sumRaw / validCount;
    const gapPotential = rawAvg - curAvg;

    // 選択中カテゴリを解除したときの理論スコア試算
    let simSum = 0;
    let simVetoRemain = 0;
    for (const e of scenarioEntries) {
      if (e.veto && e.catKey && STATE.vetoSimCategories.has(e.catKey)) {
        simSum += e.raw;
      } else {
        simSum += e.fin;
        if (e.veto) simVetoRemain += 1;
      }
    }
    const simAvg = simSum / validCount;
    const simDelta = simAvg - curAvg;
    const hasSelection = STATE.vetoSimCategories.size > 0;

    // AUD-07: Real-World 28 の Unpaired 14 / Paired 14 分離試算
    const upEntries = scenarioEntries.filter((e) => e.split === "unpaired");
    const prEntries = scenarioEntries.filter((e) => e.split === "paired");
    let splitSummaryHtml = "";
    if (upEntries.length > 0 && prEntries.length > 0) {
      const upCur = upEntries.reduce((a, e) => a + e.fin, 0) / upEntries.length;
      const upSim =
        upEntries.reduce((a, e) => a + (e.veto && e.catKey && STATE.vetoSimCategories.has(e.catKey) ? e.raw : e.fin), 0) /
        upEntries.length;
      const upVetoRem = upEntries.filter((e) => e.veto && !(e.catKey && STATE.vetoSimCategories.has(e.catKey))).length;
      const prCur = prEntries.reduce((a, e) => a + e.fin, 0) / prEntries.length;
      const prSim =
        prEntries.reduce((a, e) => a + (e.veto && e.catKey && STATE.vetoSimCategories.has(e.catKey) ? e.raw : e.fin), 0) /
        prEntries.length;
      splitSummaryHtml = hasSelection
        ? `<span class="mono" style="color:var(--accent)">Unpaired ${upCur.toFixed(1)}% &rarr; <strong>${upSim.toFixed(1)}%</strong> (残${upVetoRem}V) / Paired ${prCur.toFixed(1)}% &rarr; <strong>${prSim.toFixed(1)}%</strong></span>`
        : `<span class="mono">Unpaired <strong>${upCur.toFixed(1)}%</strong> / Paired <strong>${prCur.toFixed(1)}%</strong></span>`;
    }

    const catOrder = ["near_miss", "sub_gate", "severe_gate", "severe_other"];
    const catBtnsHtml = catOrder
      .map((ck) => {
        const c = cats[ck];
        const cnt = c.items.length;
        const active = STATE.vetoSimCategories.has(ck);
        const catGain = c.items.reduce((acc, it) => acc + it.gain, 0) / validCount;
        const sampleIds = c.items.slice(0, 4).map((it) => it.id).join(", ") + (cnt > 4 ? ` 他${cnt - 4}` : "");
        return `
          <button type="button" class="veto-cat-btn ${active ? "active" : ""}" data-veto-cat="${ck}" aria-pressed="${active ? "true" : "false"}" ${cnt === 0 ? "disabled" : ""}>
            <div class="veto-cat-top">
              <span>${escapeHtml(c.label)}</span>
              <span class="badge ${cnt === 0 ? "badge-ok" : "badge-danger"} mono">${cnt}件</span>
            </div>
            <div class="veto-cat-sub mono" title="${escapeHtml(sampleIds)}">${cnt > 0 ? escapeHtml(sampleIds) : "該当なし"}</div>
            <div class="veto-cat-gain mono">${cnt > 0 ? `解除時 +${catGain.toFixed(2)}pt` : "±0.00pt"}</div>
          </button>
        `;
      })
      .join("");

    panel.innerHTML = `
      <div class="veto-diag-head">
        <span class="veto-diag-title">Veto 根絶シミュレータ · ${escapeHtml(targetName)}</span>
        <div class="veto-diag-summary mono">
          <span>現在 Final <strong>${curAvg.toFixed(1)}%</strong> (${totalVeto}V)</span>
          <span>Raw Potential <strong>${rawAvg.toFixed(1)}%</strong> (+${gapPotential.toFixed(1)}pt)</span>
          ${splitSummaryHtml}
          ${
            hasSelection
              ? `<span class="veto-diag-sim-val">試算 ${simAvg.toFixed(1)}% (+${simDelta.toFixed(2)}pt / 残${simVetoRemain}V)</span>`
              : `<span style="color:var(--text-dim)">カテゴリをクリックで解除後スコアを試算</span>`
          }
        </div>
      </div>
      <div class="veto-diag-cats">${catBtnsHtml}</div>
    `;
  }

  /**
   * 3.5 シナリオ別スコア比較（6軸展開付き）描画
   */
  function renderScenarioBreakdown(data) {
    const bd = data.scenario_breakdown || {};
    const suiteKey = STATE.selectedSuiteKey;
    const suite = bd[suiteKey] || null;
    const thead = el("scenario-thead");
    const tbody = el("scenario-tbody");
    const baseSel = el("scenario-base-select");
    const targetSel = el("scenario-target-select");
    const metaEl = el("scenario-meta");
    const floors = getAxisVetoFloors(data);

    if (!suite || !suite.models || suite.models.length === 0) {
      metaEl.textContent = "データ未集計";
      thead.innerHTML = "";
      tbody.innerHTML = '<tr><td style="color:var(--text-dim)">シナリオ別スコアデータがありません</td></tr>';
      baseSel.innerHTML = "";
      targetSel.innerHTML = "";
      renderVetoDiagnostics(null, null, floors);
      return;
    }

    const models = suite.models;
    const modelIds = models.map((m) => m.id);
    const saved = STATE.suiteModelSelection[suiteKey] || {};
    const baseId = saved.base && modelIds.includes(saved.base)
      ? saved.base
      : suite.baseline_model_id && modelIds.includes(suite.baseline_model_id)
        ? suite.baseline_model_id
        : modelIds[0];
    const targetId = saved.target && modelIds.includes(saved.target)
      ? saved.target
      : suite.latest_model_id && modelIds.includes(suite.latest_model_id)
        ? suite.latest_model_id
        : modelIds[modelIds.length - 1];

    STATE.scenarioBaseModel = baseId;
    STATE.scenarioTargetModel = targetId;
    STATE.suiteModelSelection[suiteKey] = { base: baseId, target: targetId };

    const optSig = modelIds.join("|");
    if (baseSel.getAttribute("data-opt-sig") !== optSig) {
      const optHtml = models
        .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name)}</option>`)
        .join("");
      baseSel.innerHTML = optHtml;
      targetSel.innerHTML = optHtml;
      baseSel.setAttribute("data-opt-sig", optSig);
      targetSel.setAttribute("data-opt-sig", optSig);
    }
    baseSel.value = baseId;
    targetSel.value = targetId;

    // Veto 根絶シミュレータ描画
    renderVetoDiagnostics(suite, targetId, floors);

    // DSH-08: 注目列表示モード（基準＋比較＋最新代表に絞り横幅爆発を防止）
    let visibleModels = models;
    if (!STATE.showAllScenarioCols && models.length > 3) {
      const pickIds = new Set([baseId, targetId]);
      if (suite.latest_model_id && modelIds.includes(suite.latest_model_id)) {
        pickIds.add(suite.latest_model_id);
      }
      visibleModels = models.filter((m) => pickIds.has(m.id));
    }
    const toggleBtn = el("btn-toggle-all-cols");
    if (toggleBtn) {
      toggleBtn.classList.toggle("active", STATE.showAllScenarioCols);
      toggleBtn.setAttribute("aria-pressed", STATE.showAllScenarioCols ? "true" : "false");
      toggleBtn.textContent = STATE.showAllScenarioCols
        ? `全モデル表示中 (${models.length}列・注目列へ戻す)`
        : `注目列表示 (${visibleModels.length}/${models.length}列・全展開)`;
    }

    const scenarios = suite.scenarios || [];
    metaEl.textContent = `${suite.label} · ${scenarios.length} シナリオ（シナリオ名をクリックで 6 軸展開）`;

    // ヘッダ
    thead.innerHTML = `
      <tr>
        <th>シナリオ</th>
        ${visibleModels.map((m) => `<th class="num">${escapeHtml(m.name)}</th>`).join("")}
        <th class="num">差分</th>
      </tr>
    `;

    const colSpan = visibleModels.length + 2;
    const rowsHtml = [];

    for (const sc of scenarios) {
      const isExpanded = STATE.expandedScenarioId === sc.scenario_id;
      const mCells = sc.models || {};
      const baseCell = mCells[baseId];
      const targetCell = mCells[targetId];

      let deltaHtml = "—";
      if (baseCell && targetCell && baseCell.final_pct != null && targetCell.final_pct != null) {
        const diff = Number(targetCell.final_pct) - Number(baseCell.final_pct);
        const cls = diff > 0.05 ? "delta-pos" : diff < -0.05 ? "delta-neg" : "delta-zero";
        const sign = diff > 0 ? "+" : "";
        deltaHtml = `<span class="delta-pill ${cls} mono">${sign}${diff.toFixed(1)}pt</span>`;
      }

      const effSplit =
        sc.split != null && sc.split !== ""
          ? sc.split
          : suiteKey === "realworld28_clean_stem"
            ? "paired"
            : null;
      const splitBadge = effSplit ? `<span class="split-pill">${escapeHtml(effSplit)}</span>` : "";
      const labelSub =
        sc.label && sc.label !== sc.scenario_id
          ? `<span class="scenario-label-sub">${escapeHtml(sc.label)}</span>`
          : "";

      const modelTds = visibleModels
        .map((m) => {
          const cell = mCells[m.id];
          if (!cell || cell.final_pct == null) {
            return '<td class="num">—</td>';
          }
          const pen = formatVetoPenalty(cell);
          const vetoDot = cell.veto
            ? `<span class="veto-dot" title="Veto 発火${pen ? ` (${pen})` : ""}"></span>`
            : "";
          const vetoPenHtml =
            cell.veto && pen && (!STATE.showAllScenarioCols || m.id === targetId || m.id === baseId)
              ? `<span class="veto-penalty mono">(${escapeHtml(pen)})</span>`
              : "";
          return `<td class="num">${Number(cell.final_pct).toFixed(1)}%${vetoDot}${vetoPenHtml}</td>`;
        })
        .join("");

      rowsHtml.push(`
        <tr class="scenario-row ${isExpanded ? "expanded" : ""}" data-scenario-id="${escapeHtml(sc.scenario_id)}">
          <td>
            <div class="scenario-id-wrap">
              <button type="button" class="scenario-expand-btn" data-expand-scenario="${escapeHtml(sc.scenario_id)}" aria-expanded="${isExpanded ? "true" : "false"}">
                <span class="expand-caret" aria-hidden="true">&#9654;</span>
                <span class="mono" style="font-weight:600">${escapeHtml(sc.scenario_id)}</span>
              </button>
              ${splitBadge}
            </div>
            ${labelSub}
          </td>
          ${modelTds}
          <td class="num">${deltaHtml}</td>
        </tr>
      `);

      if (isExpanded) {
        const detailModelId =
          STATE.expandedDetailModelId && mCells[STATE.expandedDetailModelId]
            ? STATE.expandedDetailModelId
            : mCells[targetId]
              ? targetId
              : models[0].id;
        const dCell = mCells[detailModelId] || {};
        const bCell = mCells[baseId] || {};
        const dAxes = dCell.axes || {};
        const bAxes = bCell.axes || {};

        const pillsHtml = models
          .filter((m) => mCells[m.id])
          .map(
            (m) =>
              `<button type="button" class="axes-pill-btn ${m.id === detailModelId ? "active" : ""}" data-detail-model="${escapeHtml(m.id)}">${escapeHtml(m.name)}</button>`
          )
          .join("");

        let culpritCount = 0;
        const axesHtml = AXIS_META.map((ax) => {
          const val = dAxes[ax.key];
          const bVal = bAxes[ax.key];
          const hasVal = val !== null && val !== undefined && !Number.isNaN(Number(val));
          const numVal = hasVal ? Number(val) : 0;
          const pct = hasVal ? Math.min(100, Math.max(0, numVal)) : 0;
          const floorVal = floors[ax.key];
          const isCulprit = Boolean(dCell.veto && hasVal && floorVal != null && numVal < Number(floorVal));
          if (isCulprit) culpritCount += 1;

          const barCls = !hasVal
            ? ""
            : pct >= 75
              ? "ok"
              : pct >= 55
                ? ""
                : pct >= 40
                  ? "warn"
                  : "danger";
          let axDiff = "";
          if (hasVal && bVal !== null && bVal !== undefined && detailModelId !== baseId) {
            const df = numVal - Number(bVal);
            const col = df > 0.05 ? "var(--ok)" : df < -0.05 ? "var(--danger)" : "var(--text-dim)";
            axDiff = ` <span style="color:${col}">(${df >= 0 ? "+" : ""}${df.toFixed(1)})</span>`;
          }
          const culpritBadge = isCulprit
            ? `<span class="badge badge-danger axis-veto-badge" title="基準下限 ${floorVal}% 未満">Veto要因</span>`
            : "";

          return `
            <div class="axis-item${isCulprit ? " axis-veto-culprit" : ""}">
              <div class="axis-top">
                <span class="axis-name">${escapeHtml(ax.short)} · ${escapeHtml(ax.label)}${culpritBadge}</span>
                <span class="axis-val mono">${hasVal ? numVal.toFixed(1) + "%" : "—"}${axDiff}</span>
              </div>
              <div class="axis-bar-track">
                <div class="axis-bar-fill ${barCls}" style="width:${pct.toFixed(1)}%"></div>
              </div>
            </div>
          `;
        }).join("");

        const penText = formatVetoPenalty(dCell);
        const vetoBadge = dCell.veto
          ? `<span class="badge badge-danger">Veto 発火${penText ? ` (${escapeHtml(penText)})` : ""}</span>`
          : '<span class="badge badge-ok">Veto なし</span>';
        const subGateBadge =
          dCell.veto && culpritCount === 0
            ? '<span class="badge badge-warn">サブ指標ハードゲート発火</span>'
            : "";

        rowsHtml.push(`
          <tr class="scenario-detail-row">
            <td colspan="${colSpan}">
              <div class="axes-detail-box">
                <div class="axes-detail-head">
                  <div class="panel-title-wrap">
                    <span class="mono" style="font-weight:700">Final ${fmtNum(dCell.final_pct, 1, "%")}</span>
                    <span class="panel-meta mono">Raw ${fmtNum(dCell.raw_pct, 1, "%")}</span>
                    ${vetoBadge}
                    ${subGateBadge}
                  </div>
                  <div class="axes-model-pills">${pillsHtml}</div>
                </div>
                <div class="axes-grid">${axesHtml}</div>
              </div>
            </td>
          </tr>
        `);
      }
    }

    tbody.innerHTML = rowsHtml.join("");
  }

  /**
   * 4. ロードマップ・監査履歴・コミット描画
   */
  function renderRoadmapAndHistory(data) {
    const roadmapHost = el("roadmap-list");
    const roadmap = data.roadmap || [];
    roadmapHost.innerHTML = roadmap
      .map((item) => {
        const badgeCls =
          item.status === "completed"
            ? "badge badge-ok"
            : item.status === "active"
              ? "badge badge-accent"
              : item.status === "ready"
                ? "badge badge-warn"
                : "badge badge-neutral";

        const msHtml = (item.milestones || []).map((m) => `<li>${escapeHtml(m)}</li>`).join("");

        return `
          <article class="roadmap-card ${escapeHtml(item.status || "planned")}">
            <div class="roadmap-top">
              <span class="roadmap-ver mono">${escapeHtml(item.version)} — ${escapeHtml(item.title)}</span>
              <span class="${badgeCls}">${escapeHtml(item.status_label || item.status)}</span>
            </div>
            <p class="roadmap-summary">${escapeHtml(item.summary)}</p>
            <ul class="roadmap-milestones">${msHtml}</ul>
          </article>
        `;
      })
      .join("");

    const auditHost = el("audit-list");
    const audits = data.audit_history || [];
    auditHost.innerHTML = audits
      .map(
        (a) => `
        <li class="audit-item">
          <div class="audit-head">
            <span class="badge badge-ok">${escapeHtml(a.category)}</span>
            <span class="panel-meta mono">${escapeHtml(a.date)}</span>
            <span class="audit-title">${escapeHtml(a.title)}</span>
          </div>
          <p class="audit-detail">${escapeHtml(a.detail)}</p>
        </li>
      `
      )
      .join("");

    const commits = data.commits || [];
    el("commits-count").textContent = `最新 ${commits.length} 件`;
    el("commits-list").innerHTML = commits
      .map(
        (c) => `
        <li class="commit-item">
          <span class="commit-hash mono">${escapeHtml(c.hash)}</span>
          <div class="commit-msg">
            ${escapeHtml(c.message)}
            <span class="commit-date mono">${escapeHtml(c.date)}</span>
          </div>
        </li>
      `
      )
      .join("");
  }

  function computeDataSignature(data) {
    if (!data || typeof data !== "object") return "";
    const fullStr = JSON.stringify([
      data.generated_at,
      data.live,
      data.loss_guides,
      data.axis_veto_floors,
      (data.benchmarks || []).map((b) => [
        b.id,
        b.rw_all,
        b.rw_unpaired,
        b.stress10_clean_stem,
        b.rtf_bwe_active,
        b.sqnr_db,
      ]),
      Object.keys(data.scenario_breakdown || {}).map((k) => [
        k,
        ((data.scenario_breakdown[k] || {}).models || []).length,
        (data.scenario_breakdown[k] || {}).latest_model_id,
      ]),
      (data.roadmap || []).map((r) => [r.version, r.status]),
      (data.commits || [])[0],
    ]);
    let h = 2166136261;
    for (let i = 0; i < fullStr.length; i++) {
      h ^= fullStr.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${fullStr.length}|${h >>> 0}`;
  }

  function renderAll(data, options) {
    const force = Boolean(options && options.force);
    const sig = computeDataSignature(data);
    STATE.data = data;
    if (!force && STATE.lastDataSignature !== null && sig === STATE.lastDataSignature) {
      return;
    }
    STATE.lastDataSignature = sig;
    renderLiveCard(data);
    renderLossChart(data);
    renderBenchmarks(data);
    renderScenarioBreakdown(data);
    renderRoadmapAndHistory(data);
  }

  async function fetchStatus(options) {
    const manual = Boolean(options && options.manual);
    if (STATE.fetchController) {
      STATE.fetchController.abort();
      STATE.fetchController = null;
    }
    if (manual) {
      configureAutoRefresh(STATE.refreshIntervalSec);
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    STATE.fetchController = controller;
    const seq = ++STATE.fetchSeq;

    const btn = el("btn-manual-refresh");
    btn.disabled = true;
    btn.textContent = "読込中...";
    try {
      const fetchOpts = { cache: "no-store" };
      if (controller) fetchOpts.signal = controller.signal;
      const resp = await fetch(`./status.json?t=${Date.now()}`, fetchOpts);
      if (seq !== STATE.fetchSeq) return;
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const json = await resp.json();
      if (seq !== STATE.fetchSeq) return;
      STATE.lastFetchAt = Date.now();
      setFetchErrorBanner("");
      renderAll(json, { force: manual });
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (seq !== STATE.fetchSeq) return;
      setFetchErrorBanner(`status.json の読み込みに失敗しました: ${err.message}`);
    } finally {
      if (seq === STATE.fetchSeq) {
        STATE.fetchController = null;
        btn.disabled = false;
        btn.textContent = "再読込";
      }
    }
  }

  function stopAutoRefreshTimer() {
    if (STATE.refreshTimerId !== null) {
      clearInterval(STATE.refreshTimerId);
      STATE.refreshTimerId = null;
    }
  }

  function configureAutoRefresh(sec) {
    STATE.refreshIntervalSec = sec;
    stopAutoRefreshTimer();
    if (sec > 0 && !document.hidden) {
      STATE.refreshTimerId = setInterval(() => {
        fetchStatus({ manual: false });
      }, sec * 1000);
    }
  }

  function toggleScenarioRow(row) {
    if (!row) return;
    const sid = row.getAttribute("data-scenario-id");
    STATE.expandedScenarioId = STATE.expandedScenarioId === sid ? null : sid;
    STATE.expandedDetailModelId = STATE.scenarioTargetModel;
    if (STATE.data) renderScenarioBreakdown(STATE.data);
  }

  function activateRovingTab(container, activeBtn) {
    if (!container || !activeBtn) return;
    container.querySelectorAll(".tab-btn").forEach((b) => {
      const isAct = b === activeBtn;
      b.classList.toggle("active", isAct);
      b.setAttribute("aria-selected", isAct ? "true" : "false");
      b.setAttribute("tabindex", isAct ? "0" : "-1");
    });
  }

  function bindTablistKeyboard(container) {
    if (!container) return;
    container.addEventListener("keydown", (ev) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(ev.key)) return;
      const tabs = Array.from(container.querySelectorAll(".tab-btn"));
      if (tabs.length === 0) return;
      const curIdx = tabs.indexOf(document.activeElement);
      if (curIdx < 0) return;
      ev.preventDefault();
      let nextIdx = curIdx;
      if (ev.key === "ArrowRight") nextIdx = (curIdx + 1) % tabs.length;
      else if (ev.key === "ArrowLeft") nextIdx = (curIdx - 1 + tabs.length) % tabs.length;
      else if (ev.key === "Home") nextIdx = 0;
      else if (ev.key === "End") nextIdx = tabs.length - 1;
      tabs[nextIdx].focus();
      tabs[nextIdx].click();
    });
  }

  function bindEvents() {
    el("btn-manual-refresh").addEventListener("click", () => {
      fetchStatus({ manual: true });
    });

    document.querySelectorAll("[data-refresh-sec]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("[data-refresh-sec]").forEach((b) => {
          b.classList.remove("active");
          b.setAttribute("aria-pressed", "false");
        });
        btn.classList.add("active");
        btn.setAttribute("aria-pressed", "true");
        const sec = Number(btn.getAttribute("data-refresh-sec") || "0");
        configureAutoRefresh(sec);
      });
    });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        stopAutoRefreshTimer();
      } else {
        configureAutoRefresh(STATE.refreshIntervalSec);
        if (STATE.refreshIntervalSec > 0) {
          const elapsed = Date.now() - STATE.lastFetchAt;
          if (STATE.lastFetchAt === 0 || elapsed >= STATE.refreshIntervalSec * 1000) {
            fetchStatus({ manual: false });
          }
        }
      }
    });

    // ロスチャート イベント（1回のみ登録）
    const svg = el("loss-svg");
    if (svg) {
      svg.addEventListener("mousemove", handleLossChartPointer);
      svg.addEventListener("mouseleave", hideLossTooltip);
      svg.addEventListener("touchstart", handleLossChartPointer, { passive: true });
      svg.addEventListener("touchmove", handleLossChartPointer, { passive: true });
      svg.addEventListener("touchend", hideLossTooltip);
      svg.addEventListener("touchcancel", hideLossTooltip);
    }

    const wrap = el("loss-chart-wrap");
    if (wrap && typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver(() => {
        if (STATE.resizeRafId !== null) return;
        STATE.resizeRafId = requestAnimationFrame(() => {
          STATE.resizeRafId = null;
          if (syncChartDimensions() && STATE.data) {
            renderLossChart(STATE.data);
          }
        });
      });
      ro.observe(wrap);
    }

    const lossTabs = el("loss-tabs");
    bindTablistKeyboard(lossTabs);
    lossTabs.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-loss-key]");
      if (!btn) return;
      activateRovingTab(lossTabs, btn);
      STATE.selectedLossKey = btn.getAttribute("data-loss-key");
      if (STATE.data) renderLossChart(STATE.data);
    });

    const benchTabs = el("bench-chart-tabs");
    bindTablistKeyboard(benchTabs);
    benchTabs.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-bench-metric]");
      if (!btn) return;
      activateRovingTab(benchTabs, btn);
      STATE.selectedBenchMetric = btn.getAttribute("data-bench-metric");
      if (STATE.data) renderBenchmarks(STATE.data);
    });

    const suiteTabs = el("scenario-suite-tabs");
    bindTablistKeyboard(suiteTabs);
    suiteTabs.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-suite-key]");
      if (!btn) return;
      activateRovingTab(suiteTabs, btn);
      STATE.selectedSuiteKey = btn.getAttribute("data-suite-key");
      STATE.expandedScenarioId = null;
      STATE.vetoSimCategories.clear();
      if (STATE.data) renderScenarioBreakdown(STATE.data);
    });

    const toggleColsBtn = el("btn-toggle-all-cols");
    if (toggleColsBtn) {
      toggleColsBtn.addEventListener("click", () => {
        STATE.showAllScenarioCols = !STATE.showAllScenarioCols;
        if (STATE.data) renderScenarioBreakdown(STATE.data);
      });
    }

    const vetoDiagPanel = el("veto-diag-panel");
    if (vetoDiagPanel) {
      vetoDiagPanel.addEventListener("click", (ev) => {
        const catBtn = ev.target.closest("[data-veto-cat]");
        if (!catBtn || catBtn.disabled) return;
        const ck = catBtn.getAttribute("data-veto-cat");
        if (STATE.vetoSimCategories.has(ck)) {
          STATE.vetoSimCategories.delete(ck);
        } else {
          STATE.vetoSimCategories.add(ck);
        }
        if (STATE.data) renderScenarioBreakdown(STATE.data);
      });
    }

    el("scenario-base-select").addEventListener("change", (ev) => {
      const val = ev.target.value;
      STATE.scenarioBaseModel = val;
      STATE.suiteModelSelection[STATE.selectedSuiteKey] = {
        base: val,
        target: STATE.scenarioTargetModel,
      };
      if (STATE.data) renderScenarioBreakdown(STATE.data);
    });

    el("scenario-target-select").addEventListener("change", (ev) => {
      const val = ev.target.value;
      STATE.scenarioTargetModel = val;
      STATE.expandedDetailModelId = val;
      STATE.suiteModelSelection[STATE.selectedSuiteKey] = {
        base: STATE.scenarioBaseModel,
        target: val,
      };
      if (STATE.data) renderScenarioBreakdown(STATE.data);
    });

    el("scenario-tbody").addEventListener("click", (ev) => {
      const pillBtn = ev.target.closest("[data-detail-model]");
      if (pillBtn) {
        STATE.expandedDetailModelId = pillBtn.getAttribute("data-detail-model");
        if (STATE.data) renderScenarioBreakdown(STATE.data);
        return;
      }
      const expandBtn = ev.target.closest("[data-expand-scenario]");
      if (expandBtn) {
        const row = expandBtn.closest("tr.scenario-row");
        toggleScenarioRow(row);
        return;
      }
      // テキスト選択操作を邪魔しない場合のみ行クリックで展開
      const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
      if (sel && String(sel).length > 0) return;
      const row = ev.target.closest("tr.scenario-row");
      toggleScenarioRow(row);
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    fetchStatus({ manual: false });
    configureAutoRefresh(STATE.refreshIntervalSec);
  });
})();
