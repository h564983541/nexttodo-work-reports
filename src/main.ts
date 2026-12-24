import "./style.css";

const zh = () => nt.context.language === "zh";
const t = (a: string, b: string) => (zh() ? a : b);

type Kind = "week" | "month" | "quarter" | "half" | "year";
const KINDS: { id: Kind; zh: string; en: string }[] = [
  { id: "week", zh: "周报", en: "Weekly" },
  { id: "month", zh: "月报", en: "Monthly" },
  { id: "quarter", zh: "季报", en: "Quarterly" },
  { id: "half", zh: "半年报", en: "Half-year" },
  { id: "year", zh: "年报", en: "Yearly" },
];

let kind: Kind = "week";
let offset = 0; // 0 = 本期, -1 = 上期
let generating = false;

const fmt = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function range(k: Kind = kind, off: number = offset): { start: string; end: string; label: string } {
  const now = new Date();
  const y = now.getFullYear(), m = now.getMonth();
  let s: Date, e: Date, label: string;
  if (k === "week") {
    const monday = new Date(y, m, now.getDate() - ((now.getDay() + 6) % 7) + off * 7);
    s = monday; e = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    label = `${fmt(s)} ~ ${fmt(e)}`;
  } else if (k === "month") {
    s = new Date(y, m + off, 1); e = new Date(y, m + off + 1, 0);
    label = t(`${s.getFullYear()}年${s.getMonth() + 1}月`, `${s.getFullYear()}-${s.getMonth() + 1}`);
  } else if (k === "quarter") {
    const q = Math.floor(m / 3) + off;
    s = new Date(y, q * 3, 1); e = new Date(y, q * 3 + 3, 0);
    label = t(`${s.getFullYear()}年${Math.floor(s.getMonth() / 3) + 1}季度`, `${s.getFullYear()} Q${Math.floor(s.getMonth() / 3) + 1}`);
  } else if (k === "half") {
    const h = Math.floor(m / 6) + off;
    s = new Date(y, h * 6, 1); e = new Date(y, h * 6 + 6, 0);
    label = t(`${s.getFullYear()}年${s.getMonth() < 6 ? "上" : "下"}半年`, `${s.getFullYear()} H${s.getMonth() < 6 ? 1 : 2}`);
  } else {
    s = new Date(y + off, 0, 1); e = new Date(y + off, 11, 31);
    label = t(`${s.getFullYear()}年`, `${s.getFullYear()}`);
  }
  return { start: fmt(s), end: fmt(e), label };
}

const app = document.querySelector<HTMLElement>("#app")!;
app.innerHTML = `
  <nt-segmented id="kinds"></nt-segmented>
  <nt-card>
    <div class="bar">
      <nt-button id="prev" variant="text">‹</nt-button>
      <span id="label" class="label"></span>
      <nt-button id="next" variant="text">›</nt-button>
    </div>
    <div class="chips">
      <nt-chip id="chipDiary"></nt-chip>
      <nt-chip id="chipDone"></nt-chip>
      <nt-chip id="chipInbox"></nt-chip>
    </div>
    <div class="actions"><nt-button id="gen"></nt-button></div>
  </nt-card>
  <nt-card id="resultCard" label="${t("总结", "Report")}">
    <div id="result"></div>
    <div class="rowActions">
      <nt-button id="edit" variant="text"></nt-button>
      <nt-button id="copy" variant="text"></nt-button>
      <nt-button id="export" variant="text"></nt-button>
    </div>
  </nt-card>
  <nt-card label="${t("定稿学习", "Learn from a final")}">
    <textarea id="pasteFinal" class="editor" rows="8" maxlength="5000"></textarea>
    <div class="rowActions">
      <span id="pasteCount" class="count"></span>
      <nt-button id="learnPaste" variant="tonal"></nt-button>
    </div>
  </nt-card>
  <nt-card label="${t("AI 记忆", "AI memory")}">
    <div id="memory" class="memory"></div>
    <div class="rowActions"><nt-button id="clearMemory" variant="text"></nt-button></div>
  </nt-card>`;

