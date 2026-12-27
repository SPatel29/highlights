// Highlights to Claude: Obsidian plugin.
// Sends one folder to your private server and collects new notes from Claude.
"use strict";

const { Plugin, PluginSettingTab, Setting, Notice, requestUrl, normalizePath } = require("obsidian");

const DEFAULTS = {
  server: "",
  syncKey: "",
  folder: "Highlights",
  claudeFolder: "From Claude",
  lastSync: 0,
  lastError: "",
  received: {}, // notes from Claude already created here, until the server confirms
};

const UPLOAD_NOTES = 20;
const UPLOAD_CHARS = 1000000;
const MAX_NOTE_CHARS = 300000;
const DELETE_BATCH = 50;
const EDIT_DELAY = 5000;
const REGULAR_SYNC = 15 * 60 * 1000;
const RETURN_GAP = 60 * 1000;

// Detects changes between syncs. Not used for security.
function fingerprint(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}-${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}

function cleanFolder(value) {
  const path = normalizePath(String(value || "").trim());
  return path === "/" || path === "." ? "" : path;
}

function inside(path, folder) {
  return folder !== "" && path.startsWith(folder + "/");
}

function safeName(title) {
  const name = String(title)
    .replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[. ]+/, "")
    .slice(0, 100)
    .replace(/[. ]+$/, "");
  return name || "Note from Claude";
}

function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

class HighlightsPlugin extends Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.settings.received = Object.assign({}, this.settings.received);
    this.running = null;
    this.timer = null;

    this.addSettingTab(new HighlightsSettings(this.app, this));
    this.addCommand({ id: "sync-now", name: "Sync now", callback: () => this.sync(true) });

    this.app.workspace.onLayoutReady(() => {
      const changed = (file, oldPath) => {
        const folder = cleanFolder(this.settings.folder);
        if (inside(file.path, folder) || (typeof oldPath === "string" && inside(oldPath, folder))) this.syncSoon();
      };
      for (const event of ["create", "modify", "delete", "rename"]) {
        this.registerEvent(this.app.vault.on(event, changed));
      }
      this.registerDomEvent(document, "visibilitychange", () => {
        if (!document.hidden && Date.now() - this.settings.lastSync > RETURN_GAP) this.sync(false);
      });
      this.registerInterval(window.setInterval(() => this.sync(false), REGULAR_SYNC));
      this.sync(false);
    });
  }

  onunload() {
    window.clearTimeout(this.timer);
  }

  save() {
    return this.saveData(this.settings);
  }

  syncSoon() {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.sync(false), EDIT_DELAY);
  }

  // Never runs twice at once. A request made during a sync runs right after it.
  sync(manual) {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = this.runSync(manual).finally(() => {
      this.running = null;
      if (this.again) {
        this.again = false;
        this.syncSoon();
      }
    });
    return this.running;
  }

  async runSync(manual) {
    if (!manual && (!this.settings.server || !this.settings.syncKey)) return;
    try {
      const sent = await this.sendHighlights();
      const received = await this.collectNotes();
      this.settings.lastSync = Date.now();
      this.settings.lastError = sent.tooLarge.length
        ? `Too large to sync: ${sent.tooLarge.join(", ")}` : "";
      if (manual || received) {
        new Notice(`Highlights synced: ${sent.uploaded} sent, ${sent.deleted} removed, ${received} new from Claude.`);
      }
      if (this.settings.lastError && manual) new Notice(this.settings.lastError, 8000);
    } catch (error) {
      this.settings.lastError = error.message;
      if (manual) new Notice(`Highlights sync failed. ${error.message}`, 8000);
    }
    await this.save();
  }

  async call(method, route, body) {
    const server = this.settings.server.trim().replace(/\/+$/, "").replace(/\/mcp$/, "");
    if (!/^https:\/\/[^/]+$/.test(server)) throw new Error("Enter your server address in settings. It starts with https://");
    if (!this.settings.syncKey) throw new Error("Create a sync key in settings.");
    let response;
    try {
      response = await requestUrl({
        url: `${server}/sync/${route}`,
        method,
        contentType: "application/json",
        headers: { Authorization: `Bearer ${this.settings.syncKey}` },
        body: body ? JSON.stringify(body) : undefined,
        throw: false,
      });
    } catch (e) {
      throw new Error("Couldn't reach your server. It will try again at the next sync.");
    }
    let data = null;
    try {
      data = response.json;
    } catch (e) { /* not JSON: handled below */ }
    if (response.status !== 200 || !data) {
      throw new Error((data && data.error) || `The server answered with an error (${response.status}).`);
    }
    return data;
  }

  async sendHighlights() {
    const folder = cleanFolder(this.settings.folder);
    const claudeFolder = cleanFolder(this.settings.claudeFolder);
    if (!folder) throw new Error("Choose a highlights folder in settings. The whole vault can't be synced.");
    if (folder === claudeFolder) throw new Error("The two folders in settings must be different.");

    const remote = (await this.call("GET", "list")).files;
    // A missing folder usually means a rename or an unfinished download, not "delete everything".
    if (!this.app.vault.getAbstractFileByPath(folder)) {
      if (Object.keys(remote).length) {
        throw new Error(`The folder "${folder}" wasn't found, so nothing was changed on the server.`);
      }
      return { uploaded: 0, deleted: 0, tooLarge: [] };
    }

    const files = this.app.vault.getMarkdownFiles()
      .filter((f) => inside(f.path, folder) && !inside(f.path, claudeFolder));
    const present = new Set(files.map((f) => f.path));
    const tooLarge = [];
    let batch = [], size = 0, uploaded = 0;
    const flush = async () => {
      if (!batch.length) return;
      await this.call("POST", "upload", { notes: batch });
      uploaded += batch.length;
      batch = [];
      size = 0;
    };
    for (const file of files) {
      const content = await this.app.vault.cachedRead(file);
      if (content.length > MAX_NOTE_CHARS) {
        tooLarge.push(file.path);
        present.delete(file.path); // don't leave an outdated copy on the server
        continue;
      }
      const hash = fingerprint(content);
      if (remote[file.path] === hash) continue;
      if (batch.length === UPLOAD_NOTES || size + content.length > UPLOAD_CHARS) await flush();
      batch.push({ path: file.path, content, hash, mtime: file.stat.mtime });
      size += content.length;
    }
    await flush();

    const gone = Object.keys(remote).filter((path) => !present.has(path));
    for (let i = 0; i < gone.length; i += DELETE_BATCH) {
      await this.call("POST", "delete", { paths: gone.slice(i, i + DELETE_BATCH) });
    }
    return { uploaded, deleted: gone.length, tooLarge };
  }

  async collectNotes() {
    const { notes } = await this.call("GET", "outbox");
    if (!notes.length) return 0;
    const folder = cleanFolder(this.settings.claudeFolder);
    if (!folder) throw new Error("Choose a folder for notes from Claude in settings.");
    let created = 0;
    for (const note of notes) {
      if (this.settings.received[note.id]) continue; // created earlier, server not told yet
      await this.ensureFolder(folder);
      await this.app.vault.create(this.freePath(folder, safeName(note.title)), note.content);
      this.settings.received[note.id] = true;
      await this.save();
      created++;
    }
    await this.call("POST", "ack", { ids: notes.map((n) => n.id) });
    for (const note of notes) delete this.settings.received[note.id];
    return created;
  }

  async ensureFolder(folder) {
    let path = "";
    for (const part of folder.split("/")) {
      path = path ? `${path}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path);
    }
  }

  // Compares without upper/lower case, because the iPad treats "Note" and "note" as one file.
  freePath(folder, name) {
    const taken = new Set(this.app.vault.getFiles().map((f) => f.path.toLowerCase()));
    let path = `${folder}/${name}.md`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folder}/${name} ${n}.md`;
    return path;
  }
}

