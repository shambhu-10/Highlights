// Paints saved highlights and turns a selection into a new one.
// Reads storage directly; writes go through background.js.

const kind = siteKind(location.hostname);
let url, key, rows = {}, ranges = new Map(); // id -> Range
const painted = new Highlight();
CSS.highlights.set('highlights-ext', painted);

// After the extension reloads, updates or is removed, this copy keeps running in open
// tabs but can no longer reach chrome.*. Every entry point checks, and shuts it down.
const off = new AbortController();
const alive = () => !!chrome.runtime?.id || (stop(), false);
function stop() {
  off.abort();
  observer.disconnect();
  painted.clear();
  host.remove();
}

async function load() {
  url = normalizeUrl(location.href);
  key = pageKey(url);
  rows = (await chrome.storage.local.get(key))[key] || {};
  paint();
  // Once per page load: did the highlights saved here come back?
  if (Object.values(rows).some(r => r.quote && !r.deleted)) {
    ping('highlight_restored_on_revisit', { restoration_success: ranges.size > 0, trigger_method: 'none', page_hostname_free: kind });
  }
}

function paint() {
  painted.clear();
  ranges = new Map();
  const live = Object.values(rows).filter(r => r.quote && !r.deleted);
  if (!live.length) return;
  const index = textIndex(document.body || document.documentElement);
  for (const r of live) {
    const start = locate(index.text, r.quote, r.prefix, r.suffix);
    if (start < 0) continue; // the page changed; the highlight still lives in the library
    const range = toRange(index, start, start + r.quote.length);
    painted.add(range);
    ranges.set(r.id, range);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[key]) {
    rows = changes[key].newValue || {};
    paint();
  }
});

// Late-loading content and single-page-app navigation.
let pending;
const observer = new MutationObserver(() => {
  pending ||= setTimeout(() => {
    pending = null;
    if (!alive()) return;
    normalizeUrl(location.href) === url ? paint() : load();
  }, 500);
});
observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });

// --- UI, in a closed shadow root so page styles can't reach it ---

const host = document.createElementNS('http://www.w3.org/1999/xhtml', 'highlights-ext'); // HTML even in SVG/XML pages
host.style.cssText = 'position:absolute;top:0;left:0;z-index:2147483647';
const ui = host.attachShadow({ mode: 'closed' });
ui.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; font: 13px/1.4 -apple-system, system-ui, sans-serif; }
  [hidden] { display: none !important; }
  #btn { position: absolute; border: 0; border-radius: 999px; padding: 5px 11px; cursor: pointer;
         background: #1d1d1b; color: #fffefa; box-shadow: 0 2px 8px rgba(0,0,0,.25); }
  #pop { position: absolute; width: 280px; padding: 8px; border-radius: 8px; background: #fffefa;
         color: #1d1d1b; border: 1px solid #e3e0d8; box-shadow: 0 6px 24px rgba(0,0,0,.18); }
  textarea { display: block; width: 100%; min-height: 56px; border: 0; outline: 0; resize: none;
             background: transparent; color: inherit; }
  #del { border: 0; background: none; padding: 0; color: #8a877f; cursor: pointer; }
  #del:hover { color: #b3261e; }
</style>
<button id="btn" title="${SHORTCUT}" hidden="">Highlight</button>
<div id="pop" hidden=""><textarea placeholder="Note  (#tags work)"></textarea><button id="del">Delete</button></div>`;
const [btn, pop, note, del] = ['#btn', '#pop', 'textarea', '#del'].map(s => ui.querySelector(s));
document.querySelector('highlights-ext')?.remove(); // left by a copy from before the extension reloaded
document.documentElement.append(host);
// Keep page keyboard shortcuts from firing while typing a note.
for (const t of ['keydown', 'keyup', 'keypress']) host.addEventListener(t, e => e.stopPropagation());

// Position at viewport point (x, y), kept on screen.
function place(el, x, y) {
  el.hidden = false;
  const maxX = document.documentElement.clientWidth - el.offsetWidth - 8;
  el.style.left = `${Math.max(8, Math.min(x, maxX)) + scrollX}px`;
  el.style.top = `${y + scrollY}px`;
}

// trigger_method: keyboard_shortcut | context_menu (from background), or page_button (the floating button).
async function create(trigger_method) {
  btn.hidden = true;
  const props = { trigger_method, page_hostname_free: kind };
  const sel = getSelection();
  const d = !sel.isCollapsed && describe(sel.getRangeAt(0));
  if (!d) {
    send('funnel', { step: 'attempt', props }).catch(() => {});
    ping('highlight_failed', { ...props, failure_reason: sel.isCollapsed ? 'no_selection' : 'unknown_error' });
    return;
  }
  send('funnel', { step: 'attempt', props }).catch(() => {});
  sel.removeAllRanges();
  try {
    const id = await send('save', { row: { url, title: document.title, ...d, note: '' } });
    send('funnel', { step: 'persist', props: { ...props, url, id } }).catch(() => {});
  } catch (e) {
    console.error(e);
    ping('highlight_failed', { ...props, failure_reason: 'unknown_error' });
  }
}

let editing; // the row whose note is open
function openNote(id, x, y) {
  editing = rows[id];
  note.value = editing.note || '';
  place(pop, x, y + 10);
  note.focus();
}

function closeNote() {
  if (!editing) return;
  const value = note.value.trim();
  if (value !== (editing.note || '')) {
    send('save', { row: { ...editing, note: value } }).catch(console.error);
    if (value) {
      const tags = tagCount(value);
      ping('note_added', { note_length_bucket: lenBucket(value.length), tag_count: tags, page_hostname_free: kind });
      if (tags) ping('tag_used', { tag_count: tags, tag_source: 'highlight_note', page_hostname_free: kind });
    }
  }
  editing = null;
  pop.hidden = true;
}

function hitTest(x, y) {
  const p = document.caretRangeFromPoint(x, y);
  if (p) for (const [id, r] of ranges) if (r.isPointInRange(p.startContainer, p.startOffset)) return id;
}

btn.addEventListener('mousedown', e => e.preventDefault()); // keep the selection
btn.addEventListener('click', () => create('page_button'));
del.addEventListener('click', () => {
  send('remove', { row: editing }).catch(console.error);
  editing = null;
  pop.hidden = true;
});
note.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); closeNote(); }
  if (e.key === 'Escape') { note.value = editing.note || ''; closeNote(); }
});

const listen = (type, fn) => document.addEventListener(type, e => alive() && fn(e), { signal: off.signal });

listen('mousedown', e => {
  if (e.composedPath().includes(host)) return;
  closeNote();
  btn.hidden = true;
});

listen('mouseup', e => {
  if (e.composedPath().includes(host)) return;
  setTimeout(() => { // let the selection settle
    const sel = getSelection();
    if (!sel.isCollapsed && sel.toString().trim()) {
      const rects = sel.getRangeAt(0).getClientRects();
      const last = rects[rects.length - 1];
      if (last) place(btn, last.right + 4, last.bottom + 4);
      return;
    }
    const id = hitTest(e.clientX, e.clientY);
    if (id) openNote(id, e.clientX, e.clientY);
  });
});

chrome.runtime.onMessage.addListener(msg => { if (msg.type === 'highlight') create(msg.trigger_method); });

load();
