/* ================= Sky Fantasy 悬浮胶囊窗口 =================
 * 屏幕上方居中的透明置顶小窗：云朵吉祥物 + 状态文字 + 麦克风/停止按钮。
 * 只做展示与转发：语音识别走已有的 ai-voice-stt，模型与动作执行在 aibot-runner.js。
 * 不写任何配置、不启动外部程序、不改升级链路。
 */
const { BrowserWindow, screen, ipcMain } = require('electron');
const path = require('path');
const runner = require('./aibot-runner');
const sfCursor = require('./sf-cursor');

const WIDTH = 360;
const HEIGHT = 128;
const TOP_GAP = 10;

let win = null;

function ensureWindow() {
  if (win && !win.isDestroyed()) return win;
  const area = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: WIDTH,
    height: HEIGHT,
    x: Math.round(area.x + (area.width - WIDTH) / 2),
    y: Math.round(area.y + TOP_GAP),
    transparent: true,
    frame: false,
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    closable: false, // 常驻辅助窗口：由 before-quit 显式 destroy，避免退出挂起
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'renderer', 'aibot-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { /* ignore */ }
  win.loadFile(path.join(__dirname, 'renderer', 'aibot.html'));
  win.once('ready-to-show', () => { if (win && !win.isDestroyed()) win.show(); });
  win.on('closed', () => { win = null; });
  return win;
}

function sendState(state) {
  try { if (win && !win.isDestroyed()) win.webContents.send('aibot-state', state); } catch (e) { /* ignore */ }
}

function open() {
  const w = ensureWindow();
  if (!w.isVisible()) w.show();
  // 胶囊打开即启用 Freefall 风格鼠标效果（独立模块，跟随真实光标）
  try { sfCursor.setActive(true); } catch (e) { /* ignore */ }
  return true;
}

function close() {
  try { sfCursor.setActive(false); } catch (e) { /* ignore */ }
  if (win && !win.isDestroyed()) { try { win.destroy(); } catch (e) { /* ignore */ } }
  win = null;
}

function isVisible() { return !!(win && !win.isDestroyed() && win.isVisible()); }

function init() {
  ipcMain.handle('aibot-open', () => open());
  ipcMain.handle('aibot-close', () => { close(); return true; });
  ipcMain.handle('aibot-status', () => runner.getStatus());
  ipcMain.handle('aibot-run', async (_e, text) => {
    // 效果层随胶囊生命周期常驻，任务期间保持激活，不改执行逻辑
    try { sfCursor.setActive(true); } catch (e) { /* ignore */ }
    return runner.run(text, sendState);
  });
  ipcMain.handle('aibot-stop', () => runner.stop());
}

module.exports = { init, open, close, isVisible, sendState };
