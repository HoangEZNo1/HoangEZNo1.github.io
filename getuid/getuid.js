'use strict';

// Optional HTTPS resolver. POST JSON { url }; return JSON { uid: "123456789" }.
// Enable CORS for the site's origin. Keep any provider credentials on the server.
const RESOLVER_ENDPOINT = '';
const PARALLEL_LIMIT = 5;
const FACEBOOK_HOSTS = new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com']);
const NUMERIC_ID = /^[1-9]\d*$/;
const HANDLE = /^[a-z\d][a-z\d._-]*$/i;
const RESERVED = new Set(['share', 'watch', 'reel', 'photo', 'permalink', 'login', 'help', 'marketplace', 'events']);

function parseEntry(input) {
  if (NUMERIC_ID.test(input)) return { uid: input };

  const handle = input.replace(/^@/, '');
  let url;
  if (HANDLE.test(handle) && !FACEBOOK_HOSTS.has(handle.toLowerCase())) {
    url = new URL('https://www.facebook.com/' + handle);
  } else {
    try {
      url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
    } catch {
      return null;
    }
  }

  if (!FACEBOOK_HOSTS.has(url.hostname) || url.username || url.password || url.port) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const first = parts[0]?.toLowerCase();
  if (!first) return null;

  if (first === 'profile.php' && parts.length === 1) {
    const id = url.searchParams.get('id');
    return id && NUMERIC_ID.test(id) ? { uid: id } : null;
  }
  if (first === 'groups' && parts.length === 2 && HANDLE.test(parts[1])) {
    if (NUMERIC_ID.test(parts[1])) return { uid: parts[1] };
  } else if (parts.length === 1 && first !== 'groups' && !RESERVED.has(first) && HANDLE.test(parts[0])) {
    if (NUMERIC_ID.test(parts[0])) return { uid: parts[0] };
  } else {
    return null;
  }

  return { url: 'https://www.facebook.com/' + parts.join('/') };
}

async function resolveEntry(input) {
  const entry = parseEntry(input);
  if (!entry) return { status: 'Tên hoặc link Facebook không hợp lệ.' };
  if (entry.uid) return { uid: entry.uid, status: 'ID có sẵn trong đầu vào' };
  if (!RESOLVER_ENDPOINT) return { status: 'Chưa kết nối API tra cứu username.' };

  try {
    const response = await fetch(RESOLVER_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: entry.url }),
      signal: AbortSignal.timeout(12000)
    });
    if (response.status === 404) return { status: 'Không tìm thấy UID.' };
    if (!response.ok) return { status: 'API trả lỗi (' + response.status + ').' };
    const { uid } = await response.json();
    if (typeof uid === 'string' && NUMERIC_ID.test(uid)) return { uid, status: 'Đã tra cứu' };
    return { status: 'API không trả về UID hợp lệ.' };
  } catch (error) {
    return { status: error.name === 'TimeoutError' ? 'Tra cứu quá thời gian chờ.' : 'Không kết nối được API tra cứu.' };
  }
}

const form = document.getElementById('lookup');
const entries = document.getElementById('entries');
const results = document.getElementById('results');
const progress = document.getElementById('progress');
const failed = document.getElementById('failed');
const copy = document.getElementById('copy');
const copyStatus = document.getElementById('copy-status');
const extracted = document.getElementById('extracted');
const copyFailed = document.getElementById('copy-failed');
let uids = [];
let failedInputs = [];

if (RESOLVER_ENDPOINT) {
  document.getElementById('lookup-note').textContent =
    'Link chứa ID số được xử lý trong trình duyệt. Các username và link còn lại được gửi tới API tra cứu.';
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const lines = entries.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) {
    entries.focus();
    return;
  }

  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  copy.disabled = true;
  copyFailed.disabled = true;
  copyStatus.textContent = '';
  uids = [];
  failedInputs = [];
  let next = 0;
  let done = 0;
  let failures = 0;
  progress.textContent = '0/' + lines.length + ' đã xử lý';
  failed.textContent = 'Failed URLs: 0';
  extracted.textContent = 'UID đã lấy: 0';

  const rows = lines.map(input => {
    const row = document.createElement('tr');
    row.insertCell().textContent = input;
    row.insertCell().textContent = '—';
    row.insertCell().textContent = 'Đang chờ';
    return row;
  });
  results.replaceChildren(...rows);

  async function worker() {
    while (next < lines.length) {
      const index = next++;
      const { uid, status } = await resolveEntry(lines[index]);
      rows[index].cells[1].textContent = uid ?? '—';
      rows[index].cells[2].textContent = status;
      if (uid) uids[index] = uid;
      else {
        failures++;
        failedInputs[index] = lines[index];
      }
      progress.textContent = ++done + '/' + lines.length + ' đã xử lý';
      failed.textContent = 'Failed URLs: ' + failures;
      extracted.textContent = 'UID đã lấy: ' + (done - failures);
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(PARALLEL_LIMIT, lines.length) }, worker));
  } finally {
    submit.disabled = false;
    copy.disabled = !uids.some(Boolean);
    copyFailed.disabled = !failedInputs.some(Boolean);
  }
});

async function copyLines(lines, label) {
  try {
    const items = lines.filter(Boolean);
    await navigator.clipboard.writeText(items.join('\n'));
    copyStatus.textContent = 'Đã sao chép ' + items.length + ' ' + label + '.';
  } catch {
    copyStatus.textContent = 'Không thể sao chép. Bạn có thể chọn nội dung trong bảng.';
  }
}

copy.addEventListener('click', () => copyLines(uids, 'UID'));
copyFailed.addEventListener('click', () => copyLines(failedInputs, 'dòng lỗi'));
