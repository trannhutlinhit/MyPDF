/* MyPDF – ứng dụng máy tính (Electron) với tự động cập nhật qua GitHub Releases. */
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, screen, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');

const APP_ID = 'io.github.trannhutlinhit.mypdf';
// Windows: gắn đúng icon & nhóm cửa sổ trên taskbar với shortcut đã cài
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

let win = null;
let pendingFile = null;
let updateReady = null;

// Chỉ cho phép một cửa sổ: mở thêm tệp PDF sẽ đưa vào cửa sổ đang chạy.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const f = pdfFromArgs(argv);
    if (f) sendFile(f);
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}

function pdfFromArgs(argv) {
  return argv.slice(1).find((a) => /\.pdf$/i.test(a) && fs.existsSync(a)) || null;
}

let loaded = false;
function sendFile(file) {
  if (!win || !loaded) { pendingFile = file; return; }
  try {
    const data = fs.readFileSync(file);
    win.webContents.send('open-file', { name: path.basename(file), data });
  } catch (e) {
    dialog.showErrorBox('MyPDF', `Không mở được tệp:\n${file}\n\n${e.message}`);
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 760,
    minHeight: 500,
    title: 'MyPDF',
    icon: path.join(__dirname, 'app', 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: '#f4f5f7',
    autoHideMenuBar: true,
    show: false, // hiện cửa sổ khi đã phóng to toàn màn hình (tránh nháy kích thước nhỏ)
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true, // trình xem PDF của Chromium dùng cho chức năng In
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null);
  // Mở app ở chế độ phóng to toàn màn hình làm việc để thấy đủ nội dung, ít phải cuộn
  const showMax = () => {
    if (!win || win.isDestroyed() || win.isVisible()) return;
    win.maximize();
    win.show();
    // một số hệ thống không cho phóng to → đặt cửa sổ phủ kín vùng làm việc của màn hình
    setTimeout(() => {
      if (win && !win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) {
        win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
      }
    }, 300);
  };
  win.once('ready-to-show', showMax);
  setTimeout(showMax, 4000); // phòng khi sự kiện ready-to-show không đến
  win.loadFile(path.join(__dirname, 'app', 'index.html'));

  // Liên kết ngoài mở bằng trình duyệt mặc định
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); }
  });
  // Phím tắt công cụ dành cho nhà phát triển
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
  // Trang báo còn chú thích chưa lưu (beforeunload): Electron không tự hỏi người dùng,
  // nên phải hiện hộp thoại ở đây – nếu không, bấm X sẽ không đóng được cửa sổ.
  win.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Thoát không lưu', 'Ở lại'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
      title: 'MyPDF',
      message: 'Bạn có chú thích chưa lưu.',
      detail: 'Nếu thoát bây giờ, các chú thích chưa lưu sẽ bị mất. Chọn "Ở lại" rồi bấm "Lưu PDF" để giữ lại.',
    });
    if (choice === 0) event.preventDefault(); // bỏ qua beforeunload → cho phép đóng
  });
  win.webContents.on('did-finish-load', () => {
    loaded = true;
    if (pendingFile) { const f = pendingFile; pendingFile = null; sendFile(f); }
  });
  win.on('closed', () => { win = null; loaded = false; });
}

// ---------------- Tự động cập nhật ----------------
function sendUpdate(status) {
  if (win) win.webContents.send('update-status', status);
}

function setupUpdater() {
  if (!app.isPackaged) return; // chỉ cập nhật khi đã cài đặt
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => sendUpdate({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'latest' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('error', (err) => sendUpdate({ state: 'error', message: String(err && err.message || err) }));
  autoUpdater.on('update-downloaded', async (info) => {
    updateReady = info;
    sendUpdate({ state: 'ready', version: info.version });
    const { response } = await dialog.showMessageBox(win, {
      type: 'info',
      buttons: ['Khởi động lại & cập nhật', 'Để sau'],
      defaultId: 0,
      cancelId: 1,
      title: 'Có phiên bản mới',
      message: `MyPDF ${info.version} đã sẵn sàng.`,
      detail: 'Khởi động lại ngay để dùng phiên bản mới? Nếu chọn "Để sau", bản cập nhật sẽ được cài khi bạn đóng ứng dụng.',
    });
    if (response === 0) setImmediate(() => autoUpdater.quitAndInstall(false, true));
  });
  // Kiểm tra ngay khi mở ứng dụng, sau đó mỗi 6 giờ
  autoUpdater.checkForUpdates().catch(() => {});
  setInterval(() => autoUpdater.checkForUpdates().catch(() => {}), 6 * 60 * 60 * 1000);
}

ipcMain.on('app-version', (e) => { e.returnValue = app.getVersion(); });

// Khung quảng cáo: tải ads.json qua tiến trình chính (không bị chặn CORS khi chạy từ file://).
// Chỉ tải từ các địa chỉ cố định dưới đây – giao diện không tự chọn địa chỉ được.
const ADS_SOURCES = [
  'https://tranlinh.io.vn/mypdf/ads.json',
  'https://raw.githubusercontent.com/trannhutlinhit/MyPDF/HEAD/ads/ads.json',
];
ipcMain.handle('ads-fetch', async () => {
  for (const url of ADS_SOURCES) {
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 10000);
      const res = await net.fetch(url + '?t=' + Math.floor(Date.now() / 600000), { cache: 'no-store', signal: ctl.signal });
      clearTimeout(t);
      if (!res.ok) continue;
      const text = await res.text();
      if (text.length > 100000) continue;
      JSON.parse(text);
      return { url, text };
    } catch (_) { /* thử nguồn kế tiếp */ }
  }
  return null;
});
ipcMain.handle('check-updates', async () => {
  if (!app.isPackaged) return { state: 'dev' };
  try {
    const r = await autoUpdater.checkForUpdates();
    return { state: 'checked', version: r && r.updateInfo && r.updateInfo.version };
  } catch (e) {
    return { state: 'error', message: e.message };
  }
});
ipcMain.handle('install-update', () => { if (updateReady) autoUpdater.quitAndInstall(false, true); });

app.whenReady().then(() => {
  pendingFile = pdfFromArgs(process.argv);
  createWindow();
  setupUpdater();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

// macOS: mở tệp bằng "Open with"
app.on('open-file', (e, file) => { e.preventDefault(); sendFile(file); });

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
