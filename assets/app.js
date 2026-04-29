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
  tagList: document.getElementById("tagList"),
  tagInput: document.getElementById("tagInput"),
  addTagButton: document.getElementById("addTagButton"),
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
  globalDecisions: new Map(),
  draftTags: new Map(),
  supabase: null,
  useSupabase: false,
  globalStatusSource: "local",
  completedAll: false,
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

function tagsFromAnnotation(annotation) {
  const rawTags = annotation?.metadata?.tags;
  if (!Array.isArray(rawTags)) return [];
  return rawTags
    .map((tag) => normalizeTag(tag))
    .filter(Boolean)
    .filter((tag, index, tags) => tags.indexOf(tag) === index);
}

function tagsForCurrent() {
  const current = currentConversation();
  if (!current) return [];
  if (state.draftTags.has(current.id)) return state.draftTags.get(current.id);
  const tags = tagsFromAnnotation(annotationForCurrent());
  state.draftTags.set(current.id, tags);
  return tags;
}

function normalizeTag(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    .slice(0, 48);
}

async function setCurrentTags(tags) {
  const current = currentConversation();
  if (!current) return;
  const uniqueTags = tags
    .map((tag) => normalizeTag(tag))
    .filter(Boolean)
    .filter((tag, index, allTags) => allTags.indexOf(tag) === index);
  state.draftTags.set(current.id, uniqueTags);
  renderTags();

  const annotation = annotationForCurrent();
  if (annotation?.decision) {
    await persistAnnotation(annotation.decision, { keepCurrent: true, quiet: true });
  }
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
  state.draftTags.clear();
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

function loadGlobalStatusFromAnnotations(source) {
  state.globalDecisions.clear();
  for (const row of state.annotations.values()) {
    if (row.decision === "saved" || row.decision === "rejected") {
      state.globalDecisions.set(row.conversation_id, row.decision);
    }
  }
  state.globalStatusSource = source;
}

async function loadGlobalStatus() {
  if (!state.useSupabase) {
    loadGlobalStatusFromAnnotations("local");
    return null;
  }

  const { data, error } = await state.supabase.rpc("review_public_status");
  if (error) {
    loadGlobalStatusFromAnnotations("own annotations only");
    return error;
  }

  state.globalDecisions.clear();
  for (const row of data || []) {
    if (row.decision === "saved" || row.decision === "rejected") {
      state.globalDecisions.set(row.conversation_id, row.decision);
    }
  }
  state.globalStatusSource = "global";
  return null;
}

function buildQueue(username) {
  const allIndexes = shuffledIndexes(state.conversations.length, username);
  state.completedAll = allIndexes.length > 0 && allIndexes.every((index) => isGloballyTagged(index));
  return allIndexes;
}

function isGloballyTagged(queueIndex) {
  return state.globalDecisions.has(state.conversations[queueIndex]?.id);
}

function findNextUntaggedIndex(startIndex) {
  if (!state.queue.length) return -1;
  for (let offset = 1; offset <= state.queue.length; offset += 1) {
    const candidate = (startIndex + offset) % state.queue.length;
    if (!isGloballyTagged(state.queue[candidate])) return candidate;
  }
  return -1;
}

function findUntaggedIndexAtOrAfter(startIndex) {
  if (!state.queue.length) return -1;
  for (let offset = 0; offset < state.queue.length; offset += 1) {
    const candidate = (startIndex + offset) % state.queue.length;
    if (!isGloballyTagged(state.queue[candidate])) return candidate;
  }
  return -1;
}

async function persistAnnotation(decision, options = {}) {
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
      tags: tagsForCurrent(),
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

  state.globalDecisions.set(current.id, decision);
  state.completedAll = state.queue.length > 0 && state.queue.every((index) => isGloballyTagged(index));
  if (options.keepCurrent) {
    // Tag edits on an already-reviewed item should not advance the reviewer.
  } else {
    const nextUntaggedIndex = findNextUntaggedIndex(state.index);
    if (nextUntaggedIndex >= 0) {
      state.index = nextUntaggedIndex;
    }
  }

  if (state.username) {
    localStorage.setItem(`${localKey(state.username)}:index`, String(state.index));
  }

  await render();
  if (!options.quiet) {
    setStatus(`Saved ${decision} for ${state.username}.`);
  }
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
  const decisions = Array.from(state.globalDecisions.values());
  const saved = decisions.filter((decision) => decision === "saved").length;
  const rejected = decisions.filter((decision) => decision === "rejected").length;
  const completed = Math.min(saved + rejected, total);
  els.positionText.textContent = `${completed} / ${total} tagged`;
  els.savedText.textContent = `${saved} accepted`;
  els.rejectedText.textContent = `${rejected} rejected`;
  els.progressFill.style.width = `${Math.round((completed / total) * 100)}%`;
}

function renderDecision(annotation) {
  const current = currentConversation();
  const globalDecision = current ? state.globalDecisions.get(current.id) : null;
  const decision = annotation?.decision || globalDecision || "unreviewed";
  els.decisionPill.textContent = annotation?.decision ? decision : globalDecision ? `global ${decision}` : decision;
  els.decisionPill.className = `decision-pill ${decision}`;
}

function renderTags() {
  const tags = tagsForCurrent();
  if (!tags.length) {
    els.tagList.innerHTML = '<span class="tag-empty">No tags yet.</span>';
    return;
  }
  els.tagList.innerHTML = tags
    .map(
      (tag) => `
        <span class="tag-chip">
          ${escapeHtml(tag)}
          <button class="tag-remove" type="button" data-tag="${escapeHtml(tag)}" aria-label="Remove ${escapeHtml(tag)}">x</button>
        </span>
      `,
    )
    .join("");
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
  renderTags();
  renderMetadata(convo);
  renderTranscript(convo);
  els.prevButton.disabled = state.index === 0;
  els.nextButton.disabled = state.completedAll ? state.index >= state.queue.length - 1 : findNextUntaggedIndex(state.index) < 0;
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

  await loadAnnotations();
  const globalStatusError = await loadGlobalStatus();
  state.queue = buildQueue(username);
  state.index = Number(localStorage.getItem(`${localKey(username)}:index`) || 0);
  state.index = Math.min(Math.max(state.index, 0), Math.max(state.queue.length - 1, 0));
  if (!state.completedAll) {
    const startIndex = findUntaggedIndexAtOrAfter(state.index);
    state.index = startIndex >= 0 ? startIndex : state.index;
  }

  if (globalStatusError) {
    setStatus(`Using Supabase, but global progress RPC is missing: ${globalStatusError.message}`);
  } else if (state.completedAll) {
    setStatus("All conversations already have a saved/rejected decision; showing the full set.");
  } else {
    setStatus(state.useSupabase ? "Using Supabase storage with global queue progress." : "Using local browser storage.");
  }
  await render();
}

async function move(delta) {
  if (!state.queue.length) return;
  if (delta < 0 || state.completedAll) {
    state.index = Math.min(Math.max(state.index + delta, 0), state.queue.length - 1);
  } else {
    const nextUntaggedIndex = findNextUntaggedIndex(state.index);
    if (nextUntaggedIndex >= 0) {
      state.index = nextUntaggedIndex;
    }
  }
  if (state.username) {
    localStorage.setItem(`${localKey(state.username)}:index`, String(state.index));
  }
  await render();
}

async function addTagFromInput() {
  const tag = normalizeTag(els.tagInput.value);
  if (!tag) return;
  const tags = tagsForCurrent();
  if (!tags.includes(tag)) {
    await setCurrentTags([...tags, tag]);
  }
  els.tagInput.value = "";
  els.tagInput.focus();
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
els.addTagButton.addEventListener("click", () => addTagFromInput().catch((error) => setStatus(`Tag failed: ${error.message}`)));
els.tagInput.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  addTagFromInput().catch((error) => setStatus(`Tag failed: ${error.message}`));
});
els.tagList.addEventListener("click", (event) => {
  const button = event.target.closest?.(".tag-remove");
  if (!button) return;
  const tags = tagsForCurrent().filter((tag) => tag !== button.dataset.tag);
  setCurrentTags(tags).catch((error) => setStatus(`Tag failed: ${error.message}`));
});
els.saveButton.addEventListener("click", () => persistAnnotation("saved").catch((error) => setStatus(`Save failed: ${error.message}`)));
els.rejectButton.addEventListener("click", () => persistAnnotation("rejected").catch((error) => setStatus(`Reject failed: ${error.message}`)));

document.addEventListener("keydown", (event) => {
  if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return;
  if (event.key === "ArrowLeft") move(-1).catch((error) => setStatus(`Load failed: ${error.message}`));
  if (event.key === "ArrowRight") move(1).catch((error) => setStatus(`Load failed: ${error.message}`));
});

init().catch((error) => setStatus(`Failed to load conversations: ${error.message}`));
