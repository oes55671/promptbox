const STORAGE_KEY = "promptbox_v1_items";
const THEME_KEY = "promptbox_v1_theme";
const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_PROMPTS = 500;
const MAX_TITLE_LEN = 120;
const MAX_TAG_LEN = 32;
const MAX_BODY_LEN = 10000;

const STARTER_PROMPTS = [
  {
    id: "starter-1",
    title: "Blender Python 3D Scene Builder",
    tool: "Antigravity",
    pinned: true,
    copies: 3,
    body: "Write a clean Blender 5.3 Python script that builds a minimalist floating desk with warm key light and cool rim light, saves the .blend file, and renders a 1280x720 Cycles PNG."
  },
  {
    id: "starter-2",
    title: "Natural X Post (No AI Tone)",
    tool: "Antigravity",
    pinned: false,
    copies: 5,
    body: "Rewrite this update as a short, casual X post under 280 characters. No em-dashes, no hype, no corporate buzzwords. Sound like a real beginner sharing progress."
  },
  {
    id: "starter-3",
    title: "Quick Feature Explainer",
    tool: "Grok",
    pinned: false,
    copies: 1,
    body: "Explain {{feature}} for a {{audience}} in 3 short, plain-English sentences. Avoid jargon and include one concrete example."
  }
];

function sanitizeTag(raw) {
  if (typeof raw !== "string") return "General";
  const cleaned = raw.trim().replace(/\s+/g, " ").slice(0, MAX_TAG_LEN);
  return cleaned || "General";
}

function sanitizePrompt(raw, fallbackId) {
  if (!raw || typeof raw !== "object") return null;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, MAX_TITLE_LEN) : "";
  const body = typeof raw.body === "string" ? raw.body.trim().slice(0, MAX_BODY_LEN) : "";
  if (!title || !body) return null;
  const tool = sanitizeTag(raw.tool);
  const id = typeof raw.id === "string" && raw.id.length <= 64 ? raw.id : fallbackId;
  const copies = Number.isFinite(Number(raw.copies)) && Number(raw.copies) >= 0 ? Math.floor(Number(raw.copies)) : 0;
  return { id, title, tool, pinned: Boolean(raw.pinned), copies, body };
}

function loadPrompts() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [...STARTER_PROMPTS];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [...STARTER_PROMPTS];
    return parsed
      .slice(0, MAX_PROMPTS)
      .map((p, idx) => sanitizePrompt(p, `stored-${idx}`))
      .filter(Boolean);
  } catch {
    return [...STARTER_PROMPTS];
  }
}

function savePrompts(items) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
}

let prompts = loadPrompts();
let activeFilter = "All";
let searchQuery = "";
let editingId = null;
let lastDeleted = null;
let activeModalItem = null;
let draggedId = null;
let toastTimer = null;

// Elements
const darkThemeBtn = document.getElementById("darkThemeBtn");
const lightThemeBtn = document.getElementById("lightThemeBtn");
const xmasThemeBtn = document.getElementById("xmasThemeBtn");
const snowCanvas = document.getElementById("snowCanvas");
const exportBtn = document.getElementById("exportBtn");
const importBtn = document.getElementById("importBtn");
const importFile = document.getElementById("importFile");
const newPromptBtn = document.getElementById("newPromptBtn");
const searchInput = document.getElementById("searchInput");
const filterPills = document.getElementById("filterPills");
const promptCount = document.getElementById("promptCount");
const promptList = document.getElementById("promptList");

// Editor Modal
const editorModal = document.getElementById("editorModal");
const editorTitle = document.getElementById("editorTitle");
const editorCloseBtn = document.getElementById("editorCloseBtn");
const editorCancelBtn = document.getElementById("editorCancelBtn");
const savePromptBtn = document.getElementById("savePromptBtn");
const titleInput = document.getElementById("titleInput");
const tagInput = document.getElementById("tagInput");
const presetTags = document.getElementById("presetTags");
const insertVarBtn = document.getElementById("insertVarBtn");
const bodyInput = document.getElementById("bodyInput");
const detectedVars = document.getElementById("detectedVars");

// Variable Modal
const varModal = document.getElementById("varModal");
const varModalTitle = document.getElementById("varModalTitle");
const varModalClose = document.getElementById("varModalClose");
const varCancelBtn = document.getElementById("varCancelBtn");
const varFields = document.getElementById("varFields");
const varPreview = document.getElementById("varPreview");
const varCopyBtn = document.getElementById("varCopyBtn");

