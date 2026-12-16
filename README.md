# Trippin' in the Trees v3.261218 (Android)

Plan multi-day hikes from your Suunto routes: campsites, daily distance, climbing and time,
your own pace, and a PDF for your emergency contact.

## 3.261218
- **Faster everywhere.** GPS tracks keep only the points needed to hold the trail's shape and climbs to within 2 m (about a tenth of what a watch records). New imports are lightened as they come in; each older trip is lightened once, the first time it's opened. Distances come out about 1–2% shorter, because GPS wobble is gone; camps, points of interest and turnarounds stay on the trail.
- Typing in a trip no longer re-saves the whole trip on every key; opening the app with a big trip is about twice as fast.
- Sync sends and fetches only what changed: a quiet sync moves no trips, and a typed note sends a few hundred bytes instead of the whole trip. Update the phone app too (Me → Check for update).
- The fonts come with the app (no call to Google when it opens), the PDF library loads the first time you make a PDF, and the server answers repeat page opens with "unchanged" and compresses what it sends.

## 3.261217
- **River gauges** under the bigger water crossings that have a name (Canada): the nearest live gauge on the same river, how much water is flowing now compared with usual for the month, what's usual in the month of your trip, and a Graph link to Environment Canada's page. A gauge is often downstream, so it shows how the river is running, not the depth where you cross. Some gauges stop over winter.

## 3.261216
- **Water crossings** (Route tab, when signed in to a server): every river and stream your route crosses, with the day, how far along, and how you cross on the map: Bridge, Culvert, Cable car, Ferry, Ford (wade) or No bridge on the map. Each gets a size (Big, Medium, Small) from how much mapped stream flows into it. The list shows the ones to check first (medium or big with no bridge mapped, or a ford), with Show all. Dots on the trip map and elevation profile, a line on each day, the trail screen and the Trip plan PDF. From OpenStreetMap: small creeks can be missing and bridges wash out.
- Your server downloads its map regions again once to add rivers and streams; crossings show when that's done.

## 3.261215
- **Me → Who's been here** (server owner only): everyone who has used your server, with their last visit, how many days, app or web page, country and first visit. IP addresses aren't kept.
- Help (Signing in to a server) has a Privacy line telling friends what the server owner can see.

## 3.261214
- **Out and back** is now in the route builder (the Route tab button is gone). After your last waypoint, tap Out and back and choose **Same campsites** (the nights run in reverse: with camps 1 and 2 on the way out, night 3 is back at camp 1, then out to the trailhead; with three camps out, nights 4 and 5 are camps 2 and 1) or **Pick new campsites** (choose new nights on the way back). The way back is dotted on the trip map; a turnaround day is solid out and dotted back.
- Route builder: where the trail map has a short break (a cable car or a missing bit of trail), the route follows the trail from each side and joins a break of up to 150 m, shown as a dashed purple link with a note. A longer break is drawn as a straight line with its distance so you can add a waypoint.

## 3.261213
- Trip map (Route tab) is for looking only: pinch, zoom and drag; Camp here is gone. Tapping the elevation profile shows that point. One short line under the map.
- Lunch in Plan the meals: one food from the Lunch category (a bar) plus two others; pantry foods can be marked **A whole lunch on its own** (a wrap), and with both kinds ticked the days take turns. The least-used food goes first.
- Portions: a food that feeds more than the party (feeds 4, two people) goes on back-to-back days at ½ a day and counts as one bag; needs, shopping and Start trip count whole bags; a shared bag stays in one pack.

## 3.261212
- Split evenly removed from the Route tab (campsites are always chosen); the sample trip places its two camps directly.
- Who carries it: one line per food per person (LMNT ×8 · Days 1–4 · hiking snacks), and Move hands all of it over. Food without weights is shared out by number of items instead of all going to the first person.
- Shorter on-screen notes: descriptions that repeated the Help page are removed or cut to one line.

## 3.261211
- Plan the meals: Fill the days did nothing in 3.261210 (a comment in the rest-day change hid the rest of a line). Fixed.

## 3.261210
- **Rest days at any night**: each night on the Route tab has **+ Rest day here** (then − / + for more). Works on trips made in the route builder (one route with campsites), where the old + Rest day button didn't apply. Days, dates, overdue time, PDFs, trail screen and GPX by day all follow; meals, notes and day surfaces after it move with their days. The builder keeps rest days when you update the route.
- Day routes list says "Days 1–5 · Rockwall" for a route that covers several days (it said Day 1); the route-level + Rest day shows only on one-day routes. The Nights count includes rest nights.
- Plan the meals gives no hiking snacks on rest days; the trail screen's Today says "Rest day at …".

## 3.261209
- Recipe shopping list checks the pantry's **Recipe** category: ingredients matched by name; when both have weights, grams are compared (shows how much short); otherwise "check it's enough". The Food tab shows an In pantry column; the Trip plan PDF moves covered ingredients to "Already in your pantry".
- Scan a barcode: the phone app opens the camera straight away (the panel stays for typing the number or another picture); the web page offers Take a picture and Choose a photo.

