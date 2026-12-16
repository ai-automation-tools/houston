// The terminal panel: one xterm.js instance per shell session in main.

import { Terminal } from './vendor/xterm/lib/xterm.mjs';
import { FitAddon } from './vendor/addon-fit/lib/addon-fit.mjs';
import { SearchAddon } from './vendor/addon-search/lib/addon-search.mjs';
import { findLinks } from './shared/links.js';
import { SHARE_TERMINAL, UNSHARE_TERMINAL, appKey, pasteLabel, pasteLines } from './shared/menu.js';
import { TERM_DEFAULTS, termOptions } from './shared/prefs.js';
import { TERM_NAME_MAX, termName } from './shared/termname.js';

const THEME = {
  background: '#0b0d10', foreground: '#e4e4e7', cursor: '#38bdf8', selectionBackground: '#38bdf855',
  black: '#18181b', red: '#f87171', green: '#34d399', yellow: '#fbbf24', blue: '#60a5fa', magenta: '#c084fc', cyan: '#22d3ee', white: '#e4e4e7',
  brightBlack: '#52525b', brightRed: '#fca5a5', brightGreen: '#6ee7b7', brightYellow: '#fde68a', brightBlue: '#93c5fd', brightMagenta: '#d8b4fe', brightCyan: '#67e8f9', brightWhite: '#fafafa',
};

/** Find-bar highlights: every match, the current one brighter, both marked in the scrollbar. */
const FIND_DECOR = {
  matchBackground: '#fbbf2455', matchOverviewRuler: '#fbbf24',
  activeMatchBackground: '#38bdf8aa', activeMatchColorOverviewRuler: '#38bdf8',
};

/** @typedef {{ id: number, term: Terminal, fit: FitAddon, search: SearchAddon, pane: HTMLElement, tab: HTMLElement, exited: boolean, powershell: boolean, ws: string }} Session */

export class TerminalPanel {
  /**
   * @param {{ host: HTMLElement, tabs: HTMLElement, api: any, openLink: (url: string) => void, prefs?: import('./shared/prefs.js').TermPrefs, windowsPty?: { backend: 'conpty', buildNumber: number } | null }} opts
   *   prefs: Settings › Terminal as the window started; setPrefs() takes a change.
   *   windowsPty: app:info's, on Windows (shared/shells.js conptyInfo)
   */
  constructor({ host, tabs, api, openLink, prefs, windowsPty }) {
    this.host = host;
    this.windowsPty = windowsPty ?? null;
    /** @type {import('./shared/prefs.js').TermPrefs} */
    this.prefs = { ...TERM_DEFAULTS, ...prefs };
    /** What Windows says: fewer animations, a screen reader running (setEnv). @type {{ reducedMotion?: boolean, screenReader?: boolean }} */
    this.env = {};
    this.openLink = openLink;
    this.tabsEl = tabs;
    this.api = api;
    /** @type {Map<number, Session>} */
    this.sessions = new Map();
    /** @type {number | null} */
    this.activeId = null;
    /** The workspace whose terminals show; the others keep running, hidden. */
    this.ws = '';
    /** Gets the active terminal's match count while the find bar searches it. @type {((r: { resultIndex: number, resultCount: number }) => void) | null} */
    this.onFindResults = null;
    /** Changes what's typed before it reaches the shell: the remote key row's latched Ctrl. @type {((data: string) => string) | null} */
    this.inputFilter = null;

    api.term.onData((/** @type {number} */ id, /** @type {string} */ data) => this.sessions.get(id)?.term.write(data));
    api.term.onExit((/** @type {number} */ id, /** @type {number} */ code, /** @type {string | undefined} */ reason) => {
      const s = this.sessions.get(id);
      if (!s) return;
      s.exited = true;
      s.tab.classList.add('exited');
      // A contained session ends with the Core's reason (stopped, exit 0, timeout) instead of a code.
      s.term.write(`\r\n\x1b[90m[${reason || `process exited with code ${code}`}]\x1b[0m\r\n`);
    });

    new ResizeObserver(() => this.fitActive()).observe(host);
  }

  /** @param {string} [cwd] @param {string} [shell] profile id from app:info's shells; the default when left out */
  async open(cwd, shell) {
    const { term, fit, search, pane } = this.mount();
    const info = await this.api.term.create({ cwd, shell, cols: term.cols, rows: term.rows });
    return this.wire(info, term, fit, search, pane);
  }