const seg = app.querySelector("#kinds")!;
for (const k of KINDS) {
  const o = document.createElement("option");
  o.value = k.id; o.textContent = t(k.zh, k.en);
  seg.append(o);
}
(seg as unknown as { value: string }).value = kind;
seg.addEventListener("change", () => {
  kind = (seg as unknown as { value: string }).value as Kind;
  offset = 0;
  preferDraftKey = "";
  void draw();
});

const inRange = (day: string, r: { start: string; end: string }) => day >= r.start && day <= r.end;

async function collect(k: Kind = kind, off: number = offset) {
  const r = range(k, off);
  const { tasks, folders, completions, plugins } = await nt.data();
  const byId = new Map(tasks.map((x) => [x.id, x]));

  // 日记：工作日记插件公开的数据
  const diary: { date: string; text: string }[] = [];
  const diaryPlugin = (plugins ?? []).find((p) => p.name === "工作日记" || p.name === "Work diary" || p.id.endsWith("work-diary"));
  if (diaryPlugin) {
    try {
      const keys = await nt.plugins.keys(diaryPlugin.id);
      for (const key of keys.filter((k) => k.startsWith("public:diary:")).sort()) {
        const date = key.slice("public:diary:".length);
        if (!inRange(date, r)) continue;
        const v = (await nt.plugins.get(diaryPlugin.id, key)) as { text?: string } | undefined;
        if (v?.text?.trim()) diary.push({ date, text: v.text.trim() });
      }
    } catch { /* 没装日记插件或读不到就跳过 */ }
  }

  // 完成的待办
  const done = new Map<string, string>();
  for (const c of completions) {
    if (!c.deleted && inRange(c.done, r) && byId.has(c.task_id)) done.set(c.task_id, byId.get(c.task_id)!.title);
  }
  for (const task of tasks) {
    if (task.done_at && !task.dropped && inRange(fmt(new Date(task.done_at)), r)) done.set(task.id, task.title);
  }

  // 收集箱：名为收集箱/Inbox 的文件夹 + 根目录未归档的未完成事项
  const inboxFolders = new Set(folders.filter((f) => ["收集箱", "Inbox", "inbox"].includes(f.name)).map((f) => f.id));
  // 未完成按「该期结束时」算：期后才建的、期后才做完的都不串期；暂停的重复事项不算待办
  const endMs = new Date(`${r.end}T23:59:59`).getTime();
  const openAtEnd = (x: (typeof tasks)[number]) =>
    !x.paused && x.created_at <= endMs && (!x.done_at || x.done_at > endMs);
  const inbox = tasks.filter((x) => openAtEnd(x) && (x.folder_id === null || inboxFolders.has(x.folder_id)));
  const pending = tasks.filter((x) => openAtEnd(x) && x.folder_id !== null && !inboxFolders.has(x.folder_id));

  return { r, diary, done: [...done.values()], inbox, pending };
}


async function loadMemory(): Promise<string[]> {
  const m = (await nt.storage.get("memory:profile")) as { lessons?: string[] } | undefined;
  return m?.lessons ?? [];
}

async function recentFinals(k: Kind, excludeStart: string): Promise<string[]> {
  const keys = (await nt.storage.keys()).filter((x) => x.startsWith(`report:${k}:`)).sort().reverse();
  const out: string[] = [];
  for (const key of keys) {
    if (key.endsWith(excludeStart)) continue;
    const v = (await nt.storage.get(key)) as { final?: string } | undefined;
    if (v?.final) out.push(v.final.slice(0, 3000));
    if (out.length >= 2) break;
  }
  return out;
}

async function memoryBlock(k: Kind, start: string): Promise<string> {
  const lessons = await loadMemory();
  const finals = await recentFinals(k, start);
  if (!lessons.length && !finals.length) return "";
  const lines = ["", "## 写作者的偏好记忆（从他历次修改定稿中提炼，务必遵循）"];
  for (const l of lessons) lines.push(`- ${l}`);
  finals.forEach((f, i) => lines.push("", `## 他最近的定稿范例 ${i + 1}（学结构、语气和取舍，不要抄内容）`, f));
  return lines.join("\n");
}

