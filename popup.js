const $ = id => document.getElementById(id);
const fail = e => { $('error').textContent = e.message; $('error').hidden = false; };

const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (/^https?:/.test(tab?.url || '')) {
  const url = normalizeUrl(tab.url);
  const key = pageKey(url);
  const live = Object.values((await chrome.storage.local.get(key))[key] || {}).filter(r => !r.deleted);
  const n = live.filter(r => r.quote).length;
  $('count').textContent = n ? `${n} highlight${n > 1 ? 's' : ''} on this page` : `Select text on the page, then Highlight (or ${SHORTCUT}).`;
  let pageNote = live.find(r => !r.quote)
    || { id: crypto.randomUUID(), url, title: tab.title, quote: null, created_at: new Date().toISOString() };
  $('note').value = pageNote.note || '';
  let sent = pageNote.note || '';
  $('note').oninput = () => {
    const note = $('note').value;
    pageNote = { ...pageNote, note, deleted: !note.trim() };
    send('save', { row: pageNote }).catch(fail);
  };
  // One event per finished note, not per keystroke.
  const report = () => {
    const note = $('note').value.trim();
    if (!note || note === sent) return;
    sent = note;
    const props = { tag_count: tagCount(note), page_hostname_free: siteKind(new URL(url).hostname) };
    ping('page_note_added', { note_length_bucket: lenBucket(note.length), ...props });
    if (props.tag_count) ping('tag_used', { ...props, tag_source: 'page_note' });
  };
  $('note').onchange = report;
  addEventListener('pagehide', report);
  $('note').focus();
} else {
  $('count').textContent = 'Highlights works on web pages.';
  $('note').hidden = true;
}

$('library').onclick = () => chrome.tabs.create({ url: 'library.html#popup' });

const s = await send('session');
$('account').hidden = !!s && !s.expired;
$('account').textContent = s?.expired ? 'Sign in again' : 'Sign in to sync';
$('account').onclick = () => send('signIn', { surface: 'settings_page' }).then(() => window.close(), fail);
