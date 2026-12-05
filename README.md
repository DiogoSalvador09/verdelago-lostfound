# 🧳 Verdelago Lost & Found

The lost & found system for Verdelago Resort in the Algarve. Housekeeping finds something in a villa, logs it from their phone in a few taps, and reception can find it the moment the guest calls.

**App (staff login): https://diogosalvador09.github.io/verdelago-lostfound/**

## How it works

1. **Housekeeping logs the item** from `hk.html`: photo, category, where it was found, and where they stored it.
2. **Every item gets a number** (the HSK tag) that goes on the bag, so the record and the bag always match.
3. **Reception searches and returns.** When a guest asks, reception finds it, marks who it went back to, and the item leaves the open list.
4. **Managers get a dashboard** (`painel.html`) with live numbers on what's stored, returned and discarded.

Unclaimed items can be marked as discarded, and staff can fix any record after the fact.

## How it's built

- Static HTML, CSS and JavaScript on **GitHub Pages**, installable as a PWA.
- **Supabase** for login, the database and photo storage.
- **Row-level security on every table.** Nothing is readable without a staff login. The key in `config.js` is Supabase's public anon key, which is safe to publish by design. Guests' items and photos are never on the public site.

## Files

| File | What it is |
|---|---|
| `index.html` + `sbapp.js` | the main staff app |
| `hk.html` | quick "log an item" entry for housekeeping |
| `painel.html` + `painel.js` | manager dashboard |
| `entrar.html` | shortcut that opens the full app |
| `sw.js`, `manifest.webmanifest` | offline cache and install |