## 3.261208
- Trail screen: side padding like the other pages; phone numbers stay on screen (long labels wrap); tab labels fit.
- Plan the meals: hiking snacks get 3 different foods a day, 4 on days over 6 hours; for lunch, three different snack foods make one lunch, taking turns with full lunches when both are ticked; a food avoids a second meal the same day when there's a choice.
- **Shared recipes**: new recipes are shared with everyone on the server by default (untick Share with everyone to keep one private). Only the person who added a shared recipe, or the server owner, can change or remove it; others get Copy to my pantry. Shared recipes appear in meal plans, the + Add list and the shopping list, and are kept on the phone for the trail. Server: `GET /api/recipes`, `PUT/DELETE /api/recipes/:id`, `DATA/recipes.json`.

## 3.261207
- **Trail screen** (works without signal on the phone): opens on Start trip; **Trail** button in the bottom bar while a trip is under way; dark while open. Tabs: **Today** (tonight's camp and site, distance, climb, time with breaks, how far is left from your last GPS fix, sunrise / likely arrival / sunset, notes for the day), **Map** (saved topo, the route with today's part bold, camps, your GPS position and accuracy; GPS runs only while the map is open), **Meals** (the day's food, recipe ingredients, steps and water; tick what you ate), **Emergency** (call 911 / SOS, overdue time, contact, park numbers, satellite messengers, ways out with distance by the route, vehicle, party and medical notes). ‹ › for other days.
- **Get ready for the trail** (Plan tab, phone signed in): copies the map along the route (zoom 12–15, a corridor around the track) from your server's tile cache onto the phone, refreshes the pantry and recipes, and shows a checklist. Only tiles the server already has are copied (`/tiles/z/x/y.png?cached=1`): nothing extra is downloaded from OpenTopoMap.
- Finished trip: food not ticked as eaten is filled in as came home; after finishing, the phone syncs.
- Android: location permission for the trail map (asked when the map first opens); map tiles aren't waited on when there's no network.

## 3.261206
- Category in the gear, food and recipe forms is a real drop-down with the whole list (it only showed matches for what was typed, and on a phone the suggestion list fought the keyboard for space). "New category…" opens a box to type a new one.

## 3.261205
- PDFs: long trips (Jasper South Boundary) lost their topo map: the map needed more than 110 tiles at the chosen zoom and was dropped. Now it steps down a zoom level until it fits; if no tiles load at all, a message says so.
- Help: new Heading out and coming home section; sync in five parts; meal plans aren't shared; food in the pack totals; Food and Pack step in Getting started; shopping list in the Trip plan PDF.

## 3.261204
- **Start trip** (bottom of the Plan tab): weigh the fuel canisters (100 / 230 / 450 g sizes; shows about how much gas is in them); the trip's planned pantry food comes out of the pantry (recipes aren't counted). **Undo start** puts it back.
- **Finished trip**: canister weights again, and a count of each food that came home (starts at 0), which goes back in the pantry. Gas used and gas per person per day are kept with the trip; **Undo finish** reverses it.
- Fuel suggestion from finished trips: grams of gas per person per day, times this trip's people and days, with a canister size.
- **Android trip reminder**: a notification at 9 am two days before a trip's start date (trips not started yet); tapping it opens that trip's Plan tab. Set from the trip list after saves and syncs, kept across phone restarts. Asks once for notification permission (Android 13+).

## 3.261203
- PDFs: the logo in the header sits 14 pt from the top (was 8), so printers that can't print the top few millimetres don't cut it off.

## 3.261202
- Print helper: long jobs no longer stop partway. It gave up when the printer stopped taking data for 20 seconds, which the HL-3040CN does while printing heavy colour pages (a 10-page trip plan printed 6). Now 20 s to connect, then up to 10 minutes of waiting.

## 3.261201
- Print helper: Brother's driver now prints on Letter paper (its setting is `PageSize`, which defaulted to A4).
- Version numbers back on the plan (YYMM from the release date). 3.261117 to 3.261120 were released on 1 Dec 2026 under November's number.

## 3.261120
- **Print at home** (server owner only): *Print trip plan at home* and *Print emergency PDF at home* on the Plan tab, shown when the server has a printer set up. The PDF is made on the phone or web page, sent to the server, and printed by the new print helper container on the home network; the app follows the job until it's printed.
- New image `ghcr.io/sleepovr/trippin-print` (`print/`): a small Node service with Brother's HL-3040CN Linux driver (downloaded from Brother at build time): PDF → PostScript (pdftops) → Brother filter → printer port 9100. One job at a time, 20 MB limit, shared secret `PRINT_TOKEN`. CI prints a test page through the real driver to a stand-in printer.
- Server: `PRINT_URL` and `PRINT_TOKEN` settings; `POST /api/print {pdf (base64), copies}` and `GET /api/print/:id`, owner only.