class HighlightsSettings extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    const settings = plugin.settings;
    containerEl.empty();

    const text = (name, desc, key, placeholder) =>
      new Setting(containerEl).setName(name).setDesc(desc).addText((input) =>
        input.setPlaceholder(placeholder).setValue(settings[key]).onChange(async (value) => {
          settings[key] = value.trim();
          await plugin.save();
        }));

    text("Server address", "From Cloudflare. Leave off /mcp.", "server", "https://highlights.example.workers.dev");

    new Setting(containerEl)
      .setName("Sync key")
      .setDesc(settings.syncKey
        ? "Copy this into Cloudflare as the secret named SYNC_KEY. Don't share it."
        : "Create a key, then copy it into Cloudflare as the secret named SYNC_KEY.")
      .addButton((button) => button.setButtonText(settings.syncKey ? "Copy key" : "Create and copy key")
        .setCta()
        .onClick(async () => {
          if (!settings.syncKey) {
            settings.syncKey = newKey();
            await plugin.save();
          }
          try {
            await navigator.clipboard.writeText(settings.syncKey);
            new Notice("Sync key copied.");
          } catch (e) {
            new Notice("Couldn't copy the key. Tap the button again.");
          }
          this.display();
        }));

    text("Highlights folder", "Only this folder is sent to your server.", "folder", "Highlights");
    text("Notes from Claude", "New notes from Claude go here.", "claudeFolder", "From Claude");

    new Setting(containerEl)
      .setName("Sync")
      .setDesc(settings.lastError ||
        (settings.lastSync ? `Last synced ${new Date(settings.lastSync).toLocaleString()}` : "Not synced yet"))
      .addButton((button) => button.setButtonText("Sync now").onClick(async () => {
        await plugin.sync(true);
        this.display();
      }));
  }
}

module.exports = HighlightsPlugin;
