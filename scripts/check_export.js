#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const manifestPath = path.join(root, "data", "conversations", "index.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

let missing = 0;
let badFlagged = 0;
let badFlaggedText = 0;
let badFlaggedRole = 0;
for (const row of manifest.conversations) {
  const filePath = path.join(root, "data", "conversations", row.file);
  if (!fs.existsSync(filePath)) {
    missing += 1;
    continue;
  }
  const conversation = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const flaggedMessages = conversation.messages.filter((message) => message.is_flagged);
  if (flaggedMessages.length !== 1) {
    badFlagged += 1;
    continue;
  }

  const flagged = flaggedMessages[0];
  const flaggedText = String(conversation.flagged_text || "").trim();
  const flaggedContent = String(flagged.content || "").trim();
  if (flaggedText !== flaggedContent && !flaggedContent.includes(flaggedText) && !flaggedText.includes(flaggedContent)) {
    badFlaggedText += 1;
  }
  if (flagged.role !== "user") badFlaggedRole += 1;
}

console.log(JSON.stringify({
  manifest_count: manifest.count,
  manifest_rows: manifest.conversations.length,
  missing_files: missing,
  conversations_without_exactly_one_flagged_message: badFlagged,
  conversations_where_flagged_text_misses_highlighted_message: badFlaggedText,
  conversations_where_highlighted_message_is_not_user: badFlaggedRole,
}, null, 2));

if (manifest.count !== 480 || manifest.conversations.length !== 480 || missing || badFlagged || badFlaggedText || badFlaggedRole) {
  process.exit(1);
}
