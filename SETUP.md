# Golf Scorecard: setup guide

Everything you need to get the app online, onto your phone, and onto your group's phones. Parts 1, 2 and 4 are one-time jobs; Part 4 is the long one and walks through every screen; do them on a computer if you can (GitHub and Google both have fiddly menus on a phone).

**The app's address, once Parts 1 and 2 are done:**
**https://matthewrkennedy.github.io/golf-scorecard/**

---

## Part 1. Rename the GitHub repository (1 minute)

1. Go to **https://github.com/MatthewRKennedy/TestRepo** and sign in.
2. Click **Settings** (the tab with the gear, top right of the repository; on a narrow screen it's under **⋯**).
3. You land on **General**. In **Repository name**, type `golf-scorecard`.
4. Click **Rename**.

GitHub forwards the old address of the code to the new one, but **not** the website, so do Part 2 next.

## Part 2. Turn on the website (GitHub Pages, 3 minutes)

1. In the repository (now **https://github.com/MatthewRKennedy/golf-scorecard**), click **Settings → Pages** (left menu, under *Code and automation*).
2. Under **Build and deployment → Source**, choose **Deploy from a branch**.
3. Under **Branch**, choose **`claude/golf-scoring-app-klss73`** and folder **`/ (root)`**, then **Save**.
4. Wait a minute or two and refresh the page. When it says **"Your site is live at https://matthewrkennedy.github.io/golf-scorecard/"**, it's up. Click **Visit site** to check.
5. Optional, so the link shows on the repository's front page: go back to the repository's **Code** tab, click the **⚙** next to **About**, tick **Use your GitHub Pages website**, and **Save changes**.

The repository must stay **Public** for free GitHub Pages. That's safe: the code contains no passwords or keys. Your passphrase and admin password only ever go into *your copy* of the script in your Google Sheet, and the roast API keys are stored inside that script, never in GitHub or on phones.

Every time the app is updated on that branch, the site updates by itself within a few minutes, and phones pick up the new version the next time the app is opened.

## Part 3. Install it on your Samsung Galaxy (2 minutes)

1. Open **Chrome** and go to **https://matthewrkennedy.github.io/golf-scorecard/**
2. Tap **Install app on this phone** on the home screen of the app (or Chrome's **⋮** menu → **Add to home screen** → **Install**).
   *Samsung Internet instead of Chrome:* **≡** → **Add page to** → **Home screen**.
3. Open **Scorecard** from your home screen (green icon with a yellow flag).
4. When it asks for your location, tap **While using the app**, and leave **Precise** on. That's how it finds the course and knows which hole you're on.

The app works with no signal on the course once it's been opened once with a signal.

## Part 4. Set up your group's shared history (about 15 minutes, once)

You only need this if you want everyone's phones to see the same rounds, handicaps, trends and roasts. Without it, the app keeps everything on your phone and works fine on its own.

**What you're building:** a Google Sheet that holds the group's rounds, plus a small script attached to it. The script is the sheet's "front door": the app talks to it, and it checks the passphrase or password on every request. It runs in *your* Google account, free.

**You need:** a computer with Chrome (a phone works, but the Apps Script editor is painful on a small screen), your Google account, and your phone with the app installed (Part 3).

### 4a. Choose a passphrase and a password

Decide these first and write them down:

| | What it does | Who knows it | Example |
|---|---|---|---|
| **Group passphrase** | Lets a phone *see* the group's history | Everyone in your group. It's built into the invite link, so they never type it. | `Sunday Hackers 2026` |
| **Admin password** | Lets a phone keep score, edit, delete and change settings | Only you (and anyone you trust to keep score) | `Bogey-Train-77` |

Rules for both:
- **At least 6 characters.** Spaces are fine. Capitals matter (`Birdie` and `birdie` are different).
- **Don't use an apostrophe `'` or a backslash `\`.** They break the script. Letters, numbers, spaces and `- _ ! . #` are all fine.
- Make them different from each other.

### 4b. Create the sheet

1. On the computer, sign in to Google, then go to **sheets.new** in the address bar. A blank spreadsheet opens.
2. Click **Untitled spreadsheet** (top left) and name it **Golf rounds**. Press Enter.

You don't need to type anything in the sheet. The script makes its own tabs.

### 4c. Open the script editor

1. In the sheet's menu bar, click **Extensions → Apps Script**.
2. A new browser tab opens with the Apps Script editor. You'll see:
   - **Untitled project** at the top left,
   - **Files** on the left with one file, **Code.gs**,
   - and in the middle a few lines of code: `function myFunction() { }`.
3. Click **Untitled project**, type **Golf scorecard**, click **Rename**. (This name shows up in Google's permission screens later, so you'll recognise it.)

### 4d. Copy the scorecard script

The easiest way, on the same computer:

1. Open a new browser tab and go to the app: **https://matthewrkennedy.github.io/golf-scorecard/** (it works on a computer too).
2. Scroll down and click **Shared history (Google Sheet)**.
3. Click **Copy the script**. A message at the top says **Script copied**.

If that doesn't work: open **https://raw.githubusercontent.com/MatthewRKennedy/golf-scorecard/claude/golf-scoring-app-klss73/google-sheet/Code.gs**, which shows the script as plain text, press **Ctrl+A** (Mac: **⌘A**) to select it all, then **Ctrl+C** (⌘C) to copy.

### 4e. Paste it into the editor

1. Go back to the **Apps Script** tab.
2. Click anywhere inside the code in the middle, press **Ctrl+A** (⌘A) to select the `myFunction` lines, and press **Delete**. The editor is now empty.
3. Press **Ctrl+V** (⌘V) to paste. You should now see a long script (about 650 lines) starting with `/**` and a comment about the Golf Scorecard.

### 4f. Put in your passphrase and password

1. Scroll down about 25 lines. You'll find these two lines:
   ```
   const GROUP_KEY = 'change-this-passphrase';          // everyone: view history (goes in the invite link)
   const ADMIN_PASSWORD = 'change-this-admin-password';  // admin: keep score and make changes
   ```
2. Double-click `change-this-passphrase` (or drag over it) and type your **group passphrase**. Change **only the text between the two quote marks** and keep the quotes and the `;`.
3. Do the same for `change-this-admin-password` with your **admin password**.
4. It should now look like this (with your own words):
   ```
   const GROUP_KEY = 'Sunday Hackers 2026';          // everyone: view history (goes in the invite link)
   const ADMIN_PASSWORD = 'Bogey-Train-77';  // admin: keep score and make changes
   ```
5. Save: click the **💾 disk icon** above the code ("Save project to Drive"), or press **Ctrl+S** (⌘S).
   - If a red error bar appears (for example "Syntax error ... line 27"), a quote mark got deleted or you used an apostrophe. Fix the line so it looks like step 4 and save again.

### 4g. Publish it as a web app

1. Click the blue **Deploy** button (top right) → **New deployment**.
2. In the **New deployment** window, next to **Select type**, click the **⚙ gear** → **Web app**.
3. Fill in the form:
   - **Description:** `Golf scorecard` (anything is fine)
   - **Execute as:** **Me (your email address)**
   - **Who has access:** **Anyone**
     Pick plain **Anyone**, **not** "Anyone with Google account". With the latter, your friends' phones would be asked to sign in to Google and the app couldn't connect. It's safe: the script refuses anyone without the passphrase.
4. Click **Deploy**.

### 4h. Give the script permission

The first time only, Google asks you to approve your own script:

1. A box says *"The Web App requires you to authorize access to your data."* Click **Authorize access**.
2. A pop-up window asks you to choose an account. Click **your Google account**.
3. You'll probably see **"Google hasn't verified this app"**. That's normal for a script you wrote yourself rather than one published on Google's store.
   - Click the small **Advanced** link at the bottom left.
   - Click **Go to Golf scorecard (unsafe)**.
4. A screen says **Golf scorecard wants to access your Google Account** and lists what it can do: see and edit your spreadsheets (to store the rounds) and connect to an external service (only used for the AI roasts). If there are tick boxes, tick **Select all**. Then click **Allow** (or **Continue**).

If the pop-up doesn't appear, your browser blocked it. Allow pop-ups for script.google.com, then click Deploy again.

### 4i. Copy the web app address

1. A window says **Deployment successfully created** (or **New deployment** with the details). It shows a **Deployment ID** and, under it, a **Web app URL**: a long address starting `https://script.google.com/macros/s/` and ending in **`/exec`**.
2. Click **Copy** under the **Web app URL**. (Not the Deployment ID: that's a different, shorter code.)
3. Click **Done**.

**Check it works (30 seconds):** open a new browser tab, paste the address and press Enter. You should see one line of text:
- `{"ok":false,"code":"badkey","error":"wrong group passphrase"}` means it **works**. It's refusing you because you didn't give the passphrase, which is exactly what it should do.
- `set GROUP_KEY in the script, then deploy again` means the passphrase wasn't saved before deploying. Go back to 4f, save, then do the *Updating the script* steps at the end of this part.
- A Google sign-in page or "Sorry, unable to open the file" means **Who has access** isn't **Anyone**. Go to **Deploy → Manage deployments → ✏️ (Edit)**, change it to **Anyone**, and click **Deploy**.

### 4j. Get the address to your phone

The address is too long to type. Send it to yourself any way you like:
- email it to yourself,
- paste it into a note in Google Keep or Samsung Notes that syncs to the phone, or
- in Chrome, right-click the address bar of the test tab → **Send to your devices** → your phone.

### 4k. Connect your phone (as admin)

1. On your phone, open **Scorecard** from the home screen.
2. Scroll to the bottom of the home screen and tap **Shared history (Google Sheet)**.
3. Under **Or set up your group's history**, scroll down to the three boxes and fill them in:
   - **Web app URL:** paste the address (it ends in `/exec`).
   - **Group passphrase:** type it exactly, with the same capitals and spaces.
   - **Admin password:** type it. This makes your phone the one that keeps score.
4. Tap **Connect**.
5. You should see **Connected · admin · last synced just now**, and a button **Open the Google Sheet**. Any rounds already on your phone upload now.
6. Back on the computer, look at the spreadsheet: a **Scores** tab has appeared, with one row per player per round. (There are also hidden tabs the app uses; leave those alone.)

What the messages mean if it doesn't connect:
- **wrong group passphrase**: the passphrase on the phone doesn't match the script exactly (check capitals and spaces).
- **wrong admin password**: same, for the admin password.
- **set GROUP_KEY in the script…**: see the *Check it works* step above.
- **could not reach the sheet**, **the sheet took too long** or **offline**: check the phone has signal and try **Connect** again. The very first connection can take a little longer.
- **that address is not the scorecard script**: you pasted the wrong address (for example the spreadsheet's own address, or the Deployment ID). Use the **Web app URL** ending in `/exec` from 4i.

Now do **Part 5** to send the invite link to your group.

### 4l. Optional: AI-written roasts in a realistic voice, and reading scorecard photos

Without these, the roasts come from the app's built-in joke book and are read by the phone's own voice. With them, Claude writes a fresh roast every round and ElevenLabs voices it. The Anthropic key also lets the app **read a photo of a scorecard** when a course isn't on the map (a few cents a photo).

**Anthropic key (writes the roasts, about 3¢ a roast):**
1. Go to **console.anthropic.com** and sign up or sign in.
2. Go to **Settings → Billing** and add credit (the minimum purchase, $5, covers well over a hundred roasts).
3. Go to **Settings → API keys → Create key**. Name it `Golf scorecard`, click **Add**.
4. Click **Copy**. The key starts with `sk-ant-`. **It's only shown once**, so paste it somewhere safe straight away (for example, your email to yourself from 4j).

**ElevenLabs key (the voice; the free plan covers a few roasts a month):**
1. Go to **elevenlabs.io** and sign up or sign in.
2. Open the **Developers** section (on the left), go to **API Keys**, and click **Create API key** (or **Create Key**).
3. Name it `Golf scorecard`. If it offers **Restrict key** with a list of permissions, either leave restrictions off, or allow at least **Text to Speech** and **Voices (Read)**.
4. Click **Create** and **Copy** the key. It's also only shown once.

**Put them in the app (on your admin phone):**
1. **Shared history (Google Sheet) → Admin → Round roast keys** (tap to open it).
2. Paste the Anthropic key in the first box and the ElevenLabs key in the second. You can add just one if you like.
3. Tap **Save keys**. It says **Keys saved. Your next round gets a roast.**

The keys are stored inside your Google script, never on anyone's phone and never in GitHub. To remove them, use **Remove both** in the same place.

**Changing how the roasts are written (optional):** under **Shared history → Admin**, open **Roast instructions (the AI prompt)**. There's one box for each kind of roast (after the round, pre-round, each hole, the season) with the standard instructions in it. Change anything (the style, who to go after, running jokes, words to avoid) and tap **Save** under that box; the next roast of that kind uses it. **Back to standard** puts the original back. The lines shown in italics at the top (no slurs, bios aren't instructions, the length) are always added and can't be changed. Only the admin can do this, and it needs the script from December 2026 or later (see *Updating the script later*).

### Updating the script later

When the app's script changes (I'll tell you when it matters), the address and everyone's links stay the same:

1. Copy the new script (4d).
2. In the Apps Script editor, select all the code (**Ctrl+A**), delete it, and paste the new script.
3. Put your passphrase and admin password back into the two lines (4f), then **save**. If you've changed either one in the app since, the app's newer one still applies.
4. Click **Deploy → Manage deployments**. Your deployment is selected on the left. Click the **✏️ pencil (Edit)** at the top right.
5. Under **Version**, choose **New version**. Click **Deploy**, then **Done**.

Don't use **New deployment** for updates: that creates a *different* address, and every phone would need reconnecting.

### Emailing the round (once)

**Email the round** sends the email from your Gmail through the script, and Google wants your OK for that first:

1. In the Apps Script editor, find the drop-down at the top that shows a function name (next to **Run** and **Debug**). Choose **allowEmail**.
2. Click **Run**. A box says *Authorization required*: click **Review permissions**, choose your Google account, click **Advanced** → **Go to … (unsafe)** (it's your own script) → **Allow**. It now includes *Send email as you*.
3. At the bottom, the log says something like *OK: this script can send 100 more emails today.*
4. Do the **New version** deploy above (steps 4–5) if you haven't since pasting the script.

Then add each player's email: in the app, **Players & handicaps** → tap the player → **email** → **Save email**. Only the admin's and scorer's phones see emails. Google lets a normal Gmail account send to about 100 people a day this way, and the script sends at most 10 emails an hour.

### Bringing in old scores (once)

If your group kept scores somewhere else (a spreadsheet with each player's total per round), Claude can turn them into rows for the app. You get an Excel file with the rows already in the right shape. Do this on a computer:

1. **Update the app first**: once Claude says the update is live, close the app on every phone that keeps score and open it again (twice if needed) so it has the newest version. Older versions would show the imported rounds with made-up hole scores.
2. Open the Excel file Claude gave you (in Excel, or upload it to Google Drive and open it with Google Sheets). It opens on a tab called **Paste into Data**.
3. Select the rows it names (click the first row number, scroll down, **Shift+click** the last row number) and press **Ctrl+C**.
4. Open your group's Google Sheet. Click **View → Hidden sheets → Data** (or the ☰ list of sheets at the bottom left → **Data**).
5. Click cell **A** of the first empty row under the existing rows. Press **Ctrl+Shift+V** (paste values only).
6. Check a pasted row: column A starts with `old`, column B is a long number, column C starts with `{"id":`. If column B shows something like `1.79E+12`, undo and paste again with **Ctrl+Shift+V**.
7. Optional, for the visible **Scores** tab: do the same with the file's **Paste into Scores** tab, pasting under the last row of **Scores**. The app doesn't read the Scores tab; it's only for reading.
8. Right-click the **Data** tab → **Hide sheet**.
9. On your phone: **History → Sync now**. The old rounds appear marked **total only**.

Don't paste them twice: each row has its own Round ID, and two copies of one ID would mix up that round.

## Part 5. Give the app to your group

**Just the app** (no shared history): send them **https://matthewrkennedy.github.io/golf-scorecard/** and the install steps below.

**The app plus your group's history** (what you usually want):

1. In the app, open **Shared history → Share invite link** and pick Messages, WhatsApp or wherever your group chats.
2. The invite link opens the app already connected to your sheet, **view-only**: they see every round, handicap, trend and roast, but can't change anything. It does **not** contain your admin password.

A message you can send with it (paste the invite link where it says):

> Here's our golf scorecard app with all our rounds, handicaps and roasts.
> 1. Tap this link: **(invite link)** and tap **Join**.
> 2. Put it on your home screen.
>    Android: in Chrome tap **⋮ → Add to home screen → Install**.
>    iPhone: in Safari tap **Share (□↑) → Add to Home Screen → Add**.
> 3. Open **Scorecard** from your home screen. If it says *Not set up*, tap **Shared history** and paste this whole message into **Got an invite link?** → **Join**.

Step 3 matters on iPhones: an app added to the home screen keeps its own storage, separate from Safari, so it may need the link pasted once more. The same happens on Android if the link opened in a different browser from the one the app was installed with.

**Someone else keeping score?** Two options, both under **Shared history → Admin**:
- **Scorer password**: they can keep score and edit rounds but can't change passwords or keys. You can remove it any time.
- Or they sign in with the admin password on their phone, and sign out afterwards.

**Invite link went to the wrong person?** **Shared history → Admin → Change group passphrase**. Every view-only phone disconnects until you send the new invite link.

---

### If you'd already installed it from an older address

If you or anyone installed the app from `https://matthewrkennedy.github.io/TestRepo/`, that address stops working after the rename. Install it again from the new address (Part 3) and delete the old icon. Rounds saved on the phone carry over, because both addresses are on the same `matthewrkennedy.github.io` site. Invite links sent before the rename point to the old address, so send your group a new one (Part 5).

### Troubleshooting

- **The site shows 404:** Pages takes a few minutes after Part 2. Check **Settings → Pages** shows the branch `claude/golf-scoring-app-klss73` and folder `/ (root)`, and that the address ends in `/golf-scorecard/` (lowercase, with the slash).
- **No "Install" option in Chrome:** make sure the address starts with `https://`, reload once, then try **⋮ → Add to home screen** again.
- **"The course map servers aren't answering" or a list that says it comes from place search:** OpenStreetMap's map servers are run by volunteers and are sometimes down or overloaded. The app tries several, then lists nearby courses from OpenStreetMap's place search instead. Pick your course: if its hole map still won't load you get a blank scorecard (all par 4). Tap **Edit scorecard → Fill in from a photo of the scorecard** and photograph the card, or fix the pars with **Edit pars** as you play. The map is tried again next time. Courses you've played before always load from the phone.
- **"Still checking which course you're standing on":** the map servers are slow, so the app shows a quick list first. Tap your course if you see it, or wait: when the full answer comes in, the list updates and, if you're standing on a course, it's picked for you.
- **A course shows as "Unnamed golf course near …":** whoever drew it on OpenStreetMap didn't give it a name. Pick it if it's yours, and type the name under **Edit scorecard** (or photograph the scorecard, which fills the name in too).
- **Photographing a scorecard:** lay the card flat in good light and fill the picture with it, both nines if they're on the same side. It takes about half a minute. Always check the numbers before tapping **Save scorecard**: the AI can misread a smudge. If it says *"Your Google Sheet script is out of date"*, update the script (see *Updating the script later*). If it says it needs a key, do step 4l.
- **"The map doesn't have this course's scorecard":** the map servers were down, or whoever drew the course on OpenStreetMap didn't add the pars or hole handicaps. If your Google Sheet has an Anthropic key, the app looks the scorecard up online by itself (it says *Looking up the scorecard… online*), usually within a minute; carry on setting up or start playing, and it fills in when it arrives. Check it with **Edit scorecard** (it says which website it used). If it can't find it, tap **Photo of the card**: a screenshot of the scorecard from the course's website works as well as a photo.
- **Say it doesn't listen:** the first time, Chrome asks to use the microphone: tap **Allow**. If you said no, open Android **Settings → Apps → Chrome → Permissions → Microphone → Allow only while using the app**, and in Chrome **⋮ → Settings → Site settings → Microphone** make sure the scorecard isn't blocked. Turning speech into words needs a phone signal; with none, type in the box (or use the 🎤 on your keyboard).
- **Say it got something wrong:** tap **Undo** once to put the whole hole back, then try again or fix it with the buttons. Say each name, then what they got: *"Matt 5, 2 putts. Doug bogey."* If two players share a first name, say the last name too.
- **It can't find the course:** check location is allowed (Android **Settings → Apps → Chrome → Permissions → Location → Allow only while using the app**), or search the course by name from the start screen. If the phone can't get a location fix within about 45 seconds, the app says so instead of waiting forever.
- **Searching by name finds the wrong course or nothing:** try the town too (for example `Pebble Beach golf`). The app also searches "golf course in …" for you, so a place name alone usually lists the courses there. Some courses are missing or mislabelled on OpenStreetMap itself; use **Photograph a scorecard** (camera button) for those.
- **The hole number doesn't change the moment you reach the next tee:** the app waits for a few GPS readings in a row (about 3 seconds) before it believes you've moved, so a jumpy signal near another hole's tee doesn't flip you to the wrong hole. You can always tap the arrows.
- **"The sheet is busy with another phone":** two phones saved at the same moment. Nothing is lost: the round stays on the phone and uploads by itself a moment later.
- **"Not synced: wrong group passphrase":** the passphrase was changed; ask the admin for a new invite link.
- **"Update the Google Sheet script to the latest version":** do *Updating the script later* in Part 4.
