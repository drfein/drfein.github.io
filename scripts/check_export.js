#!/usr/bin/env node
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const manifestPath = path.join(root, "data", "conversations", "index.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

let missing = 0;
let badFlagged = 0;
for (const row of manifest.conversations) {
  const filePath = path.join(root, "data", "conversations", row.file);
  if (!fs.existsSync(filePath)) {
    missing += 1;
    continue;
  }
  const conversation = JSON.parse(fs.readFileSync(filePath, "utf8"));
  const flagged = conversation.messages.filter((message) => message.is_flagged).length;
  if (flagged !== 1) badFlagged += 1;
}

console.log(JSON.stringify({
  manifest_count: manifest.count,
  manifest_rows: manifest.conversations.length,
  missing_files: missing,
  conversations_without_exactly_one_flagged_message: badFlagged,
}, null, 2));

if (manifest.count !== 480 || manifest.conversations.length !== 480 || missing || badFlagged) {
  process.exit(1);
}