// Toast
const toast = document.getElementById("toast");
const toastText = document.getElementById("toastText");
const toastUndo = document.getElementById("toastUndo");

function showToast(msg, { allowUndo = false } = {}) {
  toastText.textContent = msg;
  toastUndo.classList.toggle("hidden", !allowUndo);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
    if (allowUndo) lastDeleted = null;
  }, allowUndo ? 4200 : 1800);
}

toastUndo.addEventListener("click", () => {
  if (!lastDeleted) return;
  prompts.splice(lastDeleted.index, 0, lastDeleted.item);
  lastDeleted = null;
  savePrompts(prompts);
  render();
  showToast("Prompt restored");
});

function extractVariables(text) {
  const matches = [...text.matchAll(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g)];
  return [...new Set(matches.map((m) => m[1]))];
}

// Pure DOM rendering (zero innerHTML / XSS-safe)
function renderBodyNodes(container, text) {
  container.textContent = "";
  const regex = /\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g;
  let lastIndex = 0;
  let match;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      container.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const chip = document.createElement("span");
    chip.className = "var-chip";
    chip.textContent = `{{${match[1]}}}`;
    container.appendChild(chip);
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    container.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
      showToast(successMsg);
    } catch {
      showToast("Copy failed");
    } finally {
      area.remove();
    }
  }
}

// Editor Modal logic
function updateDetectedVarsHint() {
  const vars = extractVariables(bodyInput.value);
  if (vars.length > 0) {
    detectedVars.textContent = `Variables detected: ${vars.map((v) => `{{${v}}}`).join(", ")}`;
  } else {
    detectedVars.textContent = "Tip: wrap words in {{brackets}} to make fill-in blanks";
  }
}

function openEditor(item = null) {
  if (item) {
    editingId = item.id;
    editorTitle.textContent = "Edit Prompt";
    savePromptBtn.textContent = "Update Prompt";
    titleInput.value = item.title;
    tagInput.value = item.tool;
    bodyInput.value = item.body;
  } else {
    editingId = null;
    editorTitle.textContent = "New Prompt";
    savePromptBtn.textContent = "Save Prompt";
    titleInput.value = "";
    tagInput.value = activeFilter !== "All" && activeFilter !== "Pinned" ? activeFilter : "Antigravity";
    bodyInput.value = "";
  }
  updateDetectedVarsHint();
  editorModal.classList.remove("hidden");
  titleInput.focus();
}

function closeEditor() {
  editorModal.classList.add("hidden");
  editingId = null;
}

function saveFromEditor() {
  const title = titleInput.value.trim().slice(0, MAX_TITLE_LEN);
  const body = bodyInput.value.trim().slice(0, MAX_BODY_LEN);
  const tool = sanitizeTag(tagInput.value);

  if (!title || !body) {
    showToast("Add both a title and prompt text");
    return;
  }

  if (editingId) {
    const target = prompts.find((p) => p.id === editingId);
    if (target) {
      target.title = title;
      target.tool = tool;
      target.body = body;
      savePrompts(prompts);
      closeEditor();
      render();
      showToast("Prompt updated!");
      return;
    }
  }

  if (prompts.length >= MAX_PROMPTS) {
    showToast(`Limit reached (${MAX_PROMPTS} prompts max)`);
    return;
  }

  prompts.unshift({
    id: `p-${Date.now()}`,
    title,
    tool,
    pinned: false,
    copies: 0,
    body
  });
  savePrompts(prompts);
  closeEditor();
  render();
  showToast("Prompt saved!");
}

newPromptBtn.addEventListener("click", () => openEditor(null));
editorCloseBtn.addEventListener("click", closeEditor);
editorCancelBtn.addEventListener("click", closeEditor);
savePromptBtn.addEventListener("click", saveFromEditor);
editorModal.addEventListener("click", (e) => {
  if (e.target === editorModal) closeEditor();
});

presetTags.addEventListener("click", (e) => {
  const btn = e.target.closest(".preset-chip");
  if (!btn) return;
  tagInput.value = btn.dataset.tag;
});

