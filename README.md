# 🧳 Verdelago Lost & Found

The lost & found app for Verdelago Resort in the Algarve.

**App (staff login): https://diogosalvador09.github.io/verdelago-lostfound/**

## The problem

Guests leave things behind all the time: sunglasses, chargers, a kid's toy, sometimes a passport. Housekeeping finds them while cleaning the villas. Before this app, the item went into a bag, maybe got written in a notebook, and when the guest called a week later, reception had to go and dig through shelves hoping to find it.

Now every item has a photo, a number and a place, and anyone at reception can find it in a few seconds.

## How it works, step by step

**1. Housekeeping finds something.**
They open the app on their phone (there's a QR code poster in the housekeeping room that opens it straight away). The first time, they pick their name from a list, and the phone remembers it. After that it's just:
take a photo, write what it is ("black Ray-Ban sunglasses"), where they found it ("villa 12, bedroom") and where they're putting it away. Then send.

**2. The app gives the item a number.**
Something like `HSK-014`. They write that number on the bag. This is the most important part: months later, a bag on a shelf can always be matched back to its record, and the record always tells you which bag to look for.

**3. The app sorts it out by itself.**
It guesses the category from the description ("óculos" goes to Jewelry & Watches, "carregador" to Electronics, and so on), shrinks the photos so they upload fast on bad Wi-Fi, and marks the item as *stored* as soon as it has a storage place. Nobody has to remember to tick extra boxes.

**4. A guest calls.**
Reception searches by what the guest describes ("sunglasses"), by villa, by who found it, or by the bag number. Typing `HSK-014`, `hsk 14` or just `14` all land on the same item. They see the photo, so they can check with the guest that it's really theirs.

**5. The item goes back.**
Reception marks it as *returned* and notes who it went back to. It leaves the open list but stays in the history, in case anyone asks later.

**6. Nothing sits there forever.**
Each item shows a countdown from the day it was found (90 days). It changes colour when a month is left and again in the last week, so it's easy to see what can be discarded. Discarded items are also kept in the history.

**7. Managers see the big picture.**
A dashboard shows how many items are on the shelf, how many went back to guests, how many were discarded, and which housekeepers are registering the most.

## Two kinds of login

| Who | What they see |
|---|---|
| **Housekeeping** | Only the "log an item" screen. Photo, description, send. Nothing else to learn. |
| **Reception / managers** | The full app: search, edit any item, change status, history, dashboard. |

## Guest privacy

Nothing in this app is public. You can't see a single item or photo without a staff login. Every table in the database has row-level security, and the photos are only shown through links that expire after an hour. There used to be a public catalogue page; it was removed so guests' belongings are never visible to strangers.

The key in `config.js` is Supabase's public "anon" key. It's meant to be published and can't read anything on its own without a logged-in staff account.

## How it's built

- Plain HTML, CSS and JavaScript, hosted for free on **GitHub Pages**. No build step, no framework.
- **Supabase** for the login, the database and the photo storage.
- Installs on a phone like a normal app (PWA). It always loads fresh data from the internet, so staff never look at an old list by mistake.
- Staff stay logged in for a year, so nobody has to remember a password on a busy morning.

## Files

| File | What it is |
|---|---|
| `index.html` + `sbapp.js` | the main app (both roles) |
| `hk.html` | the link on the housekeeping QR poster |
| `painel.html` + `painel.js` | manager dashboard |
| `entrar.html` | shortcut that opens the app |
| `sw.js`, `manifest.webmanifest` | install on phone + offline fallback |
| `flyer-housekeeping.png`, `tutorial-housekeeping.pdf` | the poster and the short guide for the housekeeping team |
