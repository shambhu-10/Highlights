const $ = id => document.getElementById(id);
const status = text => { $('status').textContent = text; };
const fail = e => status(e.message);

function h(tag, props, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter(k => k != null && k !== false));
  return el;
}

const time = s => Date.parse(s) || 0;
const date = s => new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const tagsOf = note => (note || '').toLowerCase().match(/#[\p{L}\p{N}_-]+/gu) || [];

let rows = [], shown = [], stale = false;

async function load() {
  rows = (await allRows()).filter(r => !r.deleted);
  render();
}

function matches(r, terms) {
  const hay = `${r.quote || ''} ${r.note || ''} ${r.title || ''} ${r.url}`.toLowerCase();
  return terms.every(t => (t.startsWith('#') ? tagsOf(r.note).includes(t) : hay.includes(t)));
}

// Pages newest first; within a page, the page note first, then highlights in the order they were made.
function grouped(list) {
  return [...Map.groupBy(list, r => r.url)]
    .map(([url, items]) => ({
      url,
      title: items.find(r => r.title)?.title || url,
      latest: Math.max(...items.map(r => time(r.created_at))),
      items: items.sort((a, b) => (a.quote != null) - (b.quote != null) || time(a.created_at) - time(b.created_at)),
    }))
    .sort((a, b) => b.latest - a.latest);
}

// Chrome's text fragments scroll the source page to the quote.
function jumpUrl(r) {
  const enc = s => encodeURIComponent(s).replace(/-/g, '%2D');
  const words = r.quote.trim().split(/\s+/);
  const text = words.length > 10
    ? `${enc(words.slice(0, 4).join(' '))},${enc(words.slice(-4).join(' '))}`
    : enc(words.join(' '));
  return `${r.url}#:~:text=${text}`;
}

function item(r) {
  const note = h('textarea', { className: 'note', rows: 1, value: r.note || '', placeholder: r.quote ? 'Add a note' : 'Page note' });
  note.onchange = () => {
    const value = note.value.trim();
    send('save', { row: { ...r, note: value } }).catch(fail);
    if (!value) return;
    const props = { tag_count: tagCount(value), page_hostname_free: 'library' };
    ping(r.quote ? 'note_added' : 'page_note_added', { note_length_bucket: lenBucket(value.length), ...props });
    if (props.tag_count) ping('tag_used', { ...props, tag_source: r.quote ? 'highlight_note' : 'page_note' });
  };
  const del = h('button', { className: 'del', title: 'Delete', textContent: '×' });
  del.onclick = () => confirm(r.quote ? 'Delete this highlight?' : 'Delete this page note?')
    && send('remove', { row: r }).catch(fail);
  const quote = r.quote && h('a', { className: 'quote', href: jumpUrl(r), target: '_blank' }, r.quote);
  if (quote) {
    // ponytail: counts the click; whether the page then scrolled to the text can't be observed from here.
    quote.onclick = quote.onauxclick = () => ping('jump_to_highlight', {
      jump_source: $('q').value.trim() ? 'search_result' : 'library_result',
      target_type: r.note ? 'highlight_with_note' : 'highlight',
      jump_success: true,
    });
  }
  return h('article', {}, quote, note, del);
}

function render() {
  // Re-rendering would steal focus from a note being typed; catch up on blur.
  if (document.activeElement?.matches('textarea')) { stale = true; return; }
  stale = false;
  const terms = $('q').value.toLowerCase().split(/\s+/).filter(Boolean);
  shown = rows.filter(r => matches(r, terms));
  // ponytail: renders every match at once; window the list if it grows past a few thousand.
  $('list').replaceChildren(...grouped(shown).map(p => h('section', {},
    h('h2', {}, h('a', { href: p.url, target: '_blank' }, p.title)),
    h('p', { className: 'meta' }, `${new URL(p.url).hostname.replace(/^www\./, '')} · ${date(p.latest)}`),
    ...p.items.map(item),
  )));
  $('empty').hidden = shown.length > 0;
  $('empty').textContent = rows.length
    ? 'Nothing matches.'
    : `Nothing here yet. Select text on any page and press ${SHORTCUT}, or click Highlight.`;
}

function download(name, text, type) {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click();
  URL.revokeObjectURL(a.href);
}

function markdown(list) {
  return '# Highlights\n\n' + grouped(list).map(p => [
    `## [${p.title}](${p.url})`,
    ...p.items.map(r => (r.quote ? `> ${r.quote.replace(/\s*\n\s*/g, ' ')}` : '') + (r.note ? `${r.quote ? '\n\n' : ''}${r.note}` : '')),
  ].join('\n\n')).join('\n\n') + '\n';
}

const stamp = () => new Date().toISOString().slice(0, 10);
const exported = (export_format, list, export_scope) =>
  ping('export_initiated', { export_format, export_scope, export_item_count_bucket: itemBucket(list.length) });
$('md').onclick = () => {
  exported('markdown', shown, $('q').value.trim() ? 'filtered_by_search' : 'all');
  download(`highlights-${stamp()}.md`, markdown(shown), 'text/markdown');
};
$('json').onclick = () => {
  exported('json', rows, 'all');
  download(`highlights-${stamp()}.json`, JSON.stringify(rows.map(({ dirty, ...r }) => r), null, 2), 'application/json');
};
$('import').onclick = () => $('file').click();
$('file').onchange = async () => {
  try {
    const n = await send('import', { rows: JSON.parse(await $('file').files[0].text()) });
    status(`Imported ${n}.`);
  } catch (e) { fail(e); }
  $('file').value = '';
};

async function showAccount() {
  const s = await send('session');
  const signIn = h('button', { textContent: s?.expired ? 'Sign in again' : 'Sign in to sync' });
  signIn.onclick = () => send('signIn', { surface: 'library_settings' }).catch(fail);
  const signOut = h('button', { textContent: 'Sign out', title: 'Removes highlights from this browser. They stay in your account.' });
  signOut.onclick = async () => {
    try {
      const { unsynced } = await send('signOut');
      if (unsynced && confirm(`${unsynced} highlight${unsynced > 1 ? 's haven’t' : ' hasn’t'} synced yet and will be lost. Sign out anyway?`)) {
        await send('signOut', { force: true });
      }
    } catch (e) { fail(e); }
  };
  $('account').replaceChildren(...(s ? [s.email, s.expired ? signIn : signOut] : [signIn]));
}

let searchTimer;
$('q').oninput = () => {
  render();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { // once typing pauses, never the text itself
    const q = $('q').value.trim();
    if (!q) return;
    const tag = tagsOf(q).length > 0;
    ping('search_performed', { search_type: tag ? 'tag_search' : 'highlights', result_count_bucket: resultBucket(shown.length), page_hostname_free: 'library' });
    if (tag) ping('tag_used', { tag_count: tagsOf(q).length, tag_source: 'tag_search', page_hostname_free: 'library' });
  }, 1000);
};

// Opt-out for anonymous usage stats; background.js checks it before every event.
const optout = h('input', { type: 'checkbox' });
chrome.storage.local.get('analytics').then(({ analytics }) => { optout.checked = analytics !== false; });
optout.onchange = () => chrome.storage.local.set({ analytics: optout.checked });
$('stats').append(optout, ' Share anonymous usage stats');
document.addEventListener('focusout', () => setTimeout(() => stale && render()));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (Object.keys(changes).some(k => k.startsWith('p:'))) load();
  if (changes.auth) showAccount();
});

ping('library_opened', { open_surface: 'extension_popup', library_context: 'all_highlights', page_hostname_free: 'library' });
load();
showAccount();
send('sync').catch(fail);