## 3.261119
- Recipe links: steps are found under more kinds of headings (At home, At camp, Directions, Preparation…), bold-line headings like Squarespace pages use, numbered paragraphs as well as lists, and schema.org HowToSection names; when a page's recipe data has no steps, the page's own steps are used.
- Trip plan PDF: the packing list has one line per person for their food bag; a new **Food packing list** (by person, by day, with check boxes) comes before the shopping list.

## 3.261118
- **Scan a barcode** (Pantry): take a picture of the barcode or type the number. Looked up in what your group saved before, then Open Food Facts (only the number leaves the server); the food form opens filled in. Saving a food with its barcode remembers it for everyone on the server. A barcode already in the pantry asks how many to add. Barcodes are read on the phone (ML Kit, bundled model) in the app, and by the browser's own reader where it has one (Chrome on Android and Mac); elsewhere you type the number.
- **Read it from the label** (food form): photo of the package, tap a field (name, calories per serving, servings, package weight), drag a box over it; the app reads the text on the phone and fills the form (calories × servings). The photo isn't sent anywhere. On the web page you type what's in the box.
- **Who carries it** (Food tab): food shared between the party's packs: meals evenly by weight, all drinks in one pack, all hiking snacks in one pack, camp snacks shared out; Move and Split it again evenly. Food counts on the Pack tab (new Food column), the Trip plan PDF's pack weight, and each person's packing list.
- **Plan the meals:** recipes go on the first days, each one once.
- **Trip plan PDF:** shopping list at the end (food to buy and recipe ingredients, with check boxes). Pack weight heading no longer splits from its table.
- Android: camera for pantry photos (camera app, no camera permission), ML Kit barcode-scanning 17.3.0 and text-recognition 16.0.1. Server: `GET /api/food/barcode?code=` (60 an hour per person), `server/barcodes.js`, `DATA/barcodes.json`; pantry items keep `code`.

