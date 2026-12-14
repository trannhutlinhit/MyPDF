/* Chuẩn bị / hoàn tất bản phát hành GitHub cho electron-builder.
 * Dùng trong GitHub Actions (cần GH_TOKEN, GITHUB_REPOSITORY, GITHUB_SHA).
 *   node scripts/github-release.js prepare  → tạo bản nháp (draft) với tag vX.Y.Z nếu chưa có
 *   node scripts/github-release.js publish  → công bố bản nháp sau khi đã tải tệp lên
 * Tạo sẵn bản phát hành giúp tránh lỗi khi electron-builder tải nhiều tệp song song. */
const { version } = require('../package.json');
const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN;
const repo = process.env.GITHUB_REPOSITORY || 'trannhutlinhit/MyPDF';
const tag = 'v' + version;
const api = (path, opts = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, {
  ...opts,
  headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', ...(opts.headers || {}) },
});

async function findRelease() {
  for (let page = 1; page <= 10; page++) {
    const r = await api(`/releases?per_page=100&page=${page}`);
    if (!r.ok) throw new Error(`GitHub API ${r.status}: ${await r.text()}`);
    const list = await r.json();
    const hit = list.find((x) => x.tag_name === tag);
    if (hit || list.length < 100) return hit || null;
  }
  return null;
}

(async () => {
  if (!token) { console.log('Không có GH_TOKEN – bỏ qua.'); return; }
  const cmd = process.argv[2];
  let rel = await findRelease();
  if (cmd === 'prepare') {
    if (rel) { console.log(`Đã có bản phát hành ${tag} (draft=${rel.draft}).`); return; }
    const r = await api('/releases', {
      method: 'POST',
      body: JSON.stringify({
        tag_name: tag,
        target_commitish: process.env.GITHUB_SHA || undefined,
        name: `MyPDF ${version}`,
        body: `Bản cài đặt Windows: tải **MyPDF-Setup-${version}.exe** bên dưới.\n\nMáy đã cài MyPDF sẽ tự cập nhật lên phiên bản này khi mở ứng dụng.`,
        draft: true,
      }),
    });
    if (!r.ok) throw new Error(`Không tạo được bản phát hành: ${r.status} ${await r.text()}`);
    console.log(`Đã tạo bản nháp ${tag}.`);
  } else if (cmd === 'publish') {
    if (!rel) throw new Error(`Không tìm thấy bản phát hành ${tag}`);
    if (!rel.draft) { console.log(`${tag} đã được công bố.`); return; }
    const r = await api(`/releases/${rel.id}`, { method: 'PATCH', body: JSON.stringify({ draft: false, make_latest: 'true' }) });
    if (!r.ok) throw new Error(`Không công bố được: ${r.status} ${await r.text()}`);
    console.log(`Đã công bố ${tag}.`);
  } else {
    throw new Error('Dùng: prepare | publish');
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
