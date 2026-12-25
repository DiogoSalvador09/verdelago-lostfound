<div align="center">

<img src="icon-512.png" width="112" height="112" alt="Verdelago Lost &amp; Found icon">

# Verdelago Lost & Found

**The lost and found app for Verdelago Resort. Housekeeping logs what they find, reception gives it back.**

[![Live app](https://img.shields.io/badge/app-live-111111?style=flat-square)](https://diogosalvador09.github.io/verdelago-lostfound/)
[![Platform: PWA](https://img.shields.io/badge/platform-PWA-111111?style=flat-square&logo=pwa&logoColor=white)](#install-on-a-phone)
[![Built with JavaScript](https://img.shields.io/badge/built%20with-JavaScript-111111?style=flat-square&logo=javascript&logoColor=white)](#how-it-works)
[![Backend: Supabase](https://img.shields.io/badge/backend-Supabase-111111?style=flat-square&logo=supabase&logoColor=white)](#database)

<br>

<img src="docs/items.png" width="820" alt="The item list: photo tiles with a status, a bag number and the days left for each item">

<sub>The real app with made-up items. The interface is in Portuguese.</sub>

<br><br>

### [Open the app](https://diogosalvador09.github.io/verdelago-lostfound/)

For resort staff. A login is required.

</div>

<br>

Guests leave things behind: sunglasses, chargers, a child's toy, sometimes a passport. This app gives every found item a photo, a number and a storage place, so when a guest calls a week later, reception can search for it instead of digging through shelves.

## Contents

- [Features](#features)
- [Usage](#usage)
- [Install on a phone](#install-on-a-phone)
- [How it works](#how-it-works)
- [Database](#database)
- [Privacy](#privacy)
- [Known limits](#known-limits)
- [Development](#development)
- [Built with](#built-with)

## Features

| | |
|---|---|
| **Quick to log** | Take up to five photos, say what it is and where it was found, and send. |
| **A number for every bag** | Each item gets a reference such as `HSK-014` to write on its bag, so bag and record can always be matched. |
| **Search** | Find an item by description, place, room, category, finder or bag number. `HSK-014`, `hsk 14` and `14` all find the same item. |
| **Sorts itself** | The category is guessed from the description. An item with a storage place is marked as stored automatically. |
| **Return log** | Records who took the item, when, and any notes. |
| **90-day countdown** | Shows the days left on each item. It changes colour at 30 days and again at 7. |
| **Dashboard** | Items in hand, return rate, 12-month trend, and where things are lost most. |
| **Team view** | Shows who is using the app and what each person has logged. |

<div align="center">
<img src="docs/dashboard.png" width="820" alt="The dashboard with items close to expiring, totals and a 12-month trend">
</div>

## Usage

There are two kinds of account:

| Account | What it opens |
|---|---|
| **Housekeeping** | Only the form for logging an item |
| **Reception and managers** | The item list, editing, returns, the team view and the dashboard |

<div align="center">
<img src="docs/phone.png" width="620" alt="Two phone screens: the housekeeping form and the details of an item">
</div>

An item moves through these states:

```mermaid
flowchart LR
  Found[Found] -->|given a storage place| Stored[Stored]
  Found --> Returned[Returned to guest]
  Stored --> Returned
  Found --> Discarded[Discarded]
  Stored --> Discarded
```

Returned and discarded items leave the main list but stay in the history.

The dashboard is at [`/painel.html`](https://diogosalvador09.github.io/verdelago-lostfound/painel.html).

## Install on a phone

- **Android:** open the app in Chrome, sign in and tap **Instalar**.
- **iPhone and iPad:** open it in Safari, tap **Share**, then **Add to Home Screen**.

The housekeeping team has a [poster](flyer-housekeeping.png) and a [three-page guide](tutorial-housekeeping.pdf), both in Portuguese. The poster's QR code opens the sign-in screen with the username filled in.

## How it works

The app is plain HTML, CSS and JavaScript with no framework and no build step. GitHub Pages serves the files, and the browser talks directly to Supabase for sign-in, data and photos.

- **Photos** are scaled down to 1600 px and compressed on the phone before upload.
- **The service worker** always tries the network first, so staff don't work from an old list. Its cache is only a fallback, and item data is never cached.
- **Sign-in** lasts up to a year on each device.

| File | What it does |
|---|---|
| `index.html`, `sbapp.js` | The main app, for both kinds of account |
| `painel.html`, `painel.js` | The dashboard |
| `style.css`, `luxe.css` | Base styles, and the theme on top of them |
| `config.js` | Supabase address and public key |
| `sw.js`, `manifest.webmanifest` | Phone install and offline fallback |
| `hk.html`, `entrar.html`, `catalogo.html` | Old links that now redirect to the app |

## Database

The app uses one Supabase project. The database setup is not in this repository.

| Name | Type | What it holds |
|---|---|---|
| `items` | Table | One row per item: description, category, places, finder, dates, status, notes and photo paths |
| `staff` | Table | The names entered in the app, with when each was last seen |
| `items` | Storage bucket | The photos |

## Privacy

- Items are only shown after signing in. There is no public catalogue.
- Photos open through signed links that expire after an hour.
- The key in `config.js` is Supabase's public key, which is meant to be in the browser. Access is decided by the database's row-level security rules.

## Known limits

- Logging or finding an item needs an internet connection.
- The 90-day countdown is a reminder. Nothing is discarded automatically.
- Return details are kept inside the item's notes, not in their own columns.
- The interface is only in Portuguese.

## Development

The pages expect to be served from `/verdelago-lostfound/`, so start the server one folder up:

```bash
git clone https://github.com/DiogoSalvador09/verdelago-lostfound.git
python -m http.server 8000
```

Then open `http://localhost:8000/verdelago-lostfound/`. This uses the **live database**, so anything you save there is real.

Every push to `main` goes live through GitHub Pages. When you change a script or stylesheet, raise the `?v=` numbers in the HTML files and both `CACHE` and `V` in `sw.js`, so phones pick up the new version.

## Built with

- [Supabase](https://supabase.com): sign-in, database and photo storage
- [GitHub Pages](https://pages.github.com): hosting