  /**
   * A session main opened itself (a terminal_run run), or one the remote window finds running on the
   * PC: give it a tab, sized to the panel, with what it printed lately.
   * @param {{ id: number, cwd: string, shell: string, powershell: boolean, ws: string, run?: boolean }} info
   * @param {string} [backlog]
   */
  attach(info, backlog) {
    const { term, fit, search, pane } = this.mount();
    this.api.term.resize(info.id, term.cols, term.rows);
    if (!backlog) return this.wire(info, term, fit, search, pane);
    // Replayed output holds the shell's old queries (Device Attributes, cursor position), which xterm
    // answers as typed input: wire the session to the PTY only once the replay is parsed.
    return new Promise((resolve) => { term.write(backlog, () => resolve(this.wire(info, term, fit, search, pane))); });
  }

  mount() {
    const term = new Terminal({
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      ...termOptions(this.prefs, this.env),
      // The search addon's match highlights and count use registerDecoration, still a proposed API in xterm 6.
      allowProposedApi: true,
      // ConPTY reflows the cursor's line too when the width changes; xterm must match, or a
      // narrowed prompt is cut short and typing after a resize lands in the wrong place.
      ...(this.windowsPty && { windowsPty: this.windowsPty, reflowCursorLine: true }),
      theme: THEME,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    term.registerLinkProvider({ provideLinks: (y, done) => done(lineLinks(term, y, this.openLink)) });

    const pane = document.createElement('div');
    pane.className = 'term-pane';
    this.host.append(pane);
    term.open(pane);
    fit.fit();
    return { term, fit, search, pane };
  }

  /**
   * @param {{ id: number, cwd: string, shell: string, powershell?: boolean, ws?: string, run?: boolean, agent?: string }} info
   *   agent: a contained session the Core runs, titled with its identity
   * @param {Terminal} term @param {FitAddon} fit @param {SearchAddon} search @param {HTMLElement} pane
   */
  wire(info, term, fit, search, pane) {
    const id = /** @type {number} */ (info.id);
    search.onDidChangeResults((r) => { if (id === this.activeId) this.onFindResults?.(r); });

    const tab = document.createElement('div');
    tab.className = `term-tab${info.run ? ' run' : ''}${info.agent ? ' agent' : ''}`;
    tab.setAttribute('role', 'tab');
    // A run's × is its Cancel while it runs; an agent's stops its session.
    tab.title = info.run ? `Run in ${info.cwd}. Closing it while it runs cancels it.`
      : info.agent ? `${info.agent}, contained, in ${info.cwd}. Closing it stops the session.` : info.cwd;
    tab.innerHTML = '<span class="title"></span><button class="close" aria-label="Close terminal">×</button>';
    const titleEl = /** @type {HTMLElement} */ (tab.querySelector('.title'));
    // The shell's own title, and the name typed in place of it ('' shows the shell's).
    let shellTitle = `${info.run ? 'run' : info.agent ? `🛡 ${info.agent}` : info.shell} · ${shortDir(info.cwd)}`;
    let named = '';
    const show = () => { titleEl.textContent = named || shellTitle; };
    show();
    const rename = () => {
      if (tab.querySelector('.term-name-edit')) return;
      const box = document.createElement('input');
      box.className = 'term-name-edit';
      box.value = named || shellTitle;
      box.maxLength = TERM_NAME_MAX * 2;
      box.setAttribute('aria-label', "Terminal name; Enter saves, Esc cancels, empty goes back to the shell's title");
      titleEl.hidden = true;
      titleEl.after(box);
      box.focus();
      box.select();
      let done = false;
      const finish = (/** @type {boolean} */ save) => {
        if (done) return;
        done = true;
        if (save && box.value !== (named || shellTitle)) named = termName(box.value);
        box.remove();
        titleEl.hidden = false;
        show();
        if (id === this.activeId) term.focus();
      };
      box.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); if (e.isComposing || e.keyCode === 229) return; finish(true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      });
      box.addEventListener('blur', () => finish(true));
    };
    tab.addEventListener('click', (e) => {
      const target = /** @type {HTMLElement} */ (e.target);
      if (target.closest('.close')) this.close(id);
      else if (!target.closest('.term-name-edit')) this.activate(id);
    });
    tab.addEventListener('dblclick', (e) => { if (!(/** @type {HTMLElement} */ (e.target).closest('.close, .term-name-edit'))) rename(); });
    // The user's own terminals stay out of list_terminals and terminal_read until shared here (HOU-SEC-002).
    // A run is readable anyway and a contained session never is, so neither gets the item.
    let shared = false;
    const baseTitle = tab.title;
    const showShared = () => {
      tab.classList.toggle('shared', shared);
      tab.title = shared ? `${baseTitle}\nShared with agents: MCP clients can read its output` : baseTitle;
    };
    tab.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      const share = info.run || info.agent ? [] : [{ id: 'share', label: shared ? UNSHARE_TERMINAL : SHARE_TERMINAL }];
      const picked = await this.api.menu([{ id: 'rename', label: 'Rename…' }, ...(named ? [{ id: 'unname', label: "Use the shell's title" }] : []), ...share, { id: 'close', label: 'Close' }]);
      if (picked === 'rename') rename();
      if (picked === 'unname') { named = ''; show(); }
      if (picked === 'share') { shared = await this.api.term.share(id, !shared); showShared(); }
      if (picked === 'close') this.close(id);
    });
    this.tabsEl.append(tab);

    term.onData((data) => this.api.term.write(id, this.inputFilter ? this.inputFilter(data) : data));
    term.onResize(({ cols, rows }) => this.api.term.resize(id, cols, rows));
    // A run keeps its "run" label and an agent its identity; PowerShell or the CLI would retitle them.
    if (!info.run && !info.agent) {
      term.onTitleChange((title) => {
        shellTitle = title.split(/[\\/]/).pop() || title;
        show();
      });
    }
    // xterm's own paste, as Windows Terminal does: line breaks become Enter, and the text is
    // wrapped as a bracketed paste when the shell asked for that. Written raw, a line feed
    // reached PSReadLine as Ctrl+Enter (insert a line above), so lines came out reversed.
    const paste = (/** @type {string} */ text) => term.paste(text);
    // Each line but the last runs as its own command, so with Settings › Terminal's
    // "Ask before pasting more than one line" a menu shows what would go in first.
    const pasteOrAsk = async (/** @type {string} */ text) => {
      if (!text) return;
      if (this.prefs.termConfirmPaste && pasteLines(text) > 1) {
        const label = pasteLabel(text);
        if (label && (await this.api.menu([{ id: 'paste', label }])) === 'paste') paste(text);
      } else paste(text);
      term.focus();
    };
    // The app menu's own shortcuts (Ctrl+`, Stop All…) pass through to it untouched.
    term.attachCustomKeyEventHandler((e) => !appKey(e) && clipboardKeys(e, term, pasteOrAsk));
    term.onSelectionChange(() => {
      if (this.prefs.termCopyOnSelect && term.hasSelection()) navigator.clipboard.writeText(term.getSelection()).catch(() => {});
    });
    // Right-click copies the selection if there is one. With none, Settings › Terminal says
    // whether it shows a menu that names what would go in (the default, so a stray click
    // can't run what the clipboard holds), pastes (asking first before several lines if
    // that's on) or pastes without asking. Shift+right-click always shows the menu.
    pane.addEventListener('contextmenu', async (e) => {
      e.preventDefault();
      if (term.hasSelection()) {
        navigator.clipboard.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        term.focus();
        return;
      }
      const text = await navigator.clipboard.readText().catch(() => '');
      if (this.prefs.termRightClick !== 'menu' && !e.shiftKey) {
        if (this.prefs.termRightClick === 'paste-now') {
          if (text) paste(text);
          term.focus();
        } else pasteOrAsk(text);
        return;
      }
      const label = pasteLabel(text);
      const picked = await this.api.menu([
        ...(label ? [{ id: 'paste', label }] : []),
        { id: 'select-all', label: 'Select all' },
        { id: 'clear', label: 'Clear' },
      ]);
      if (picked === 'paste') paste(text);
      if (picked === 'select-all') term.selectAll();
      if (picked === 'clear') term.clear();
      term.focus();
    });

    this.sessions.set(id, { id, term, fit, search, pane, tab, exited: false, powershell: Boolean(info.powershell), ws: String(info.ws || '') });
    this.activate(id);
    return id;
  }

  /**
   * Settings › Terminal changed: every open terminal takes it now, new ones when they open.
   * @param {import('./shared/prefs.js').TermPrefs} prefs
   */
  setPrefs(prefs) {
    this.prefs = { ...TERM_DEFAULTS, ...prefs };
    this.applyOptions();
    this.fitActive();
  }

  /**
   * Windows changed: fewer animations, or a screen reader started or stopped (HOU-UX-015).
   * @param {{ reducedMotion?: boolean, screenReader?: boolean }} patch
   */
  setEnv(patch) {
    this.env = { ...this.env, ...patch };
    this.applyOptions();
  }

  applyOptions() {
    for (const s of this.sessions.values()) Object.assign(s.term.options, termOptions(this.prefs, this.env));
  }

  /** @param {number | null} id null shows none */
  activate(id) {
    for (const s of this.sessions.values()) {
      const on = s.id === id;
      s.pane.hidden = !on;
      s.tab.hidden = s.ws !== this.ws;
      s.tab.classList.toggle('active', on);
      s.tab.setAttribute('aria-selected', String(on));
    }
    this.activeId = id;
    this.api.term.setActive(id);
    this.fitActive();
    if (id !== null) this.sessions.get(id)?.term.focus();
  }

  /** Show one workspace's terminals and hide the rest, which keep running. @param {string} ws */
  showWorkspace(ws) {
    this.ws = ws;
    this.activate(this.lastId());
  }

  /** The newest terminal in the showing workspace. */
  lastId() {
    return [...this.sessions.values()].filter((s) => s.ws === this.ws).pop()?.id ?? null;
  }

  /** @param {number} id */
  close(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    // Always, so main drops the session's output buffer even when the shell has exited.
    this.api.term.kill(id);
    s.term.dispose();
    s.pane.remove();
    s.tab.remove();
    this.sessions.delete(id);
    if (this.activeId === id) this.activate(this.lastId());
  }

  /** Close every terminal of a workspace, as its tab's × does. @param {string} ws */
  closeWorkspace(ws) {
    for (const s of [...this.sessions.values()]) if (s.ws === ws) this.close(s.id);
  }

  fitActive() {
    const s = this.activeId !== null ? this.sessions.get(this.activeId) : null;
    if (!s || !s.pane.offsetWidth) return;
    try { s.fit.fit(); } catch { /* hidden panel */ }
  }

  /**
   * Search the active terminal's output and scrollback, highlighting every match.
   * @param {string} text @param {boolean} forward @param {boolean} fresh true as the text changes, false to step
   * @returns {boolean} false when there's no terminal to search
   */
  find(text, forward, fresh) {
    const s = this.activeId !== null ? this.sessions.get(this.activeId) : null;
    if (!s) return false;
    const opts = { decorations: FIND_DECOR, incremental: fresh && forward };
    if (forward) s.search.findNext(text, opts);
    else s.search.findPrevious(text, opts);
    return true;
  }

  /** Drop every terminal's find highlights. */
  clearFind() {
    for (const s of this.sessions.values()) s.search.clearDecorations();
  }

  /** Whether keyboard focus is in a terminal, so Ctrl+F searches it rather than the page. */
  hasFocus() {
    return this.activeId !== null && this.host.contains(document.activeElement);
  }

  /**
   * Type a key from the remote key row into the active terminal, in its cursor-key mode.
   * @param {(appCursor: boolean) => string} bytes
   */
  sendKey(bytes) {
    const s = this.activeId !== null ? this.sessions.get(this.activeId) : null;
    if (!s) return;
    const data = bytes(Boolean(s.term.modes?.applicationCursorKeysMode));
    if (data) this.api.term.write(this.activeId, data);
  }

  focus() {
    const s = this.activeId !== null ? this.sessions.get(this.activeId) : null;
    s?.term.focus();
  }

  /** The showing workspace's terminals, for the command palette: id, tab title, starting folder. */
  list() {
    return [...this.sessions.values()].filter((s) => s.ws === this.ws).map((s) => ({
      id: s.id,
      title: /** @type {HTMLElement} */ (s.tab.querySelector('.title')).textContent || '',
      cwd: s.tab.title,
    }));
  }

  /** Terminals in the showing workspace. */
  get size() { return [...this.sessions.values()].filter((s) => s.ws === this.ws).length; }
}

