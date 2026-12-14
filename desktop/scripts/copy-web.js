/* Sao chép ứng dụng web (thư mục gốc repo) vào desktop/app để đóng gói. */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.resolve(__dirname, '..', 'app');
const ITEMS = ['index.html', 'manifest.webmanifest', 'css', 'js', 'vendor', 'icons'];
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const it of ITEMS) fs.cpSync(path.join(ROOT, it), path.join(OUT, it), { recursive: true });
console.log('Đã chép ứng dụng web vào', OUT);