async function promptOf(c: Awaited<ReturnType<typeof collect>>, k: Kind): Promise<string> {
  const name = KINDS.find((x) => x.id === k)!;
  const lines: string[] = [
    `请根据下面 ${c.r.label}（${c.r.start} 至 ${c.r.end}）的工作记录，写一份${name.zh}。`,
    "要求：用中文，Markdown 格式；按工作类别归纳合并同类项，不要逐条抄流水账；突出完成的主要工作和进展；",
    "结构：一、主要工作完成情况；二、存在的问题与困难（记录里没有就写无）；三、下一步工作计划（结合未完成和收集箱事项推断）；",
    "语气正式、简洁，适合体制内工作汇报；没有依据的内容不要编造，数字以记录为准。",
    "",
  ];
  lines.push(await memoryBlock(k, c.r.start));
  if (c.diary.length) {
    lines.push("## 工作日记");
    for (const d of c.diary) lines.push(`### ${d.date}\n${d.text}`);
    lines.push("");
  }
  if (c.done.length) lines.push("## 本期完成的待办", ...c.done.map((x) => `- ${x}`), "");
  if (c.pending.length) lines.push("## 尚未完成的待办", ...c.pending.slice(0, 100).map((x) => `- ${x.title}${x.due ? `（截止 ${x.due.date}）` : ""}`), "");
  if (c.inbox.length) lines.push("## 收集箱（未归档事项）", ...c.inbox.slice(0, 100).map((x) => `- ${x.title}`), "");
  return lines.join("\n").slice(0, 180000);
}

const resultEl = app.querySelector("#result")!;
let currentText = "";
let drawToken = 0;
let preferDraftKey = ""; // 刚重新生成的那一期先显示新稿，定稿仍保留在存储里

async function draw() {
  const token = ++drawToken;
  const k = kind, off = offset;
  const r = range(k, off);
  app.querySelector("#label")!.textContent = r.label;
  const saved = (await nt.storage.get(`report:${k}:${r.start}`)) as { text?: string; final?: string } | undefined;
  if (token !== drawToken) return;
  currentText = (preferDraftKey === `${k}:${r.start}` ? saved?.text : saved?.final) ?? saved?.text ?? saved?.final ?? "";
  resultEl.innerHTML = "";
  if (currentText) {
    const md = document.createElement("nt-markdown");
    md.setAttribute("text", currentText);
    resultEl.append(md);
  } else {
    const empty = document.createElement("nt-empty");
    empty.setAttribute("icon", "file");
    empty.textContent = t("这一期还没生成，点上面按钮让 AI 总结", "Not generated yet — tap the button above");
    resultEl.append(empty);
  }
  const c = await collect(k, off);
  if (token !== drawToken) return;
  app.querySelector("#chipDiary")!.textContent = t(`日记 ${c.diary.length} 篇`, `${c.diary.length} diary`);
  app.querySelector("#chipDone")!.textContent = t(`完成 ${c.done.length} 项`, `${c.done.length} done`);
  void drawMemory();
  app.querySelector("#chipInbox")!.textContent = t(`收集箱 ${c.inbox.length} 项`, `${c.inbox.length} inbox`);
}

const genBtn = app.querySelector("#gen")!;
genBtn.textContent = t("AI 生成总结", "Generate with AI");
genBtn.addEventListener("click", async () => {
  if (generating) return;
  const model = await nt.ai.available();
  if (!model) {
    await nt.ui.toast(t("先在 NextTodo 设置里配置 AI 整理用的模型", "Set up the AI model in NextTodo settings first"));
    return;
  }
  const k = kind, off = offset; // 生成中切期不串：素材、提示词、保存都按点击时这一期
  generating = true;
  genBtn.textContent = t("AI 总结中…", "Generating…");
  try {
    const c = await collect(k, off);
    if (!c.diary.length && !c.done.length && !c.inbox.length) {
      await nt.ui.toast(t("这一期没有日记、完成事项或收集箱内容，没什么可总结的", "Nothing to summarize in this period"));
      return;
    }
    const answer = await nt.ai.complete({
      system: "你是一名擅长写工作汇报的秘书，归纳准确、不编造。",
      messages: [{ role: "user", content: await promptOf(c, k) }],
    });
    currentText = answer.text.trim();
    const prev = (await nt.storage.get(`report:${k}:${c.r.start}`)) as { final?: string } | undefined;
    await nt.storage.set(`report:${k}:${c.r.start}`, { text: currentText, draft: currentText, ...(prev?.final ? { final: prev.final } : {}), at: Date.now() });
    preferDraftKey = `${k}:${c.r.start}`;
    await draw();
    await nt.ui.toast(prev?.final
      ? t("已生成新稿，这一期的定稿保留未动", "New draft saved; the final for this period is kept")
      : t("已生成并保存", "Generated and saved"));
  } catch (e) {
    const code = (e as { code?: string }).code;
    await nt.ui.toast(code === "forbidden"
      ? t("AI 整理在这台设备上没启用，去设置里打开", "AI is not enabled on this device")
      : t("生成失败，稍后再试", "Generation failed, try again later"));
  } finally {
    generating = false;
    genBtn.textContent = t("AI 生成总结", "Generate with AI");
  }
});