insertVarBtn.addEventListener("click", () => {
  const start = bodyInput.selectionStart ?? bodyInput.value.length;
  const end = bodyInput.selectionEnd ?? bodyInput.value.length;
  const selected = bodyInput.value.slice(start, end).trim() || "topic";
  const token = `{{${selected.replace(/[^a-zA-Z0-9_-]/g, "_")}}}`;
  bodyInput.setRangeText(token, start, end, "select");
  bodyInput.focus();
  updateDetectedVarsHint();
});

bodyInput.addEventListener("input", updateDetectedVarsHint);
bodyInput.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    saveFromEditor();
  }
});

// Variable Fill Modal
function openVarModal(item, vars) {
  activeModalItem = item;
  varModalTitle.textContent = item.title;
  varFields.textContent = "";

  vars.forEach((name) => {
    const wrap = document.createElement("div");
    wrap.className = "modal-field";
    const label = document.createElement("label");
    label.textContent = `{{${name}}}`;
    const input = document.createElement("input");
    input.type = "text";
    input.dataset.varName = name;
    input.placeholder = `Enter ${name}...`;
    input.addEventListener("input", updateVarPreview);
    wrap.append(label, input);
    varFields.append(wrap);
  });

  updateVarPreview();
  varModal.classList.remove("hidden");
  const firstInput = varFields.querySelector("input");
  if (firstInput) firstInput.focus();
}

function getFilledText() {
  if (!activeModalItem) return "";
  let text = activeModalItem.body;
  varFields.querySelectorAll("input").forEach((input) => {
    const val = input.value.trim();
    const name = input.dataset.varName;
    if (val) {
      text = text.replace(new RegExp(`\\{\\{\\s*${name}\\s*\\}\\}`, "g"), val);
    }
  });
  return text;
}

function updateVarPreview() {
  varPreview.textContent = getFilledText();
}

function closeVarModal() {
  varModal.classList.add("hidden");
  activeModalItem = null;
}

varModalClose.addEventListener("click", closeVarModal);
varCancelBtn.addEventListener("click", closeVarModal);
varModal.addEventListener("click", (e) => {
  if (e.target === varModal) closeVarModal();
});
varCopyBtn.addEventListener("click", async () => {
  if (activeModalItem) {
    activeModalItem.copies = (activeModalItem.copies || 0) + 1;
    savePrompts(prompts);
    render();
  }
  await copyText(getFilledText(), "Filled prompt copied!");
  closeVarModal();
});

// Dynamic filter pills
function renderFilterPills() {
  const uniqueTools = [...new Set(prompts.map((p) => p.tool))];
  const filters = ["All"];
  if (prompts.some((p) => p.pinned)) filters.push("Pinned");
  filters.push(...uniqueTools);

  if (!filters.includes(activeFilter)) activeFilter = "All";

  filterPills.textContent = "";
  filters.forEach((f) => {
    const btn = document.createElement("button");
    btn.className = f === activeFilter ? "pill active" : "pill";
    btn.dataset.filter = f;
    btn.textContent = f;
    btn.addEventListener("click", () => {
      activeFilter = f;
      render();
    });
    filterPills.appendChild(btn);
  });
}