## 3.261117
- **Recipes:** a pantry food made from ingredients (name, category, one batch feeds, calories and packed weight per batch, ingredients with amounts, water to cook, link, steps). Three ways in: **Add a recipe** and type the ingredients; paste the ingredient list ("Bacon - 4 strips", "Pickled Jalapeños - 1/4 C / 30 g"); or paste a recipe link and **Read it** (the server reads schema.org Recipe data or the page's Ingredients / Steps lists; you check it and add calories before saving). Water lines become the recipe's water, not an ingredient.
- Recipes are always available in meal plans. On the Food tab each planned recipe shows the water it needs and opens to its ingredients and steps; **Shopping list for your recipes** lists every ingredient times how often it's made, adding up matching ingredients across recipes when the units match.
- **Clear the meal plan** (tap twice) on the Food tab.
- Server: `POST /api/pantry/recipe {url}` (public pages only, 2 MB, 12 s), `server/recipes.js`; recipe fields stored on pantry items (`kind: 'recipe'`, `ings`, `water`, `steps`, `url`).

## 3.261116
- **Plan the meals** (Food tab): one form with Breakfast, Hiking snacks, Lunch, Dinner and Camp snacks; tick the foods you'd like (suggested pantry groups first, Show all foods for the rest) and **Fill the days**. Every day gets enough for the whole party (party size ÷ how many one feeds). Foods take turns at random, using what's in the pantry first and not repeating the day before when there's a choice. Foods marked **Every day** in the pantry (coffee, drink mix) go in each day. Day 1 starts after breakfast and the last day ends before dinner (both can be unticked). Refilling asks before replacing planned meals; your picks are remembered. Each day can still be changed by hand.
- Meal slots are now Breakfast, Hiking snacks, Lunch, Dinner, Camp snacks (earlier "Snacks" become hiking snacks).
- Pantry: new **Every day** tick on a food.

## 3.261115
- **Food tab shows every day of the trip:** it used one block per imported route, so a single route split by campsites showed only Day 1. It now uses the same days as Day by day (campsites split the route; rest days count), labelled "Waterfalls to Jonas Cutoff" or "Rest day at …".

## 3.261114
- **Camp pantry** (Pantry tab, signed in to a server): foods with category, calories and weight each, how many on hand, and how many people one usually feeds (by experience, not the package). Add, edit, remove, search; **Import a list** reads a CSV like the Camping Food List (name, On Hand, Weight gr, Calories; groups split by blank rows, categories guessed: Breakfast, Lunch, Dinner, Snacks, Drinks, Extras) with a preview, Undo this import and Empty the pantry. Server: `GET /api/pantry`, `PUT/DELETE /api/pantry/:id`, `POST /api/pantry/import`, `DELETE /api/pantry?batch=|all=1` (`pantry.json`).
- **Food tab:** a day for each day of the trip (date when the start date is set), with Breakfast, Lunch, Snacks and Dinner. Add from the pantry (the suggested count = party size ÷ how many one feeds), − / + / ✕. Each day: calories each and food weight; whole trip: food weight and calories a day each; **What it adds up to**: needed, on hand and to buy.
- Meals sync as their own part (`food`); Share trip leaves them out.

## 3.261113
- **The web page picks up changes from your phone:** when you come back to the tab (and every minute while it's showing), the open trip is checked against the server; parts another device changed are loaded, with a message saying which ("Updated from your other device: dates"). It waits while you're typing or have an edit that isn't saved yet.

## 3.261112
- **Sync by parts.** Each trip syncs as four parts: route and nights, dates, safety details and pack, each with its own last-changed time (`data.pu`; `data.sb` = the part times when this copy last came from the server). The server merges every trip save (phone Sync and the server page) part by part (`server/merge.js`), keeps the newer copy of each part and returns the merged trip. Changing the pack on the laptop and the safety details on the phone keeps both. When the same part changed on two devices since the last sync, the most recent change is kept and Sync says so.
- Opening a trip (which fills the form with blanks and defaults) no longer counts as a change. Trips from before this version: unchanged parts keep the trip's own date, so an untouched trip never overrides a newer copy.
- An older app that doesn't send a part (no pack before 3.261104) can't wipe it.
- **Saved people, contacts, vehicles and devices sync item by item:** each has its own change time (`u`); removals are remembered (`gone`) so they sync too. The server merges and returns the merged list, so one sync is enough (it used to take two).

## 3.261111
- **Find a gear weight on the web:** closet items without a weight show **Find weight**; **Find missing weights** steps through all of them (Use, Type it in, Skip). The server searches "<item> weight", reads the top 5 result pages (public addresses only, 1.5 MB and 8 s each) and offers up to 5 weights with the site each came from; the chosen site is kept with the item ("weight from smartwool.com") until you type a weight yourself. Results are cached 30 days in `/data/weights`; 30 lookups an hour per person.
- Search: DuckDuckGo's plain HTML results by default (no key); set `BRAVE_API_KEY` (Brave Search API) on the server for a steadier source. Server module `server/weights.js`, endpoint `GET /api/gear/lookup?q=`.

## 3.261110
- **Taking someone off the party puts their packed gear back in the closet** (it used to move to the first person). A message says how many items went back. Everyone on the party list has a pack even before their name is typed (shown as Person 2 …), so clearing a name never empties a pack. Trips from older versions with party entries lacking ids are left alone.

## 3.261109
- **Share trip sends only the route and where you sleep:** days, tracks, campsites and site numbers, trailheads, waypoints and builder points. Party names, the pack (shared by mistake since 3.261104), dates, start times, notes and all Safety details are left out, so a friend's copy starts with an empty Safety tab and no dates.

## 3.261108
- **Base pack names start with the person's first name:** typing "cold weather" while saving Becky's pack saves "Becky cold weather" (no doubling if you type the name yourself). The form shows "Saves as:" or "Replaces:" as you type, and suggests that person's existing base packs.

## 3.261107
- **Base packs:** on a trip's Pack tab, **Save as base pack…** saves the shown person's pack under a name (Summer, Shoulder season, Rain); saving under an existing name replaces it. **Load a base pack…** replaces the shown person's pack with it (asks first if the pack isn't empty); items not in the closet any more, or already packed by someone else, are left out and listed. Me → **Base packs** lists them (items, carried weight) with Remove. Server: `GET /api/basepacks`, `PUT/DELETE /api/basepacks/:id` (`basepacks.json`).
- **App download link for a newer version than the server has** (`/api/app.apk?v=…`): a page saying "Your server is still on …, restart it" instead of handing out the older app.

## 3.261106
- **Fix:** 3.261105 stopped the app partway through starting (the Plan tab's new Pack line asked about the server before the sync settings were set up), so the bottom bar and other buttons didn't respond on the phone. The check is now safe during start-up.

## 3.261105
- **Worn means one:** ticking worn on 3 pairs of socks counts 1 pair as worn; the other 2 stay in the pack weight.
- **Plan tab:** a Pack line with each person's base, used up, on your back and worn weights (jumps to the Pack tab).
- **Trip plan PDF:** a Pack weight table after the elevation profile, and a last page **Packing list** per person, by category, with a checkbox beside each item (a worn item gets its own line, e.g. 1 pair worn + ×2 packed).
- **Phone keyboard:** while you type in a box, the bottom bar is hidden (it used to ride up with the keyboard and cover boxes just above it), and the box scrolls to the middle of the screen. The bar comes back when the keyboard closes or you leave the box.

## 3.261104
- **Pack tab** (signed in to a server): pick gear from the closet for each person in the party (Safety tab), or "You" when there's no party. Per person: **worn** tick (remembered per item for next time; first default from the closet import's guess), how many (+/−), Move to another person, take out. Items owned more than once can go in several packs; "1 of 2 left" / "all packed" in the add list.
- Totals per person: **base** (carried, not used up), **used up** (fuel, toilet paper), **on your back** (base + used up) and **worn**; items without a weight are counted and flagged.
- The trip stores its pack (`S.pack.items`: gid, who, qty, worn, plus a copy of name/category/weight), so it syncs with the trip and still adds up if the closet changes.
- **Worn moved off the gear closet** (Stephen: what's worn depends on the trail and weather).

## 3.261103
- **App updates always fetch the newest app:** Cloudflare caches `.apk` files at its edge by default, so `/api/app.apk` kept handing out an older app (2.261125) after the server had moved on. The download address now carries the version (`/api/app.apk?v=3.261103`), and the server sends `no-store` cache headers (including Cloudflare's `CDN-Cache-Control`).

## 3.261102
- **Gear import is safer:** PDFs, Excel and other non-text files are refused with how to get a CSV; a preview (count, categories, first items) comes first, and nothing is added until you tap Add them.
- **Undo this import** right after an import removes just those items; **Empty the closet** (tap twice) removes everything. Server: `DELETE /api/gear?batch=…` and `?all=1`; imported items carry their import's `batch`.

## 3.261101 (version 3 begins)
- **Gear closet** (Gear tab, signed in to a server): every item with category, weight (g/kg, or oz/lb when the app is set to miles), how many, worn-not-carried, used-up (fuel, toilet paper) and notes. Grouped by category with counts and weights, search, tap to edit, remove (tap twice).
- **Import a list:** CSV with name/category/weight columns, or a gear sheet laid out with category rows and weights like "445 gr" (Stephen's Gear List Calculator downloaded as CSV). Worn and used-up are guessed from the names. Names already in the closet are skipped.
- Server: `GET /api/gear`, `PUT/DELETE /api/gear/:id`, `POST /api/gear/import`, stored per user in `gear.json`, one item per id (no whole-list overwrites).
- Next: the Pack tab picks from the closet for each trip and person.

## 2.261125
- **Import** (was Import route): the one button for route files, shared trips and backups.
- **Help rewritten for people using the app** rather than the server owner: getting started, getting a route in, building a route, nights, times and daylight, safety, PDFs and GPX, sharing and backups, signing in to a server, maps.

## 2.261124
- **Emergency PDF:** no Waypoints section; it shows only trailheads and campsites. The Trip plan PDF still lists named waypoints.

## 2.261123
- **Emergency PDF page 1:** the Party list shows names only (ages, phones and medical notes are in the Party table further down); the vehicle's "Parked at" goes on its own line.

## 2.261122
- **Map zoom on laptops:** the route builder zoomed a whole level on every wheel event, so a touchpad swipe or smooth-scrolling mouse flew through many levels. Wheel movement is now added up: one level per mouse-wheel notch's worth, at most about six levels a second. The trip map limits each wheel event too, and handles line-based scrolling (Firefox).

## 2.261121
- **Saved people and things:** each trip entry remembers which saved item it came from, so small edits (a new phone number, a typo) update that saved item instead of adding another. Duplicates already saved are merged. The Safety-tab pickers now always show once something is saved (they used to hide when everyone saved was already on the trip, and didn't refresh after removing someone).
- **Me → Saved for your trips:** Edit button on each person, contact, vehicle and device.
- **Vehicle in separate boxes:** make and model, colour, plate province or state, plate number, where it's parked. Old one-line vehicles move into make and model. Trips still carry a one-line `vehicle` for older app versions.
- **Emergency PDF page 1:** who to call, a two-column summary (party, vehicle, contact | devices, dates and trailheads, gear), a row of Google Calendar / Outlook buttons that add the overdue time with who to call, then the map sized to the space left (280–470 pt). If it can't fit, the nights table fills page 1 and the map goes to the top of page 2 at full size. Full party and device details follow.
- **Builder → trip:** when the route ends at a campsite, its name and site code become the night there if the trip becomes an out-and-back (the rest-day night copies it).
- **Server map data:** Saskatchewan, Washington, Idaho and Montana added to the default regions; a view across a region border counts as covered.

## 2.261120

- **Friends who can sign in** (Me, server owner only): invite or remove emails from the app. The server edits a Cloudflare Zero Trust email list (`server/friends.js`; `GET/POST/DELETE /api/friends`) that the Access policy allows. Needs `CF_API_TOKEN` (Account · Zero Trust · Edit), `CF_ACCOUNT_ID`, `CF_EMAIL_LIST` (name or id, default "Trippin hikers"). The owner can't remove themselves. `/api/me` reports `friends` when set up.

## 2.261119

- Contact email trippininthetrees@gmail.com in the server's and the app's identification to map and data services (server `CONTACT_EMAIL` still overrides it).

## 2.261118

- **Saved people and things:** party members, emergency contacts, vehicles and comms devices are saved as you enter them (on leaving a field) into a per-person "book" (localStorage `trailbook`; server `/api/book`, synced newer-wins on Sync and on the server page). The Safety tab has pickers: Add a saved person / device, Pick a saved emergency contact / vehicle. Me → Saved for your trips lists and removes them. First run fills it from your existing trips.
- **Route builder editing:** drag points to move them (adjacent stretches re-route); a **+** handle in the middle of each stretch inserts a point (tap or drag); tap a point to select it for **Remove point** / **Night here**. **Edit route in the builder** on the Route tab opens a trip's route (stored as `S.built` when made in the builder, otherwise rebuilt from the track split at the nights; trips with rest/day-hike days excluded). **Update this trip** replaces the route and nights and keeps everything else; **Make it a new trip** makes a copy.
- **GPX by day** on the Plan tab: one GPX per hiking day with start and night/finish waypoints; tap a day, or **Save all days** (Android shares them together via `saveFiles`; the web page downloads them one after another).

## 2.261117

- **Map data on the server:** downloads OpenStreetMap extracts from Geofabrik (default BC, Alberta, Saskatchewan, Washington, Idaho and Montana; `OSM_REGIONS` to change), indexes them in a worker thread with a small built-in PBF reader (`server/osmpbf.js`, `server/osm.js`), keeps only the index (`/data/osm/*.json`), refreshes monthly. Campsites inside these regions come from it (no Overpass); elsewhere Overpass is still used. `/api/osm/status`.
- **Search in the route builder:** trailheads, campsites, huts, lakes, peaks, passes, waterfalls, viewpoints, glaciers and towns by name, nearest the map first (`/api/search?q&lat&lon`). Tap to go there; **Start here** when the route is empty; **Night here** for campsites and huts.
- **App updates through Chrome:** Update opens the download in the browser (`openExternal`); the app no longer has the install-packages permission or its own installer (Play Protect flagged it).
- Builder **Discard** goes to the trip page.
- `/api/campsites` ignores stray characters after the numbers.
- Build test: downloads and indexes the Yukon extract and searches it.

## 2.261116

- Campsites: when overpass-api.de says it's busy (429/503/504, timeout or an incomplete answer) the server waits and asks it again (after 4 s, then 10 s) before trying the backup servers. The builder's "could not be loaded" message now shows the reason.

## 2.261115

- Campsites: an Overpass answer that timed out (HTTP 200 with a `remark`) is no longer saved as "no campsites here"; queries go one row of cells at a time (smaller, faster); empty cells are rechecked after 3 days; the cache moved to /data/campsites/v2 so earlier bad results are dropped.

## 2.261114

- **Export GPX for Suunto** on the Plan tab: the trip's whole route with each night as a campsite waypoint (name and site code from Nights) and named points of interest.
- Route builder: **Discard** (tap twice when there's a route) clears the draft and leaves the builder.
- Route tab: a note under Nights that the names can be changed and are used in the PDFs and GPX.

## 2.261113

- Campsites: the server fetches all the missing map cells for a view in one Overpass request, one request at a time (many parallel requests were being refused, so about half the campsites went missing). Also lists basic huts and lean-to shelters. The builder keeps loading as you pan, nearest the middle first, and retries cells that failed after 30 s.
- Export GPX includes each night as a campsite waypoint (`<wpt>` with name, site code and Campground symbol).

## 2.261112

- Route builder: the zoom buttons and map credit stay on top of the map (loaded tiles were covering them).

## 2.261111

- Route builder map: a tile that fails to load is retried (5 times over about 40 s) instead of leaving a blank square.
- Server: a failed topo tile answers 503 with Retry-After; failures are logged (once a minute) and listed at `/api/tiles/status` with the reason.

## 2.261110

- Campsite lookup reports why it failed (server log and `error` in the reply); the builder waits a minute before trying again and says so.

## 2.261109

- Route builder: campsites and huts from OpenStreetMap show as tents (zoom 11+, names from 13). Tap one to route there and mark the night; the next stretch routes back out by itself, so side trails to off-route camps work. **Night here** marks the last point as a night. Nights become camps (with name and site code) when you Make it a trip.
- Route builder map: tiles from the previous zoom stay on screen, scaled, until the new ones load (no blank map while zooming).
- Server: `/api/campsites?s&w&n&e` (Overpass, cached per 0.25° cell for 30 days in /data/campsites). Topo tiles: 6 downloads at a time instead of 2, and an old cached tile is served at once and refreshed in the background.

## 2.261108

- **Route builder** (server only): Build route on the trip page or in My trips. Tap points on a topo map; each stretch follows OpenStreetMap trails (BRouter, `hiking-mountain` profile). Off trail joins with a straight line; Undo, Out and back, Fit, Clear. Distance and climb as you go; the draft is kept in `trailbuild`. Make it a trip opens it in the planner; Export GPX for the Suunto app.
- Server: BRouter 1.7.10 and a Java runtime are bundled in the image (`server/routing.js`). BRouter starts on the first route request on 127.0.0.1:17777. Map tiles (5°×5° `.rd5` files from brouter.de) download to `/data/brouter/segments4` on first use in an area, refresh after 60 days. `POST /api/route {pts:[[lat,lon],...]}` → 200 route / 202 downloading / 422 no trail near the point (snap limit 600 m). `GET /api/route/status`.
- Build: the server image is tested before it's pushed: a real Banff route on a freshly downloaded tile.

## 2.261107

- Pop-ups (Import from a link, Help, sign-in and so on) sit above the trip tabs and bottom bar again; the sticky tabs were covering the link box.

## 2.261106

- The server image now carries the matching Android app (the APK build runs first, then the server image is built with it; `server.yml` merged into `build.yml`).
- Server: `/api/app` (version, whether an app is included) and `/api/app.apk` (download, signed-in users only); `/api/me` reports `apk`.
- Android: after a sync, if the server is newer, an "Update available" bar offers Update (downloads with the sign-in cookie and opens Android's installer; asks once for permission to install apps) or Later. Me → Check for update.
- Server web page: Me → Get the Android app.
- Plan checklist names the route by its trailheads ("Paint Pots to Floe Lake trailhead").

## 2.261105

- New layout. A bottom bar switches between Trip, My trips and Me (plus Pantry and Gear when signed in to the server, as version 3 placeholders).
- Each trip has tabs: Route, Food, Pack, Safety, Plan (Food and Pack only when signed in to the server).
- Start date, start time and time zone moved to Route (Dates and start time). Your pace and units moved to Me. My trips is a page instead of a pop-up.
- Plan shows a ready-to-go checklist (route, dates, daylight, contact, overdue time, party, devices, park numbers, vehicle) with the PDF and Share buttons. Safety keeps an Emergency PDF button.
- The phone's Back button steps back through pages and tabs; the app reopens on the last page and tab.

## 2.261104

- Server: CF_ACCESS_AUD ignores stray spaces and quotes; a sign-in rejected for the wrong audience now says which audience the token was for, and logs both values.

## 2.261103

- Recorded hikes under Your pace fold away behind a "Recorded hikes (N of M used)" heading; closed by default, and the app remembers if you leave it open.

## 2.261102

- Points of interest are listed under Nights, where they can be renamed or removed.
- Unnamed points ("Waypoint", "WPT 3" and the like) are left off the map and both PDFs.

## Version 2 (2.261101)

- Version 2: the self-hosted server. App and server share one version number, MAJOR.YYMMRR.
- Android Sync: sign in to your server once from My trips (Cloudflare Access email code), then Sync now. Newer copy of each trip wins; deletions carry across; pace is sent to the server.
- Server park boundaries for all of Canada (Canadian Protected and Conserved Areas Database: federal and provincial/territorial areas) and US National Park Service units, downloaded by the server and refreshed monthly. Used when the app's own BC/Alberta/national boundaries find nothing.
- Monthly check of the Parks Canada emergency contacts page. Changes wait for the server owner (ADMIN_EMAIL, default LOCAL_USER) to approve; approved numbers reach phones on sync.

## 1.261106

- Share trip note no longer says details "stay on your phone" (not true on the server); it now says what's left out.
- Server logs a plain explanation when it can't write to its data folder.

## 1.261105

- First server build (start of 2.0): `server/` holds a small Node server that serves the same planner, keeps each person's trips and pace on the server, caches topo tiles for everyone and fetches route links. Image: ghcr.io/sleepovr/trippin-server, built by `.github/workflows/server.yml`. TrueNAS install file: `server/truenas-app.yaml`.
- The planner page detects the server and uses it; the Android app is unchanged.

## 1.261104

- Layover days: + Rest day adds another night at the same camp; Day hike from camp adds a route that starts and ends at camp. Both stay in the middle of an out-and-back trip (in, layover, back out). Rest days show as rest days on the cards and PDFs, with no daylight warnings; shared campsites are labelled Nights 1, 2 on the PDF map.

## 1.261103

- Signed with a private release key, and a new app ID (com.trippinintrees.app). It installs alongside the old app: in the old app use My trips > Back up all trips, then in the new app Import route > the backup file > Restore trips and the pace profile. Uninstall the old app once your trips are in the new one.
- Builds need the repository secret RELEASE_KEY_PASSWORD.

## 1.261102

- Help screen: Help button in the header with short guides to importing, nights and campsites, times, daylight, emergency details, the two PDFs, saving and backups, and maps.

## Version 1 (1.261101)

- Version 1. Same app as beta 0.261119; version numbers now read MAJOR.YYMMRR (1.261101 = version 1, 2026, November, release 01). versionCode = MAJOR × 1,000,000 + YYMMRR (1261101), so it installs over the betas and keeps your trips.

## What's new in 0.261119

- Renamed to Trippin' in the Trees, with the patch as the app icon, page logo and PDF logo (art/trippin-in-the-trees-logo.png).

## What's new in 0.261118

- Communication devices: their own section with brand (Garmin inReach, ZOLEO, SPOT, other), model, IMEI or ESN, registered account email, who carries it and a map or messaging link. Shown in its own box on both PDFs with the SOS monitoring centre for that brand. Share trip leaves device details out.
- Gear field now holds only gear SAR should know about.

## What's new in 0.261117

- Fix: typing in the party boxes no longer closes the keyboard after each letter.

## What's new in 0.261116

- Trip plan PDF: daylight shown per day (sunset and any warning) in the Days at a glance table, instead of a banner at the top.

## What's new in 0.261115

- Emergency PDF: no elevation figures; the night table is now "Planned daily campsites and trail distances".

## What's new in 0.261114

- Daylight check: sunrise, sunset and finish time on every day card, with warnings when a day finishes after dark, has under an hour to spare, or starts well before sunrise. Start time is set for the trip and can be changed per day; the trail's time zone is guessed from the route and can be changed.
- Trip plan PDF shows the daylight line and warnings for each day.

## What's new in 0.261113

- Cleaner imports from Gaia GPS, onX, Garmin and KML files; a file with several tracks becomes one day per track.
- My trips: Back up all trips to one file, and restore it on any phone.
- Party list: name, phone, date of birth, medical notes and each person's own emergency contact. Share trip sends names only.
- Site or reservation number per night (e.g. Mo18), filled in automatically from waypoint names.
- Two PDFs: Emergency PDF (short, for the contact at home) and Trip plan PDF (one elevation profile per day).

## Build and install (about 15 minutes the first time)

1. Install **Android Studio** (free): https://developer.android.com/studio
2. Unzip this folder, then in Android Studio choose **File > Open** and pick the `TrailPlanner` folder.
   Let it finish "Gradle sync". The first sync downloads the build tools and needs internet.
3. On your phone: **Settings > About phone**, tap **Build number** 7 times to turn on Developer options.
   Then **Settings > System > Developer options > USB debugging** on.
4. Plug the phone in, accept the prompt on the phone, pick it in the device list at the top of
   Android Studio, and press **Run** (the green triangle). Trippin' in the Trees installs and opens.

No cable? Use **Build > Build App Bundle(s) / APK(s) > Build APK(s)**, then copy
`app/build/outputs/apk/release/app-release.apk (needs RELEASE_KEY_PASSWORD set)` to the phone and open it (allow "install unknown apps").

## Getting routes in

- **From the Suunto app:** open your route, tap **Share**, and pick **Trippin' in the Trees**.
  If Suunto shares a link, the app fetches the route from it. If that fails, open the link,
  download the GPX, and share or open the file with Trippin' in the Trees.
- **From a link:** tap **From link** at the top and paste it.
- **From a file:** **Import route**, or open any GPX/FIT file and choose Trippin' in the Trees.

## Out-and-back trips

Import the route from the trailhead to the campsite and choose **New out-and-back trip**, or tap
**Out and back: return the same way** under Day routes. The app adds the same trail reversed as the next
day, so you finish at the same trailhead. The far end becomes the campsite; the return is dotted on the map.

## Saving and sharing trips

- **Save** (top of the screen) keeps the trip in **My trips** on the phone. After that, changes save automatically.
- **My trips** lists saved trips: open, share or delete them, start a new trip, or open the sample.
- **Share trip** sends a `.trailplan.json` file to someone with Trippin' in the Trees. They open it (or share it to
  the app) and it lands in their My trips. Your pace and emergency contact details are not included.
- **Export PDF** opens Android's share menu to text or email the plan to your emergency contact.

## Park emergency numbers

The emergency section works out which park the route is in (Banff, Yoho, Kootenay, Jasper, Waterton, Pacific Rim,
Glacier, Mount Revelstoke, Kananaskis Country and other provincial parks) using official park boundaries
built into the app, so it works offline, and puts that park's numbers on the screen and in the PDF.
The boundaries (app/src/main/assets/parks.json) come from Natural Resources Canada (national parks),
the Government of Alberta and the BC Geographic Warehouse; refresh them with the "Update park boundaries"
workflow on GitHub (Actions tab, Run workflow). For national parks not in the app's checked list, it reads Parks Canada's national emergency-contacts
page and shows that park's numbers, marked with the date fetched. You can also pick the park yourself.
Numbers come from Parks Canada and Alberta Parks pages (November 2026); check them before each trip.

## Topo maps

The map shows OpenTopoMap topographic tiles (drag to move, pinch to zoom, **Topo** to switch off).
Tiles are fetched as you view them and kept on the phone, so the areas you looked at while planning
still show with no signal. To have a trip's map offline, zoom along the route once while you have a connection.
Map data © OpenStreetMap contributors, SRTM; map style © OpenTopoMap (CC-BY-SA).

## Beta notes

- Your trips and pace live on this phone only. Use **Share trip** to send a copy to yourself as a backup.
- Fetching routes from share links is experimental: Suunto doesn't publish a way to do this,
  so it may stop working if they change their share pages. Downloading the GPX always works.
- PDF export works offline: the PDF library is bundled into the app on the first build.

## Updating the planner

The whole planner is one file: `app/src/main/assets/index.html`. Replace it and press Run again.
Version is set in `app/build.gradle` (`versionName '3.261218'`, `versionCode 3261218`).
Scheme: MAJOR.YYMMRR, release count restarts at 01 each month and with each new major version; versionCode = MAJOR × 1,000,000 + YYMMRR. The server image uses the same version.