const copyBtn = app.querySelector("#copy")!;
copyBtn.textContent = t("复制", "Copy");
copyBtn.addEventListener("click", async () => {
  if (!currentText) return;
  await nt.device.copy(currentText);
  await nt.ui.toast(t("已复制", "Copied"));
});

const exportBtn = app.querySelector("#export")!;
exportBtn.textContent = t("导出 .md", "Export .md");
exportBtn.addEventListener("click", async () => {
  if (!currentText) return;
  const r = range();
  await nt.files.save(new Blob([currentText], { type: "text/markdown" }), `${r.label}${KINDS.find((k) => k.id === kind)!.zh}.md`);
});

app.querySelector("#prev")!.addEventListener("click", () => { offset--; preferDraftKey = ""; void draw(); });
app.querySelector("#next")!.addEventListener("click", () => { if (offset < 0) { offset++; preferDraftKey = ""; void draw(); } });


async function drawMemory() {
  const lessons = await loadMemory();
  const el = app.querySelector("#memory")!;
  el.innerHTML = "";
  if (!lessons.length) {
    el.textContent = t("还没有记忆。你修改 AI 生成的报告并保存定稿后，它会从你的修改里学习：什么重要、什么该删、什么措辞。", "No memory yet. Edit a generated report and save the final; it learns what matters, what to cut, and your wording.");
    return;
  }
  const ul = document.createElement("ul");
  for (const l of lessons) { const li = document.createElement("li"); li.textContent = l; ul.append(li); }
  el.append(ul);
}

const editBtn = app.querySelector("#edit")!;
editBtn.textContent = t("修改定稿", "Edit final");
editBtn.addEventListener("click", async () => {
  if (!currentText) return;
  const k = kind, r = range(k, offset);
  resultEl.innerHTML = "";
  const ta = document.createElement("textarea");
  ta.className = "editor";
  ta.rows = 18;
  ta.value = currentText;
  const save = document.createElement("nt-button");
  save.textContent = t("保存定稿并让 AI 学习", "Save final & learn");
  resultEl.append(ta, save);
  save.addEventListener("click", async () => {
    const final = ta.value.trim();
    const saved = (await nt.storage.get(`report:${k}:${r.start}`)) as { text?: string; draft?: string } | undefined;
    const draft = saved?.draft ?? saved?.text ?? "";
    await nt.storage.set(`report:${k}:${r.start}`, { text: draft, draft, final, at: Date.now() });
    currentText = final;
    await draw();
    if (draft && final !== draft) {
      await nt.ui.toast(t("定稿已保存，AI 正在从你的修改中学习…", "Saved. Learning from your edits…"));
      try {
        const answer = await nt.ai.complete({
          system: "你负责从作者对 AI 报告的修改中提炼长期写作偏好，只输出 JSON。",
          messages: [{ role: "user", content: "对比 AI 原稿和作者定稿，提炼最多 5 条可长期复用的偏好：他删掉/弱化了什么、强调/新增了什么、结构和措辞习惯、哪些工作对他重要。只写有明确证据的，不要猜。输出 {\"lessons\":[\"...\"]}。\n\n## AI 原稿\n" + draft.slice(0, 20000) + "\n\n## 作者定稿\n" + final.slice(0, 20000) }],
          json: true,
        });
        const lessons = ((answer.json as { lessons?: string[] } | undefined)?.lessons ?? []).filter((x) => typeof x === "string" && x.trim());
        if (lessons.length) {
          const merged = [...new Set([...lessons, ...(await loadMemory())])].slice(0, 40);
          await nt.storage.set("memory:profile", { lessons: merged, updated: Date.now() });
          await drawMemory();
          await nt.ui.toast(t(`学到了 ${lessons.length} 条偏好，下次生成会带上`, `Learned ${lessons.length} preferences`));
        }
      } catch { /* 学习失败不影响定稿 */ }
    } else {
      await nt.ui.toast(t("定稿已保存", "Final saved"));
    }
  });
});