function render() {
  renderFilterPills();

  const q = searchQuery.trim().toLowerCase();
  const filtered = prompts
    .filter((item) => {
      const matchesFilter =
        activeFilter === "All" ||
        (activeFilter === "Pinned" && item.pinned) ||
        item.tool === activeFilter;
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.tool.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q);
      return matchesFilter && matchesQuery;
    })
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

  promptCount.textContent = `${filtered.length} of ${prompts.length} prompt${prompts.length === 1 ? "" : "s"}`;
  promptList.textContent = "";

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = prompts.length === 0
      ? 'No prompts yet. Click "+ New Prompt" or press N to add your first one.'
      : "No matching prompts found. Try clearing your search or filter.";
    promptList.appendChild(empty);
    return;
  }

  filtered.forEach((item) => {
    const card = document.createElement("article");
    card.className = item.pinned ? "card pinned" : "card";
    card.draggable = true;
    card.dataset.id = item.id;

    card.addEventListener("dragstart", (e) => {
      draggedId = item.id;
      card.classList.add("dragging");
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", item.id);
      }
    });
    card.addEventListener("dragend", () => {
      draggedId = null;
      card.classList.remove("dragging");
      promptList.querySelectorAll(".drag-over").forEach((el) => el.classList.remove("drag-over"));
    });
    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (draggedId && draggedId !== item.id) {
        card.classList.add("drag-over");
      }
    });
    card.addEventListener("dragleave", () => {
      card.classList.remove("drag-over");
    });
    card.addEventListener("drop", (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");
      if (!draggedId || draggedId === item.id) return;
      const fromIdx = prompts.findIndex((p) => p.id === draggedId);
      const toIdx = prompts.findIndex((p) => p.id === item.id);
      if (fromIdx === -1 || toIdx === -1) return;
      const [moved] = prompts.splice(fromIdx, 1);
      prompts.splice(toIdx, 0, moved);
      savePrompts(prompts);
      render();
      showToast("Reordered");
    });

    const top = document.createElement("div");
    top.className = "card-top";

    const titleWrap = document.createElement("div");
    titleWrap.className = "card-title-wrap";

    const handle = document.createElement("span");
    handle.className = "drag-handle";
    handle.title = "Drag to reorder";
    handle.textContent = "⋮⋮";

    const title = document.createElement("div");
    title.className = "card-title";
    title.textContent = item.title;

    titleWrap.append(handle, title);

    const tag = document.createElement("span");
    tag.className = "tag";
    tag.dataset.tool = item.tool;
    tag.textContent = item.tool;

    top.append(titleWrap, tag);

    const body = document.createElement("div");
    body.className = "card-body";
    renderBodyNodes(body, item.body);

    const actions = document.createElement("div");
    actions.className = "card-actions";

    const vars = extractVariables(item.body);
    const copyBtn = document.createElement("button");
    copyBtn.className = "btn-copy";
    copyBtn.textContent = vars.length > 0 ? "Fill & Copy" : "Copy";
    copyBtn.addEventListener("click", () => {
      if (vars.length > 0) {
        openVarModal(item, vars);
        return;
      }
      item.copies = (item.copies || 0) + 1;
      savePrompts(prompts);
      render();
      copyText(item.body, "Copied to clipboard!");
    });

    const leftActions = document.createElement("div");
    leftActions.className = "card-actions-left";
    leftActions.append(copyBtn);

    if (item.copies > 0) {
      const countEl = document.createElement("span");
      countEl.className = "copy-count";
      countEl.textContent = `${item.copies}x`;
      leftActions.append(countEl);
    }

    const rightActions = document.createElement("div");
    rightActions.className = "card-actions-right";

    const pinBtn = document.createElement("button");
    pinBtn.className = item.pinned ? "btn-icon active" : "btn-icon";
    pinBtn.textContent = item.pinned ? "Pinned" : "Pin";
    pinBtn.addEventListener("click", () => {
      item.pinned = !item.pinned;
      savePrompts(prompts);
      render();
      showToast(item.pinned ? "Pinned to top" : "Unpinned");
    });

    const dupBtn = document.createElement("button");
    dupBtn.className = "btn-icon";
    dupBtn.textContent = "Duplicate";
    dupBtn.addEventListener("click", () => {
      if (prompts.length >= MAX_PROMPTS) {
        showToast(`Limit reached (${MAX_PROMPTS} prompts max)`);
        return;
      }
      const copy = {
        ...item,
        id: `p-${Date.now()}`,
        title: `${item.title} (Copy)`.slice(0, MAX_TITLE_LEN),
        pinned: false
      };
      prompts.unshift(copy);
      savePrompts(prompts);
      render();
      showToast("Prompt duplicated");
    });

    const editBtn = document.createElement("button");
    editBtn.className = "btn-icon";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => openEditor(item));

    const delBtn = document.createElement("button");
    delBtn.className = "btn-delete";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => {
      const idx = prompts.findIndex((p) => p.id === item.id);
      if (idx === -1) return;
      lastDeleted = { item, index: idx };
      prompts.splice(idx, 1);
      savePrompts(prompts);
      render();
      showToast("Prompt deleted", { allowUndo: true });
    });

    rightActions.append(pinBtn, dupBtn, editBtn, delBtn);
    actions.append(leftActions, rightActions);
    card.append(top, body, actions);
    promptList.append(card);
  });
}

searchInput.addEventListener("input", (e) => {
  searchQuery = e.target.value;
  render();
});

