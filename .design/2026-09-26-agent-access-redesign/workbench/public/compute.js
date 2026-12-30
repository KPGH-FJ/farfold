// Offline, scripted workbench scenes. No real files, accounts, or routing.
(() => {
  "use strict";
  const $ = (selector) => document.querySelector(selector);
  const dialog = $("dialog");
  const scene = $("#scene");
  const paths = {
    ax: { agent: "OpenCode", model: "模型 A", service: "plan" },
    bx: { agent: "Goose", model: "模型 B", service: "plan" },
    ay: { agent: "OpenCode", model: "模型 A", service: "api" },
    az: { agent: "OpenCode", model: "模型 C", service: "team" },
  };
  const resources = {
    plan: {
      name: "个人套餐",
      kind: "套餐 API",
      payer: "个人项目",
      use: "还可用 40 次",
      note: "两款程序共用 40 次 · 明日重置 · 用完暂停",
      on: true,
    },
    api: {
      name: "工作 API",
      kind: "按量 API",
      payer: "设计组项目",
      use: "本月 ¥38.20",
      note: "按量付费 · 本次示例上限 ¥1.00",
      on: true,
    },
    team: {
      name: "团队服务",
      kind: "企业服务",
      payer: "编辑部",
      use: "暂无数据",
      note: "仅供手选演示 · 费用由组织承担",
      on: true,
      hidden: true,
    },
  };
  const sample = "把读书会资料整理成一页活动邀请函，能在浏览器打开。";
  const change = "只把开始时间改为上午 11 点，其他内容保持不变。";
  const policy = {
    enabled: false,
    pairs: ["ax", "bx"],
    fallback: "OpenCode",
    order: "plan",
    cost: "free",
    data: "project",
    reserve: false,
  };
  const draft = { text: sample, attachment: true, folder: true, path: "ax", auto: false };
  const works = [];
  let screen = "draft",
    current = null,
    view = "resource",
    hold = null;
  let expanded = false,
    noticeTimer,
    focusOrigin;
  const icons = {
    plus: "M12 5v14M5 12h14",
    draft: "M15 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2V9M10 14l1-4 8-8 3 3-8 8-4 1Z",
    library: "M3 5v15M8 4v16M13 4v16M17 5l4 14",
    box: "m3 7 9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10",
    file: "M6 2h8l5 5v15H5V2ZM14 2v6h5M8 13h8M8 17h6",
    folder: "M2 7V5a1 1 0 0 1 1-1h6l3 3h9a1 1 0 0 1 1 1v11H2V7ZM2 10h20",
    sliders: "M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z",
    layers: "m2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
    arrow: "M12 20V5m-7 7 7-7 7 7",
    down: "m6 9 6 6 6-6",
    right: "m9 6 6 6-6 6",
    back: "M20 12H4m6-6-6 6 6 6",
    close: "m6 6 12 12M6 18 18 6",
    spark: "M11 3c1 7 2 8 9 9-7 1-8 2-9 9-1-7-2-8-9-9 7-1 8-2 9-9ZM19 2v5m-2.5-2.5h5",
    chat: "M4 4h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6 4V5a1 1 0 0 1 1-1Z",
  };
  const icon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${icons[name]}"/></svg>`;
  const logo = (agent) => `<img class="agent" alt="" src="./agents/${agent.toLowerCase()}.svg">`;
  const esc = (s) =>
    String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const btn = (a, label, cls = "", extra = "") =>
    `<button data-act="${a}" class="${cls}" ${extra}>${label}</button>`;
  const glyph = (a, ico, label, cls = "") =>
    btn(a, icon(ico), cls, `aria-label="${label}" title="${label}"`);
  const nameOf = (id) => resources[paths[id].service].name;
  const labelOf = (id) => `${paths[id].agent} · ${paths[id].model} · ${nameOf(id)}`;
  const visiblePairs = () => Object.keys(paths).filter((k) => !resources[paths[k].service].hidden);
  const available = (k) => resources[paths[k].service].on && !resources[paths[k].service].hidden;
  function notify(text) {
    clearTimeout(noticeTimer);
    $("#notice").textContent = text;
    noticeTimer = setTimeout(() => ($("#notice").textContent = ""), 3200);
  }
  function pop(title, body, actions = "") {
    if (!dialog.open) focusOrigin = document.activeElement?.dataset.act;
    dialog.innerHTML = `<div class="row"><h2 id="title">${title}</h2>${glyph("close", "close", "关闭")}</div>${body}${actions ? `<footer>${btn("close", "取消")}${actions}</footer>` : ""}`;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  function dismiss() {
    dialog.close();
    if (focusOrigin) document.querySelector(`[data-act="${focusOrigin}"]`)?.focus();
  }
  function rail() {
    const link = (s, t, i) => btn(s, icon(i) + t, screen === s ? "active" : "");
    $("#rail").innerHTML = `
    <div class="brand"><img src="./assets/brand/mark.svg" alt=""><img src="./assets/brand/wordmark.svg" alt="Farfold"></div>
    ${btn("draft", icon("draft") + "新对话", "outlined")}
    ${link("library", "所有对话", "library")}
    ${link("agents", "我的 Agent", "box")}
    <p class="caption">最近</p>
    <div class="recents">
    ${draft.text || draft.attachment ? btn("draft", icon("file") + `<span>${hold?.unknown ? "读书会邀请函" : "邀请函草稿"}</span><small>${hold?.unknown ? "待核对" : hold?.locked ? "准备中" : "未发"}</small>`, screen === "draft" ? "active" : "") : ""}
    ${works.map((w) => btn("open:" + w.id, icon("chat") + `<span>${w.title}</span>${w.stage === "approval" ? "<small>待回应</small>" : ""}`, screen === "work" && w === current ? "active" : "")).join("")}
    </div>
    <div class="bottom">${link("settings", "账号与服务", "layers")}${btn("policy", icon("sliders") + "自动选择" + `<small>${policy.enabled ? "已开启" : "已关闭"}</small>`)}</div>`;
  }
  function top(title, buttons = "") {
    return `<div class="top row"><h2>${title}</h2><div class="actions">${buttons}</div></div>`;
  }
  function render(focus) {
    rail();
    const body = { draft: editor, settings: settings, agents: agents, library: library, work: thread }[
      screen
    ]();
    $("#main").innerHTML = body;
    const overlay = expanded && matchMedia("(max-width:1120px)").matches;
    if ($(".conversation")) $(".conversation").inert = overlay;
    if (hold?.locked && screen === "draft")
      $("#main")
        .querySelectorAll(".tools button,.attachment button:not([data-act=material])")
        .forEach((b) => (b.disabled = true));
    const target = focus ? $(focus) : $("#main");
    target?.focus({ preventScroll: true });
    if ($(".stream")) $(".stream").scrollTop = $(".stream").scrollHeight;
  }
  function go(to) {
    if (dialog.open) dismiss();
    expanded = false;
    $("#notice").textContent = "";
    screen = to;
    render();
  }
  function editor() {
    const mode = draft.auto
      ? icon("spark") + "自动选择"
      : logo(paths[draft.path].agent) + paths[draft.path].agent;
    const attached =
      btn("material", icon("file") + "读书会资料.txt", "") + glyph("detach", "close", "移除附件");
    return (
      top("新对话", btn("policy", icon("sliders") + "使用范围")) +
      `
    <section class="center"><div class="start">
      <h1>今天想完成什么工作？</h1>
      <div class="composer">
       ${draft.attachment ? `<div class="attachment">${attached}</div>` : ""}
       <textarea id="text" aria-label="工作要求" placeholder="输入任务，或添加材料…" rows="3" ${hold?.locked ? "readonly" : ""}>${esc(draft.text)}</textarea>
       <div class="tools">
        ${glyph("attach", "plus", "添加示例材料")}
        ${btn("mode", mode + icon("down"), "choice")}
        ${draft.auto ? "" : btn("pick", paths[draft.path].model + " · " + nameOf(draft.path) + icon("down"), "choice")}
        ${btn("folder", icon("folder") + (draft.folder ? "读书会" : "工作文件夹") + icon("down"), "choice")}
        ${hold?.locked ? `<small class="last">${hold.unknown ? "待核对" : "准备中"}</small>` : glyph("send", "arrow", "发送", "primary send last")}
       </div>
      </div>
      ${hold ? `<div role="status" class="hold"><span>${hold.message}</span>${btn(hold.act, hold.label, "outlined")}</div>` : ""}
      <div class="sub">${draft.auto ? "自动选择已开启" : "手选"} · ${btn(draft.auto ? "policy" : "enable", draft.auto ? "调整使用范围" : "开启自动选择", "inline")}</div>
    </div></section>`
    );
  }
  function picker(filter) {
    const rows = visiblePairs()
      .filter((k) => !filter || paths[k].agent === filter)
      .map((k) =>
        btn(
          "select:" + k,
          logo(paths[k].agent) + labelOf(k) + (!available(k) ? " · 已暂停" : "") + icon("right"),
          "item",
          available(k) ? "" : "disabled",
        ),
      )
      .join("");
    pop("手动选择", rows + btn("settings", "管理账号与服务", "inline"));
  }
  function library() {
    return (
      top("所有对话") +
      `<section class="page"><h1>所有对话</h1>
    ${works.map((w) => btn("open:" + w.id, logo(paths[w.path].agent) + `<span>${w.title}<small>${labelOf(w.path)}</small></span>${icon("right")}`, "item")).join("") || '<p class="muted">还没有对话。首条消息接纳后会出现在这里。</p>'}
    ${btn("draft", draft.text ? "返回草稿" : "新建对话", "outlined")}</section>`
    );
  }

  function agents() {
    return (
      top("我的 Agent", btn("draft", icon("back") + "返回新稿")) +
      `<section class="page"><h1>我的 Agent</h1>
    <p class="muted">演示中的两款程序</p>
    ${["OpenCode", "Goose"]
      .map(
        (
          agent,
        ) => `<div class="agentRow row"><div class="actions">${logo(agent)}<div><strong>${agent}</strong><small>${visiblePairs().filter((k) => paths[k].agent === agent && available(k)).length} 份资源可用</small></div></div>
    ${btn("pick:" + agent, "选择服务", "outlined")}</div>`,
      )
      .join("")}
    ${btn("settings", "管理账号与服务", "inline")}</section>`
    );
  }
  function settings() {
    const byAgent = view === "agent";
    const items = byAgent
      ? visiblePairs().map((k) => {
          const p = paths[k],
            r = resources[p.service];
          return btn(
            "detail:" + p.service,
            `<b>${logo(p.agent)}${p.agent}</b><span>${p.model}</span><span>${r.name}</span>${state(r)}${icon("right")}`,
            "tableRow",
          );
        })
      : Object.entries(resources)
          .filter(([, r]) => !r.hidden)
          .map(([id, r]) =>
            btn(
              "detail:" + id,
              `<b>${icon("layers")}${r.name}</b><span>${r.kind}</span><span>${r.use}</span>${state(r)}${icon("right")}`,
              "tableRow",
            ),
          );
    return (
      top("设置", btn("draft", icon("back") + "返回新稿")) +
      `<section class="page">
    <div class="row"><h1>账号与服务</h1>${btn("add", icon("plus") + "添加资源", "outlined")}</div>
    <div class="tabs">${btn("view:resource", "我的资源", !byAgent ? "selected" : "", `aria-pressed="${!byAgent}"`)}${btn("view:agent", "按 Agent 查看", byAgent ? "selected" : "", `aria-pressed="${byAgent}"`)}</div>
    <div class="tableRow heading">${(byAgent ? ["Agent", "模型", "来源", "状态"] : ["名称", "类型", "用量", "状态"]).map((x) => `<span>${x}</span>`).join("")}</div>
    ${items.join("") || '<p class="muted">还没有可用资源。可以添加一份示例配置。</p>'}
    <div class="legend">用量为示例数据，个人套餐按共享额度计算一次。</div>
    <div class="row callout"><div><strong>自动选择</strong><small>${policy.enabled ? "已开启" : "已关闭"} · 只对新对话生效</small></div>${btn("policy", "设置使用范围", "outlined")}</div>
    </section>`
    );
  }
  function state(r) {
    return `<span class="${r.on ? "green" : "muted"}">${r.on ? "可用" : "已暂停"}</span>`;
  }
  function details(id) {
    const r = resources[id];
    const list = visiblePairs()
      .filter((k) => paths[k].service === id)
      .map((k) =>
        btn(
          "select:" + k,
          logo(paths[k].agent) + paths[k].agent + " · " + paths[k].model + "<small>用于新稿</small>",
          "item",
          r.on ? "" : "disabled",
        ),
      )
      .join("");
    pop(
      r.name,
      `<div class="facts"><div class="row">${r.kind} · ${r.payer}${state(r)}</div>
    <strong>${r.use}</strong><small>${r.note} · 刚刚核对（模拟）</small></div>
    <h3>适用的 Agent 与模型</h3>${list}
    ${id !== "team" ? btn("policy", "自动使用范围", "inline") : ""}
    <footer>${btn("remove:" + id, "移除", "danger")}${btn("reauth:" + id, "重新授权", "outlined")}${btn("pause:" + id, r.on ? "暂停使用" : "恢复使用", "outlined")}</footer>`,
    );
  }
  const check = (id, text, selected) =>
    `<label class="check"><input type="checkbox" id="${id}" ${selected ? "checked" : ""}>${text}</label>`;
  function select(id, label, options) {
    return `<label class="row">${label}<select id="${id}">${Object.entries(options)
      .map(([k, v]) => `<option value="${k}" ${policy[id] === k ? "selected" : ""}>${v}</option>`)
      .join("")}</select></label>`;
  }
  function preferences(enable) {
    pop(
      "自动选择",
      `<p class="muted">只使用勾选的程序和来源。发送时，工作要求和材料会交给实际使用的程序与服务。</p>
    ${check("enabled", "在新对话中启用", enable || policy.enabled)}
    <h3>允许的程序与资源</h3>
    ${
      ["ax", "bx", "ay"]
        .filter((k) => available(k))
        .map((k) =>
          check(k, logo(paths[k].agent) + paths[k].agent + " · " + nameOf(k), policy.pairs.includes(k)),
        )
        .join("") || "<p>请先恢复或添加资源。</p>"
    }
    ${select("fallback", "并列时优先", { OpenCode: "OpenCode", Goose: "Goose", ask: "由我手选" })}
    ${select("cost", "自动使用费用", { free: "不额外付费", ask: "付费前询问", paid: "允许工作 API（每次 ≤ ¥1）" })}
    ${select("order", "来源顺序", { plan: "个人套餐优先", api: "工作 API 优先" })}
    ${select("data", "读书会文件夹", { project: "限已授权服务", local: "仅本机" })}
    <details><summary>高级</summary>${check("reserve", "为个人套餐保留最后 40 次", policy.reserve)}</details>
    <p id="warning" role="alert"></p>`,
      btn("save", "保存设置", "primary", enable ? 'data-activate="yes"' : ""),
    );
  }
  function savePolicy(activateDraft) {
    const pairs = ["ax", "bx", "ay"].filter((k) => $("#" + k)?.checked);
    const enabled = $("#enabled").checked;
    if (enabled && !pairs.length) {
      $("#warning").textContent = "请至少选一个可用的程序与来源。";
      return;
    }
    Object.assign(policy, {
      enabled,
      pairs,
      fallback: $("#fallback").value,
      cost: $("#cost").value,
      order: $("#order").value,
      data: $("#data").value,
      reserve: $("#reserve").checked,
    });
    if (!hold?.unknown) {
      draft.auto = enabled && (activateDraft || draft.auto);
      hold = null;
    }
    dismiss();
    render();
    notify(enabled ? "使用范围已保存" : "自动选择已关闭，已保留原对话");
  }
  function stopDraft(message, act, label, locked = false) {
    hold = { message, act, label, locked };
    render();
  }
  // Each scene uses a fixed example outcome. It never evaluates the user's text.
  function send() {
    if (hold?.locked || screen !== "draft") return;
    if (!draft.text.trim()) return stopDraft("尚未发送，请输入要求。", "write", "继续写");
    if (!draft.folder) return stopDraft("尚未发送，请选择工作文件夹。", "folder", "选择文件夹");
    let k = draft.path;
    if (draft.auto) {
      const defaults = policy.fallback === "Goose" ? ["bx", "ax", "ay"] : ["ax", "ay", "bx"];
      const options =
        scene.value === "one"
          ? ["ay"]
          : scene.value === "blocked"
            ? []
            : scene.value === "style"
              ? ["bx", "ax", "ay"]
              : defaults;
      const inScope = options.filter(
        (key) => available(key) && policy.pairs.includes(key) && policy.data !== "local",
      );
      const permitted = inScope.filter((key) =>
        key === "ay" ? policy.cost === "paid" : !policy.reserve,
      );
      if (
        scene.value !== "style" &&
        policy.fallback === "ask" &&
        permitted.includes("bx") &&
        permitted.length > 1
      )
        return stopDraft("尚未发送，请手动选择。", "pick", "手动选择");
      k = permitted[0];
      // A one-time confirmation is useful only when nothing is already eligible.
      if (!k && policy.cost === "ask" && inScope.includes("ay")) k = "ay";
      if (k === "ax" && permitted.includes("ay") && policy.order === "api") k = "ay";
      if (!k) return stopDraft("尚未发送，请调整使用范围或手选。", "policy", "调整范围");
    }
    if (policy.data === "local") return stopDraft("尚未发送，此文件夹仅限本机。", "policy", "调整范围");
    if (!available(k)) return stopDraft("尚未发送，原资源不可用。", "settings", "管理资源");
    if (paths[k].service === "plan" && policy.reserve)
      return stopDraft("尚未发送，需保留套餐额度。", "policy", "调整范围");
    if (paths[k].service === "api" && (!draft.auto || policy.cost === "ask")) {
      pop(
        "确认本次费用",
        `<p>${labelOf(k)}</p><p>本次工作要求和所附材料将交给工作 API。由设计组项目付费，示例上限 ¥1.00。</p>`,
        btn("pay:" + k, "同意并发送", "primary"),
      );
      return;
    }
    accept(k);
  }
  function accept(k, original = false) {
    if (dialog.open) dismiss();
    if (!original && scene.value === "prep") return stopDraft("正在准备…", "withdraw", "撤回", true);
    if (!original && scene.value === "lost") {
      hold = {
        locked: true,
        unknown: true,
        path: k,
        message: "发送结果未知，请核对原请求。",
        act: "lookup",
        label: "核对原请求",
      };
      render();
      return;
    }
    const id = works.length + 1;
    current = {
      id,
      title: "读书会邀请函 " + id,
      path: k,
      stage: "approval",
      request: draft.text,
      attachment: draft.attachment,
      version: 0,
      note: "",
    };
    works.unshift(current);
    Object.assign(draft, { text: "", attachment: false, auto: policy.enabled });
    hold = null;
    go("work");
  }

  function thread() {
    const w = current,
      p = paths[w.path];
    const title = logo(p.agent) + labelOf(w.path);
    const work =
      w.stage === "approval"
        ? `<div class="answer"><p>需要你确认</p><strong>在「读书会」中创建 邀请函.html</strong><p class="muted">只允许本次写入。</p>
      <div class="actions">${btn("approve", "允许这一次", "primary")}${btn("deny", "拒绝", "outlined")}${btn("stop", "停止")}</div></div>`
        : w.stage === "stopped"
          ? `<p>${w.status} · 未创建文件</p>${btn("again", "带回新稿", "outlined")}`
          : `<p>已做好读书会邀请函。时间是上午 10 点，地点在松林书屋。</p>
      ${w.version > 1 ? `<p class="bubble">${esc(w.sent)}</p><p>已将时间改为上午 11 点。地点和其他内容不变。</p>` : ""}
      ${btn("preview", icon("file") + `<span>邀请函.html<small>读书会 · 第 ${w.version} 版</small></span>${icon("right")}`, "artifact")}`;
    const reply =
      w.stage !== "done"
        ? ""
        : `<div class="reply">
    ${!available(w.path) ? `<div class="hold">原资源不可用。${btn("settings", "管理资源", "outlined")}</div>` : ""}
    <div class="composer"><textarea id="feedback" aria-label="修改意见" rows="2" placeholder="继续输入…">${esc(w.note)}</textarea>
      <div class="tools">${w.version === 1 ? btn("editTime", "改到上午 11 点", "choice") : ""}<small>${icon("folder")}读书会</small>
      ${glyph("reply", "arrow", "发送修改意见", "primary send last")}</div></div></div>`;
    return `<div class="workspace"><section class="conversation">${top(title, w.stage === "approval" ? "<small>待回应</small>" : w.stage === "done" ? "<small>已完成</small>" : "<small>已结束</small>")}
    <div class="stream"><div class="messages">
    <p class="bubble">${w.attachment ? "<small>读书会资料.txt</small>" : ""}${esc(w.request)}</p>
    <div class="byline">${logo(p.agent)}${p.agent}</div>${work}</div></div>${reply}</section>
    ${expanded ? preview(w) : ""}</div>`;
  }
  function preview(w) {
    return `<aside aria-label="文件预览">
      ${top("邀请函.html", glyph("collapse", "close", "收起预览"))}
      <div class="paper"><div class="poster">
      <div class="edition">松林书屋 <i></i> 春季活动</div>
      <div class="book" aria-hidden="true"><b></b><b></b><b></b></div>
      <h2>春日读书会</h2><p>带一本你最近喜欢的书。<br>一起读，也一起聊聊。</p>
      <div class="date">04 / 12 <em>${w.version === 1 ? "10" : "11"}:00</em></div></div>
      <div class="row"><small>第 ${w.version} 版 · 文件示例</small>${w.version === 1 ? btn("editTime", "修改时间", "outlined") : ""}</div></div></aside>`;
  }
  function reply(confirmed = false) {
    if (policy.data === "local") {
      notify("此文件夹仅限本机，已保留修改意见。");
      return;
    }
    if (!available(current.path)) {
      notify("原资源不可用，请先恢复原来源。");
      return;
    }
    if (current.version !== 1 || current.note.trim() !== change) {
      notify("演示仅支持将原稿改到上午 11 点。");
      return;
    }
    if (paths[current.path].service === "plan" && policy.reserve) {
      notify("需保留套餐额度，修改意见已保留。");
      return;
    }
    if (!confirmed && paths[current.path].service === "api") {
      pop(
        "确认本次费用",
        "<p>修改意见将交给原工作 API，设计组项目付费。本次示例上限 ¥1.00。</p>",
        btn("payReply", "同意并发送", "primary"),
      );
      return;
    }
    current.version = 2;
    current.sent = current.note;
    current.note = "";
    expanded = true;
    render();
    notify("已更新至第 2 版");
  }
  function showHelp() {
    pop(
      "试用这份交互样例",
      `<ol>
    <li>可先用手选发一份邀请函，或点「开启自动选择」确认允许的范围。</li>
    <li>在「账号与服务」暂停个人套餐，返回新稿发送。再恢复套餐或手选工作 API。</li>
    <li>发送后允许写入，点击邀请函预览。用「修改时间」把意见放回原对话，再发送查看新版。</li>
    <li>顶部可切换首发情境。「偏好版式」「只用工作 API」和「无法自动选择」用于自动模式。付费来源须先单独允许。</li>
    </ol><p class="muted">这是固定情境演示，只展示邀请函样例，不解析你输入的要求。请勿输入私人信息。关闭或重置会清除本页演示数据。</p>`,
    );
  }
  matchMedia("(max-width:1120px)").addEventListener("change", () => {
    if (expanded) render('[data-act="collapse"]');
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "text") {
      draft.text = e.target.value;
      rail();
    }
    if (e.target.id === "feedback") current.note = e.target.value;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !dialog.open && expanded) {
      expanded = false;
      render('[data-act="preview"]');
    }
    if (e.key === "Enter" && !e.isComposing && !e.shiftKey && e.target.tagName === "TEXTAREA") {
      e.preventDefault();
      if (e.target.id === "text") send();
      if (e.target.id === "feedback") reply();
    }
  });
  scene.addEventListener("change", () => {
    if (!hold?.locked) hold = null;
    if (screen === "draft") render();
    notify("已切换首发演示，已接纳的对话保持原样");
  });
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-act]");
    if (!button || button.disabled) return;
    const [a, id] = button.dataset.act.split(":");
    const r = resources[id];
    if (
      hold?.locked &&
      ["select", "mode", "pick", "folder", "setFolder", "attach", "detach", "again", "enable"].includes(
        a,
      )
    ) {
      notify(hold.unknown ? "请先核对原请求。" : "请先撤回正在准备的工作。");
      return;
    }
    switch (a) {
      case "draft":
      case "settings":
      case "library":
      case "agents":
        go(a);
        break;
      case "help":
        showHelp();
        break;
      case "reset":
        pop(
          "重置演示",
          "<p>清除当前页面的模拟对话、草稿和设置？</p>",
          btn("reload", "重置演示", "primary"),
        );
        break;
      case "reload":
        location.reload();
        break;
      case "close":
        dismiss();
        break;
      case "mode":
        pop("新对话", btn("manual", "手动选择", "item") + btn("enable", "自动选择", "item"));
        break;
      case "enable":
        if (!policy.enabled) {
          preferences(true);
          break;
        }
        draft.auto = true;
        hold = null;
        go("draft");
        break;
      case "manual":
      case "pick":
        picker(id);
        break;
      case "select":
        draft.path = id;
        draft.auto = false;
        hold = null;
        go("draft");
        break;
      case "attach":
        draft.attachment = true;
        render("#text");
        break;
      case "material":
        pop(
          "读书会资料.txt",
          "<p>4 月 12 日，上午 10 点，松林书屋。带一本你最近喜欢的书。一起读，也一起聊聊。</p>",
        );
        break;
      case "detach":
        draft.attachment = false;
        render("#text");
        break;
      case "folder":
        pop(
          "工作文件夹",
          btn("setFolder:yes", icon("folder") + "读书会", "item") +
            (draft.folder ? btn("setFolder:no", "移除工作位置", "inline") : ""),
        );
        break;
      case "setFolder":
        draft.folder = id === "yes";
        hold = null;
        dismiss();
        render("#text");
        break;
      case "write":
        $("#text").focus();
        break;
      case "send":
        send();
        break;
      case "pay":
        accept(id);
        break;
      case "withdraw":
        hold = null;
        render("#text");
        notify("已撤回，尚未发送");
        break;
      case "lookup":
        accept(hold.path, true);
        notify("已核到原请求，未重复发送");
        break;
      case "policy":
        preferences(false);
        break;
      case "save":
        savePolicy(button.dataset.activate === "yes");
        break;
      case "view":
        view = id;
        render(`[data-act="view:${id}"]`);
        break;
      case "detail":
        details(id);
        break;
      case "pause":
        r.on = !r.on;
        if (!hold?.unknown) hold = null;
        dismiss();
        render();
        notify(r.on ? "已恢复使用" : "已暂停，原对话和草稿保留");
        break;
      case "reauth":
        pop(
          "重新授权",
          `<p>核对 ${r.name} · ${r.payer}。此次只模拟确认原身份，不发送任务。</p>`,
          btn("confirmed:" + id, "确认原身份", "primary"),
        );
        break;
      case "confirmed":
        r.on = true;
        dismiss();
        render();
        notify("已核对原身份（模拟）");
        break;
      case "remove":
        pop(
          "移除" + r.name,
          `<p>相关 Agent 将不能再使用此资源，保留历史和草稿。移除本地配置不会撤销服务端授权。</p>`,
          btn("forget:" + id, "确认移除", "primary"),
        );
        break;
      case "forget":
        if (works.some((w) => w.stage === "approval" && paths[w.path].service === id) || hold?.locked) {
          pop("请先核对原工作", "<p>仍有需要处理的请求，已保留资源。</p>");
          break;
        }
        r.hidden = true;
        r.on = false;
        policy.pairs = policy.pairs.filter((k) => paths[k].service !== id);
        dismiss();
        render();
        notify("已移除示例资源");
        break;
      case "add":
        pop(
          "添加示例资源",
          "<p>只使用预置资料，不需要输入密钥。</p>" +
            Object.entries(resources)
              .filter(([, v]) => v.hidden)
              .map(([k, v]) => btn("restore:" + k, icon("layers") + v.name + " · " + v.kind, "item"))
              .join("") +
            (Object.values(resources).every((v) => !v.hidden) ? "<p>示例资源已全部添加。</p>" : ""),
        );
        break;
      case "restore":
        r.on = true;
        r.hidden = false;
        dismiss();
        render();
        notify("已添加，未开启自动使用");
        break;
      case "open":
        current = works.find((w) => w.id === Number(id));
        go("work");
        break;
      case "approve":
        current.stage = "done";
        current.version = 1;
        render();
        notify("已生成邀请函示例");
        break;
      case "deny":
      case "stop":
        current.stage = "stopped";
        current.status = a === "deny" ? "已拒绝" : "已停止";
        render();
        break;
      case "again":
        if (draft.text || draft.attachment) {
          notify("请先处理已有新稿，原工作仍保留。");
          break;
        }
        Object.assign(draft, {
          text: current.request,
          attachment: current.attachment,
          path: current.path,
          auto: false,
        });
        go("draft");
        break;
      case "preview":
        expanded = true;
        render('[data-act="collapse"]');
        break;
      case "collapse":
        expanded = false;
        render('[data-act="preview"]');
        break;
      case "editTime":
        if (!current.note) current.note = change;
        else if (current.note !== change) notify("已保留修改意见。清空后可填入示例。");
        expanded = false;
        render("#feedback");
        break;
      case "reply":
        reply();
        break;
      case "payReply":
        dismiss();
        reply(true);
        break;
    }
  });
  render();
})();