const clearBtn = app.querySelector("#clearMemory")!;
clearBtn.textContent = t("清空记忆", "Clear memory");
clearBtn.addEventListener("click", async () => {
  if (await nt.ui.confirm(t("清空 AI 学到的全部偏好？定稿本身不删。", "Clear all learned preferences? Finals are kept."))) {
    await nt.storage.remove("memory:profile");
    await drawMemory();
  }
});


const pasteArea = app.querySelector<HTMLTextAreaElement>("#pasteFinal")!;
const pasteCount = app.querySelector("#pasteCount")!;
const drawCount = () => { pasteCount.textContent = `${pasteArea.value.length} / 5000`; };
pasteArea.addEventListener("input", drawCount);
drawCount();

const learnBtn = app.querySelector("#learnPaste")!;
learnBtn.textContent = t("学习这篇定稿", "Learn from this final");
learnBtn.addEventListener("click", async () => {
  const final = pasteArea.value.trim();
  if (!final) { await nt.ui.toast(t("先把定稿粘进来", "Paste the final first")); return; }
  if (final.length > 5000) { await nt.ui.toast(t("超过 5000 字了，删减后再粘", "Over 5000 characters")); return; }
  const k = kind, r = range(k, offset);
  const saved = (await nt.storage.get(`report:${k}:${r.start}`)) as { text?: string; draft?: string; final?: string } | undefined;
  if (saved?.final && saved.final !== final
    && !(await nt.ui.confirm(t(`「${r.label}」这一期已有定稿，覆盖它？`, `A final already exists for ${r.label}. Overwrite it?`)))) return;
  const draft = saved?.draft ?? saved?.text ?? "";
  await nt.storage.set(`report:${k}:${r.start}`, { text: draft, draft, final, at: Date.now() });
  preferDraftKey = "";
  currentText = final;
  pasteArea.value = "";
  drawCount();
  await draw();
  await nt.ui.toast(t("定稿已保存，AI 正在学习…", "Saved. Learning…"));
  try {
    const ask = draft && final !== draft
      ? "对比 AI 原稿和科长改好的定稿，提炼最多 5 条可长期复用的偏好：科长删掉/弱化了什么、强调/新增了什么、结构和措辞习惯、哪些工作重要。只写有明确证据的，不要猜。"
      : "这是一篇科长改好的工作报告定稿。提炼最多 5 条可长期复用的偏好：它重点写了什么、结构怎么安排、措辞有什么习惯、哪些工作重要。只写有明确证据的，不要猜。";
    const answer = await nt.ai.complete({
      system: "你负责从定稿中提炼长期写作偏好，只输出 JSON。",
      messages: [{ role: "user", content: ask + '输出 {"lessons":["..."]}。\n\n' + (draft ? "## AI 原稿\n" + draft.slice(0, 20000) + "\n\n## 定稿\n" : "## 定稿\n") + final }],
      json: true,
    });
    const lessons = ((answer.json as { lessons?: string[] } | undefined)?.lessons ?? []).filter((x) => typeof x === "string" && x.trim());
    if (lessons.length) {
      const merged = [...new Set([...lessons, ...(await loadMemory())])].slice(0, 40);
      await nt.storage.set("memory:profile", { lessons: merged, updated: Date.now() });
      await drawMemory();
      await nt.ui.toast(t(`学到了 ${lessons.length} 条偏好，下次生成会带上`, `Learned ${lessons.length} preferences`));
    } else {
      await nt.ui.toast(t("定稿已保存，这次没提炼出新偏好", "Saved; no new preferences found"));
    }
  } catch {
    await nt.ui.toast(t("定稿已保存，学习失败，稍后可再粘一次", "Saved, but learning failed"));
  }
});

void draw();