exportBtn.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(prompts, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "promptbox-backup.json";
  a.click();
  URL.revokeObjectURL(url);
  showToast("Exported promptbox-backup.json");
});

importBtn.addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) {
    showToast("File too large (max 2MB)");
    importFile.value = "";
    return;
  }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("Invalid format");
    const valid = parsed
      .slice(0, MAX_PROMPTS)
      .map((p, idx) => sanitizePrompt(p, `imp-${Date.now()}-${idx}`))
      .filter(Boolean);
    if (valid.length === 0) throw new Error("No valid prompts");
    prompts = valid;
    savePrompts(prompts);
    render();
    showToast(`Imported ${prompts.length} prompts!`);
  } catch {
    showToast("Invalid JSON file");
  } finally {
    importFile.value = "";
  }
});

// Lightweight Snowfall Animation (Christmas Theme)
let snowRaf = null;
let flakes = [];

function stopSnow() {
  if (snowRaf) {
    cancelAnimationFrame(snowRaf);
    snowRaf = null;
  }
  snowCanvas.classList.add("hidden");
}

function startSnow() {
  snowCanvas.classList.remove("hidden");
  const ctx = snowCanvas.getContext("2d");
  if (!ctx) return;

  function resize() {
    snowCanvas.width = window.innerWidth;
    snowCanvas.height = window.innerHeight;
  }
  resize();

  if (flakes.length === 0) {
    flakes = Array.from({ length: 55 }, () => ({
      x: Math.random() * snowCanvas.width,
      y: Math.random() * snowCanvas.height,
      r: Math.random() * 2.2 + 0.9,
      speed: Math.random() * 0.8 + 0.35,
      drift: Math.random() * 0.5 - 0.25,
      alpha: Math.random() * 0.5 + 0.25
    }));
  }

  function tick() {
    ctx.clearRect(0, 0, snowCanvas.width, snowCanvas.height);
    for (const f of flakes) {
      f.y += f.speed;
      f.x += f.drift;
      if (f.y > snowCanvas.height + 5) {
        f.y = -5;
        f.x = Math.random() * snowCanvas.width;
      }
      if (f.x > snowCanvas.width + 5) f.x = -5;
      if (f.x < -5) f.x = snowCanvas.width + 5;

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 255, 255, ${f.alpha})`;
      ctx.fill();
    }
    snowRaf = requestAnimationFrame(tick);
  }
  if (!snowRaf) tick();
}

window.addEventListener("resize", () => {
  if (!snowCanvas.classList.contains("hidden")) {
    snowCanvas.width = window.innerWidth;
    snowCanvas.height = window.innerHeight;
  }
});

// Theme Switch
function applyTheme(mode) {
  const safeMode = mode === "light" || mode === "xmas" ? mode : "dark";
  document.body.classList.toggle("light", safeMode === "light");
  document.body.classList.toggle("xmas", safeMode === "xmas");
  darkThemeBtn.classList.toggle("active", safeMode === "dark");
  lightThemeBtn.classList.toggle("active", safeMode === "light");
  xmasThemeBtn.classList.toggle("active", safeMode === "xmas");
  localStorage.setItem(THEME_KEY, safeMode);

  if (safeMode === "xmas") {
    startSnow();
  } else {
    stopSnow();
  }
}

darkThemeBtn.addEventListener("click", () => applyTheme("dark"));
lightThemeBtn.addEventListener("click", () => applyTheme("light"));
xmasThemeBtn.addEventListener("click", () => applyTheme("xmas"));

// Global Keyboard Shortcuts
document.addEventListener("keydown", (e) => {
  const tag = document.activeElement?.tagName;
  const inInput = tag === "INPUT" || tag === "TEXTAREA";

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
  } else if (e.key === "Escape") {
    if (!varModal.classList.contains("hidden")) {
      closeVarModal();
    } else if (!editorModal.classList.contains("hidden")) {
      closeEditor();
    } else if (document.activeElement === searchInput) {
      searchInput.blur();
    }
  } else if (!inInput && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key.toLowerCase() === "n" && editorModal.classList.contains("hidden") && varModal.classList.contains("hidden")) {
      e.preventDefault();
      openEditor(null);
    } else if (e.key === "/") {
      e.preventDefault();
      searchInput.focus();
    }
  }
});

applyTheme(localStorage.getItem(THEME_KEY) || "dark");
render();
