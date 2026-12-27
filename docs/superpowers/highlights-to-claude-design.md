# Highlights to Claude: design

Status: waiting for your OK. Nothing is built yet.
Items marked (my call) are choices I made that you can change.

## What it's for

You highlight web pages in Safari on your iPad Pro, the passages land in Obsidian, and Claude can find them, read them and add new notes. You haven't said exactly what you'll ask Claude for, so I've assumed finding, summarizing and connecting highlights.

## What you'll do day to day

1. Highlight a page in Safari with Obsidian Web Clipper and save it to the "Highlights" folder.
2. Open Obsidian. The plugin syncs that folder.
3. Ask Claude something like "What did I highlight about sleep last month?" It answers with the passages and page links.
4. Say "Save that as a note." It appears in the "From Claude" folder the next time Obsidian is open.

## What Claude can do

| Action | Allowed |
|---|---|
| Search and read synced highlights | Yes |
| Add a new note to "From Claude" | Yes |
| Edit any note, including ones it added | No |
| Delete any note | No |
| See the rest of your vault | No, it never leaves the iPad through this plugin |

The server will have no edit or delete tools for Claude, so this doesn't depend on Claude following instructions.

## The parts

**Web Clipper (already exists).** We only set its save folder to "Highlights".

**Obsidian plugin (we build).**
- Sends new and changed notes in "Highlights" to the server.
- If you delete a highlight in Obsidian, its server copy is deleted too.
- Collects new notes from Claude and creates them in "From Claude". It never overwrites a file; a repeated title gets a number.
- If you delete a note Claude added, it doesn't come back.
- Syncs when Obsidian opens, after changes, and from a "Sync now" command.
- Settings: server address, sync key, folder names, last sync time and any error.

**Private server (we build).**
- Runs on Cloudflare in your own account, with a small database (my call: it can be set up from a browser and has a free tier).
- Gives Claude four tools: search highlights, list recent highlights, read one highlight, add a note.
- Search covers text, page title, link and date. It matches words, not meaning (my call, to keep the first version simple).

## Privacy and security

- Your highlights will be stored online in your Cloudflare account, and passages Claude reads are sent to Claude.
- Claude connects through a sign-in page protected by a passphrase only you know.
- The plugin uses a separate sync key, which Claude never gets.
- You enter the passphrase and key yourself. Don't paste them in chat.
- Text on a web page could try to give Claude instructions. Highlights will be labeled as saved web content, and with no edit or delete tools the worst case inside this system is an unwanted new note.

## When things go wrong

- Offline: the plugin tries again at the next sync. Nothing is lost from Obsidian.
- Server lost or wiped: Obsidian is the original, so a full sync rebuilds the highlights. Notes from Claude that you hadn't synced yet would be lost.

## Not in this version

Editing or deleting by Claude, highlighting inside Obsidian, PDFs, images, Apple Pencil drawing, sharing with other people, and syncing while Obsidian is closed.

## Approaches considered

1. **Plugin plus private server (chosen).** Works from Claude on the iPad and shares only one folder. Needs a hosting account.
2. **MCP server on a home computer.** Notes stay on your own machine, but it needs a computer that is always on and reachable from the internet.
3. **Store the vault on GitHub and connect that.** Less code, but syncing Obsidian through GitHub on an iPad is fragile, and limiting it to one folder and add-only is harder.

## What you'll need

- Obsidian and Obsidian Web Clipper on the iPad
- A Cloudflare account
- A GitHub account, to hold the code (not your notes), deploy the server and install the plugin
- BRAT, an Obsidian plugin that installs plugins from GitHub, because the iPad hides Obsidian's plugin folder
- A Claude account that allows custom connectors

## How we'll know it works

I test here:
- Syncing adds, changes and deletions, and running it twice makes no duplicates
- Only the "Highlights" folder is sent
- Notes from Claude never overwrite a file
- Requests without the right key or sign-in are refused
- Claude's tool list contains no edit or delete

You test on the iPad:
- Highlight a page, sync, ask Claude about it, save a note, and see it in Obsidian

## Left to the builder

Code structure, database layout, sync timing and wording of settings.
