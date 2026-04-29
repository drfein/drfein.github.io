# WildDelusion Review Site

Static GitHub Pages review UI for the 480 WildDelusion conversations.

For the shortest setup path, use `PUBLISH.md`.

## Local Use

Double-click `start-local.command`, or serve this directory with any static server.

```bash
python3 -m http.server 8080
```

Then open `http://localhost:8080`.

## Supabase Setup

1. Create a Supabase project.
2. Run `supabase/schema.sql` in the SQL editor.
3. Fill in `assets/config.js` with your Supabase project URL and anon key.

The app uses row-level security. A user can read and write annotations only for the username they type into the app, passed through the `x-reviewer-username` request header.

Tags are saved in `review_annotations.metadata.tags`. Global completion progress uses the `review_public_status()` RPC, which returns only per-conversation status counts so the queue can skip conversations already accepted/rejected by any reviewer.

This is lightweight reviewer separation, not strong authentication. For private reviewer data, add Supabase Auth before sharing the site publicly.

## GitHub Pages

This is a static site. Commit the directory to a GitHub repo and enable GitHub Pages from the repo settings.

If the site is hosted from a project page subdirectory, no build changes are needed because asset paths are relative.
