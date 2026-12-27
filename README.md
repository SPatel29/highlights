# Highlights to Claude

Highlight web pages in Safari, keep them in Obsidian, and let Claude search them and add new notes. Claude can't edit or delete anything.

You need an iPad with Obsidian and Obsidian Web Clipper, plus free GitHub and Cloudflare accounts. Menu names can change a little over time.

**Never put your passphrase or sync key in GitHub or in a chat.**

## 1. Put the code on GitHub

1. In Safari, sign in to github.com and create a new **public** repository named `highlights-to-claude`. Public is fine because it holds only code, never your notes or keys.
2. Choose **Add file > Upload files** and add these six files: `main.js`, `manifest.json`, `worker.js`, `wrangler.jsonc`, `package.json`, `README.md`.
3. Check that the names are exact (no "main 2.js"), then commit.
4. Open **Releases > Create a new release**. Make the tag exactly `1.0.0`, attach `main.js` and `manifest.json`, and publish.

## 2. Install the plugin

1. In Obsidian, open **Settings > Community plugins** and turn on community plugins.
2. Browse for **BRAT**, install it and enable it.
3. In BRAT's settings, choose **Add beta plugin** and enter `your-github-name/highlights-to-claude`.
4. Enable **Highlights to Claude** in Community plugins.
5. Open its settings and tap **Create and copy key**.

## 3. Start your server

1. In the Cloudflare dashboard, open **Workers & Pages > Create application > Import a repository**.
2. Connect GitHub and choose `highlights-to-claude`.
3. Set the deploy command to `npx wrangler deploy` if it isn't already. Leave the build command empty, then deploy. This also creates the database.
4. Open the new Worker's **Settings > Variables and Secrets** and add two entries of type **Secret**. Use this section, not the build variables.
   - `SYNC_KEY`: paste the key from the plugin.
   - `PASSPHRASE`: make up a phrase of at least 12 characters. Four or more random words is better. Save it in your password manager.
5. Deploy the change if asked, then open the Worker's address (it ends in `.workers.dev`). It should say **Your highlights server is running**. If something is missing, the page tells you what.

## 4. Do the first sync

1. In Obsidian Web Clipper's settings, open your template and set the note location to `Highlights`.
2. In the highlighter settings, choose **Highlight the page content** to save the whole page with your passages marked, or **Replace the page content** to save only the passages.
3. Highlight something in Safari and save it to Obsidian.
4. In the plugin's settings, enter your server address, then tap **Sync now**.

## 5. Connect Claude

1. In Safari, open claude.ai/customize/connectors and choose **Add > Add custom connector**.
2. Enter your server address with `/mcp` on the end, such as `https://highlights.your-name.workers.dev/mcp`.
3. For sign-in, choose **OAuth**, then **Automatic registration (DCR)** if asked.
4. Connect, enter your passphrase and tap **Allow**.
5. In a chat, turn the connector on and ask: "What are my most recent highlights?"

## Good to know

- Syncing happens when Obsidian opens, when you come back to it, a few seconds after a change, and every 15 minutes while it's open. It stops while Obsidian is closed.
- Use the plugin on one vault only. The server copies that vault's folder exactly, so a second vault would replace it.
- Search matches words, not meaning.
- Notes over 300,000 characters are skipped, and the plugin tells you which ones.
- To disconnect Claude everywhere, change `PASSPHRASE` in Cloudflare.
- To erase the online copy, delete the Worker and the `highlights` database in Cloudflare. Your Obsidian notes stay.

## If something goes wrong

| What you see | Try this |
|---|---|
| "The sync key doesn't match" | Copy the key from the plugin again and replace `SYNC_KEY` in Cloudflare |
| "Couldn't reach your server" | Check the address and your connection |
| "The folder wasn't found" | Fix the folder name in the plugin's settings |
| BRAT can't find the plugin | Check that the release has both files and the tag is `1.0.0` with no "v" |
| Claude can't connect | Check that the address ends in `/mcp` and the server page says it's running |
| "Too many wrong tries" | Wait 15 minutes |
