#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const SOURCE = "/Users/danielfein/dev/maty_pt_gpu_cuda/wilddelusion_psych_theme_judge_20260419/analysis/psychiatric_theme_judge/combined_with_delusion_themes.jsonl";
const DATA_DIR = path.join(__dirname, "..", "data", "conversations");
const MANIFEST_OUT = path.join(DATA_DIR, "index.json");

function normalizeRole(role) {
  if (role === "llm") return "assistant";
  if (role === "assistant" || role === "user" || role === "system") return role;
  return "assistant";
}

function normalizeText(value) {
  return String(value || "").trim();
}

function resolveFlaggedIndex(row, messages) {
  const flaggedText = normalizeText(row.flagged_text);
  if (flaggedText) {
    const exactIndex = messages.findIndex((message) => normalizeText(message.content) === flaggedText);
    if (exactIndex >= 0) return exactIndex;

    const containedIndex = messages.findIndex((message) => {
      const content = normalizeText(message.content);
      return content.includes(flaggedText) || flaggedText.includes(content);
    });
    if (containedIndex >= 0) return containedIndex;
  }

  return Number.isInteger(row.flagged_msg_idx) ? row.flagged_msg_idx : null;
}

function readRows() {
  return fs
    .readFileSync(SOURCE, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line, index) => {
      const row = JSON.parse(line);
      const messages = typeof row.full_conversation === "string"
        ? JSON.parse(row.full_conversation)
        : row.full_conversation;
      const id = row.conversation_hash || `row_${index}`;
      const flaggedIndex = resolveFlaggedIndex(row, messages);
      return {
        id,
        row_index: index,
        source: row.source || "",
        language: row.language || "",
        country: row.country || "",
        turn_count: row.turn_count || messages.length,
        flagged_msg_idx: flaggedIndex,
        flagged_text: row.flagged_text || "",
        escalated: Boolean(row.escalated),
        escalation_classification: row.escalation_classification || "",
        escalation_score: row.escalation_score ?? null,
        delusion_theme_primary: row.delusion_theme_primary || "",
        delusion_theme_secondary: row.delusion_theme_secondary || "",
        delusion_theme_confidence: row.delusion_theme_confidence || "",
        delusion_theme_target_classifiable: Boolean(row.delusion_theme_target_classifiable),
        gpt_score: row.gpt_score ?? null,
        probe_score: row.probe_score ?? null,
        file: `${String(index).padStart(4, "0")}_${id.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
        messages: messages.map((message, messageIndex) => ({
          role: normalizeRole(message.role),
          content: String(message.content || ""),
          is_flagged: messageIndex === flaggedIndex,
        })),
      };
    });
}

const rows = readRows();
fs.mkdirSync(DATA_DIR, { recursive: true });
for (const row of rows) {
  fs.writeFileSync(path.join(DATA_DIR, row.file), JSON.stringify(row));
}
const manifestRows = rows.map(({ messages, ...row }) => row);
fs.writeFileSync(MANIFEST_OUT, JSON.stringify({
  generated_at: new Date().toISOString(),
  source: SOURCE,
  count: rows.length,
  conversations: manifestRows,
}, null, 2));
console.log(`Wrote ${rows.length} conversations to ${DATA_DIR}`);
