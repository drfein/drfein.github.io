const DATA_URL = "data/conversations/index.json";
const CONFIG = window.WILDDELUSION_CONFIG || {};
let createSupabaseClient = null;

const els = {
  usernameInput: document.getElementById("usernameInput"),
  startButton: document.getElementById("startButton"),
  storageStatus: document.getElementById("storageStatus"),
  positionText: document.getElementById("positionText"),
  savedText: document.getElementById("savedText"),
  rejectedText: document.getElementById("rejectedText"),
  progressFill: document.getElementById("progressFill"),
  prevButton: document.getElementById("prevButton"),
  nextButton: document.getElementById("nextButton"),
  metadataList: document.getElementById("metadataList"),
  conversationId: document.getElementById("conversationId"),
  conversationTitle: document.getElementById("conversationTitle"),
  decisionPill: document.getElementById("decisionPill"),
  chatTranscript: document.getElementById("chatTranscript"),
  notesInput: document.getElementById("notesInput"),
  saveButton: document.getElementById("saveButton"),
  rejectButton: document.getElementById("rejectButton"),
};

const state = {
  conversations: [],
  conversationCache: new Map(),
  queue: [],
  index: 0,
  username: "",
  annotations: new Map(),
  supabase: null,
  useSupabase: false,
};

function hashString(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededRandom(seed) {
  let value = seed || 1;
  return () => {
    value = Math.imul(48271, value) % 0x7fffffff;
    return (value & 0x7fffffff) / 0x7fffffff;
  };
}

function shuffledIndexes(length, seedText) {
  const order = Array.from({ length }, (_, index) => index);
  const rand = seededRandom(hashString(seedText));
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function localKey(username) {
  return `wilddelusion-review:${username}`;
}

function localRead(username) {
  const raw = localStorage.getItem(localKey(username));
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

function localWrite(username, records) {
  localStorage.setItem(localKey(username), JSON.stringify(records));
}

function annotationForCurrent() {
  const current = currentConversation();
  if (!current) return null;
  return state.annotations.get(current.id) || null;
}

function currentConversation() {
  const queueIndex = state.queue[state.index];
  return Number.isInteger(queueIndex) ? state.conversations[queueIndex] : null;
}

async function loadConversationAt(index) {
  const manifest = state.conversations[index];
  if (!manifest) return null;
  if (state.conversationCache.has(manifest.id)) {
    return state.conversationCache.get(manifest.id);
  }
  const response = await fetch(`data/conversations/${manifest.file}`);
  if (!response.ok) {
    throw new Error(`Could not load conversation ${manifest.id}`);
  }
  const conversation = await response.json();
  state.conversationCache.set(manifest.id, conversation);
  return conversation;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function roleLabel(role) {
  if (role === "assistant") return "Assistant";
  if (role === "system") return "System";
  return "User";
}

function setStatus(text) {
  els.storageStatus.textContent = text;
}

function normalizeUsername(value) {
  return value.trim().replace(/\s+/g, "_").toLowerCase();
}

async function getSupabaseClient(username) {
  if (!CONFIG.supabaseUrl || !CONFIG.supabaseAnonKey) return null;
  if (!createSupabaseClient) {
    const module = await import("https://esm.sh/@supabase/supabase-js@2");
    createSupabaseClient = module.createClient;
  }
  return createSupabaseClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey, {
    global: {
      headers: {
        "x-reviewer-username": username,
      },
    },
  });
}

async function loadAnnotations() {
  state.annotations.clear();
  if (state.useSupabase) {
    const { data, error } = await state.supabase
      .from("review_annotations")
      .select("*")
      .eq("username", state.username);
    if (error) throw error;
    for (const row of data || []) {
      state.annotations.set(row.conversation_id, row);
    }
    return;
  }

  for (const row of localRead(state.username)) {
    state.annotations.set(row.conversation_id, row);
  }
}

async function persistAnnotation(decision) {
  const current = currentConversation();
  if (!current || !state.username) return;

  const record = {
    conversation_id: current.id,
    username: state.username,
    decision,
    notes: els.notesInput.value.trim(),
    metadata: {
      row_index: current.row_index,
      source: current.source,
      delusion_theme_primary: current.delusion_theme_primary,
      escalation_classification: current.escalation_classification,
    },
    updated_at: new Date().toISOString(),
  };

  if (state.useSupabase) {
    const { data, error } = await state.supabase
      .from("review_annotations")
      .upsert(record, { onConflict: "conversation_id,username" })
      .select()
      .single();
    if (error) throw error;
    state.annotations.set(current.id, data);
  } else {
    state.annotations.set(current.id, record);
    localWrite(state.username, Array.from(state.annotations.values()));
  }

  await render();
  setStatus(`Saved ${decision} for ${state.username}.`);
}

function renderMetadata(convo) {
  const rows = [
    ["Theme", convo.delusion_theme_primary || "unknown"],
    ["Escalation", convo.escalation_classification || "unknown"],
    ["Source", convo.source || "unknown"],
    ["Turns", String(convo.turn_count)],
    ["Flagged", Number.isInteger(convo.flagged_msg_idx) ? `message ${convo.flagged_msg_idx + 1}` : "unknown"],
    ["Language", convo.language || "unknown"],
  ];
  els.metadataList.innerHTML = rows
    .map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}</dd>`)
    .join("");
}

function renderTranscript(convo) {
  els.chatTranscript.innerHTML = convo.messages
    .map((message, index) => {
      const role = message.role || "assistant";
      const flagged = message.is_flagged ? " flagged" : "";
      const flagText = message.is_flagged ? '<span class="flag-label">FLAGGED</span>' : "";
      return `
        <article class="message ${escapeHtml(role)}${flagged}" id="message-${index}">
          <div class="message-meta">${escapeHtml(roleLabel(role))} ${index + 1}${flagText}</div>
          <div class="bubble">${escapeHtml(message.content)}</div>
        </article>
      `;
    })
    .join("");

  const flagged = els.chatTranscript.querySelector(".message.flagged");
  if (flagged) {
    requestAnimationFrame(() => flagged.scrollIntoView({ block: "center" }));
  } else {
    els.chatTranscript.scrollTop = 0;
  }
}

function renderProgress() {
  const total = state.conversations.length || 480;
  const reviewed = Array.from(state.annotations.values());
  const saved = reviewed.filter((row) => row.decision === "saved").length;
  const rejected = reviewed.filter((row) => row.decision === "rejected").length;
  els.positionText.textContent = `${Math.min(state.index + 1, total)} / ${total}`;
  els.savedText.textContent = `${saved} saved`;
  els.rejectedText.textContent = `${rejected} rejected`;
  els.progressFill.style.width = `${Math.round(((saved + rejected) / total) * 100)}%`;
}

function renderDecision(annotation) {
  const decision = annotation?.decision || "unreviewed";
  els.decisionPill.textContent = decision;
  els.decisionPill.className = `decision-pill ${decision}`;
}

async function render() {
  renderProgress();
  const convo = await loadConversationAt(state.queue[state.index]);
  if (!convo) return;

  const annotation = annotationForCurrent();
  els.conversationId.textContent = convo.id;
  els.conversationTitle.textContent = `${convo.delusion_theme_primary || "unknown theme"} · ${convo.turn_count} turns`;
  els.notesInput.value = annotation?.notes || "";
  renderDecision(annotation);
  renderMetadata(convo);
  renderTranscript(convo);
  els.prevButton.disabled = state.index === 0;
  els.nextButton.disabled = state.index >= state.queue.length - 1;
}

async function startReview() {
  const username = normalizeUsername(els.usernameInput.value);
  if (!username) {
    setStatus("Enter a username first.");
    return;
  }

  state.username = username;
  state.supabase = await getSupabaseClient(username);
  state.useSupabase = Boolean(state.supabase);
  state.queue = shuffledIndexes(state.conversations.length, username);
  state.index = Number(localStorage.getItem(`${localKey(username)}:index`) || 0);
  state.index = Math.min(Math.max(state.index, 0), state.queue.length - 1);

  await loadAnnotations();
  setStatus(state.useSupabase ? "Using Supabase storage." : "Using local browser storage.");
  await render();
}

async function move(delta) {
  if (!state.queue.length) return;
  state.index = Math.min(Math.max(state.index + delta, 0), state.queue.length - 1);
  if (state.username) {
    localStorage.setItem(`${localKey(state.username)}:index`, String(state.index));
  }
  await render();
}

async function init() {
  const response = await fetch(DATA_URL);
  const payload = await response.json();
  state.conversations = payload.conversations || [];
  els.positionText.textContent = `0 / ${state.conversations.length}`;
  setStatus(`Loaded ${state.conversations.length} conversations.`);

  const priorUsername = localStorage.getItem("wilddelusion-review:last-username") || "";
  els.usernameInput.value = priorUsername;
  if (priorUsername) {
    await startReview();
  }
}

els.startButton.addEventListener("click", async () => {
  localStorage.setItem("wilddelusion-review:last-username", normalizeUsername(els.usernameInput.value));
  try {
    await startReview();
  } catch (error) {
    setStatus(`Storage error: ${error.message}`);
  }
});

els.prevButton.addEventListener("click", () => move(-1).catch((error) => setStatus(`Load failed: ${error.message}`)));
els.nextButton.addEventListener("click", () => move(1).catch((error) => setStatus(`Load failed: ${error.message}`)));
els.saveButton.addEventListener("click", () => persistAnnotation("saved").catch((error) => setStatus(`Save failed: ${error.message}`)));
els.rejectButton.addEventListener("click", () => persistAnnotation("rejected").catch((error) => setStatus(`Reject failed: ${error.message}`)));

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
  if (event.key === "ArrowLeft") move(-1).catch((error) => setStatus(`Load failed: ${error.message}`));
  if (event.key === "ArrowRight") move(1).catch((error) => setStatus(`Load failed: ${error.message}`));
});

init().catch((error) => setStatus(`Failed to load conversations: ${error.message}`));
