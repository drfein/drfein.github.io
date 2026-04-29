# Fast Publish Checklist

## Local Review

Double-click `start-local.command`, then open:

```text
http://localhost:8088
```

The app works without Supabase by saving annotations in your browser.

## GitHub Pages

1. Create an empty GitHub repo named `wilddelusion-review-site`.
2. In this directory, run:

```bash
git remote add origin git@github.com:YOUR_USERNAME/wilddelusion-review-site.git
git push -u origin main
```

3. In GitHub, open repo settings, enable Pages, and choose:

```text
Deploy from a branch -> main -> / (root)
```

## Supabase

1. Create a Supabase project.
2. Open the Supabase SQL editor.
3. Paste and run `supabase/schema.sql`.
4. Open `assets/config.js`.
5. Fill in:

```js
window.WILDDELUSION_CONFIG = {
  supabaseUrl: "https://YOUR_PROJECT.supabase.co",
  supabaseAnonKey: "YOUR_ANON_KEY",
};
```

6. Commit and push the edited config file.

The public anon key is expected in browser apps. The schema limits annotation reads/writes by the username header typed into the app. That is reviewer separation, not real login security.

If the original schema is already installed, run `supabase/global_status_patch.sql` once to add global progress and queue skipping. The patch exposes only per-conversation decision status, not reviewer notes.