/**
 * The web addresses on buffer line y (1-based) as xterm links that open a tab on click.
 * Reads the line cell by cell so a wide character before a link doesn't shift its columns.
 * ponytail: one row only, so a URL wrapped onto the next row links its first part.
 * @param {Terminal} term
 * @param {number} y
 * @param {(url: string) => void} open
 */
function lineLinks(term, y, open) {
  const line = term.buffer.active.getLine(y - 1);
  if (!line) return undefined;
  let text = '';
  /** @type {number[]} */
  const col = [];
  for (let x = 0; x < line.length; x++) {
    const cell = line.getCell(x);
    if (!cell || !cell.getWidth()) continue;
    const chars = cell.getChars() || ' ';
    text += chars;
    for (let i = 0; i < chars.length; i++) col.push(x + 1);
  }
  const links = findLinks(text).map((l) => ({
    range: { start: { x: col[l.start], y }, end: { x: col[l.start + l.text.length - 1], y } },
    text: l.text,
    activate: () => open(l.url),
  }));
  return links.length ? links : undefined;
}

/** @param {string} dir */
function shortDir(dir) {
  const parts = dir.split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join('/') || dir;
}

/**
 * Ctrl+C copies when there's a selection (otherwise it's an interrupt), Ctrl+V and
 * Ctrl+Shift+V paste. Returning false stops xterm handling the key.
 * @param {KeyboardEvent} e
 * @param {Terminal} term
 * @param {(text: string) => void} paste
 */
function clipboardKeys(e, term, paste) {
  if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true;
  const key = e.key.toLowerCase();
  if (key === 'c' && term.hasSelection()) {
    navigator.clipboard.writeText(term.getSelection()).catch(() => {});
    term.clearSelection();
    return false;
  }
  if (key === 'v') {
    e.preventDefault();
    navigator.clipboard.readText().then(paste).catch(() => {});
    return false;
  }
  return true;
}
