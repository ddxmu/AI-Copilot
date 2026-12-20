/* ================= Sky Fantasy 专属鼠标效果层（独立模块） =================
 * 视觉与参数直接取自 Freefall 源码 github.com/walidboulanouar/freefall (main)：
 *   app/Sources/FreefallClient/UI/BuddyViews.swift   DropShape / BuddyView
 *   app/Sources/FreefallClient/UI/Theme.swift        Palette.canopy、Buddy.*
 *   app/Sources/FreefallClient/UI/Flight.swift       Flight.plan / pose / trail
 *   app/Sources/FreefallClient/UI/BuddyModel.swift   advance(pointer:) 弹簧、fly(to:)、clickRipple
 *   app/Sources/FreefallClient/UI/Overlay.swift      OverlayPanel(.screenSaver)、26pt 涟漪
 *
 * 职责单一：只负责「鼠标移动 / 点击」的显示效果。
 *  - 打开 Sky Fantasy 胶囊即激活，跟随真实系统光标（screen.getCursorScreenPoint）
 *  - AI 执行 ComputerUse 动作时，沿用原有 socket 上报做飞行 + 落地涟漪
 * 不改动 ComputerUse 执行逻辑、坐标换算、全局 cursor-overlay.html 与升级链路。
 */
const { BrowserWindow, screen } = require('electron');
const path = require('path');

let win = null;
let active = false;
let loaded = false;
let pollTimer = null;
let lastPoint = null;
let origin = { x: 0, y: 0 };

// Freefall OverlayRootView.local(p) = p - frame.origin。
// 这里必须用窗口「实际内容区」原点：macOS 会把 transparent panel 约束到 workArea
// （菜单栏高度），若拿 screen.getPrimaryDisplay().bounds 当原点，视觉会整体偏移。
function contentOrigin() {
  if (!win || win.isDestroyed()) return origin;
  try {
    const b = win.getContentBounds();
    return { x: b.x, y: b.y };
  } catch (e) { return origin; }
}

function syncOrigin() {
  origin = contentOrigin();
  return origin;
}

function ensureWindow() {
  if (win && !win.isDestroyed()) return win;
  const b = screen.getPrimaryDisplay().bounds;
  origin = { x: b.x, y: b.y };
  loaded = false;
  lastPoint = null;
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true,
    frame: false,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: false,
    acceptFirstMouse: false,
    type: 'panel',
    visibleOnAllWorkspaces: true,
    roundedCorners: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  // 点击穿透；不抢焦点。与全局遮罩一致，不加 setContentProtection，保证内容正常合成显示。
  try { win.setIgnoreMouseEvents(true); } catch (e) { /* ignore */ }
  // Freefall OverlayPanel: level = .screenSaver，全屏 App 之上也可见
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch (e) { /* ignore */ }
  try { win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch (e) { /* ignore */ }
  win.on('move', syncOrigin);
  win.on('resize', syncOrigin);
  win.webContents.once('did-finish-load', () => {
    loaded = true;
    syncOrigin();
    // 页面加载完成前发出的 cursor-show / cursor-move 会丢，这里重放最近状态
    if (active) {
      send('cursor-show');
      if (lastPoint) send('cursor-move', { x: lastPoint.x, y: lastPoint.y, real: true });
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'sf-cursor.html'));
  win.on('closed', () => { win = null; loaded = false; });
  return win;
}

function send(channel, data) {
  if (!loaded || !win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) return;
  try { win.webContents.send(channel, data); } catch (e) { /* ignore */ }
}

// Freefall BuddyModel.advance(pointer:) 由 display link 驱动；这里用 60fps 轮询真实光标
function poll() {
  if (!active) return;
  try {
    const p = screen.getCursorScreenPoint();
    const o = syncOrigin();
    const x = Math.round((p.x - o.x) * 10) / 10, y = Math.round((p.y - o.y) * 10) / 10;
    if (!lastPoint || lastPoint.x !== x || lastPoint.y !== y) {
      lastPoint = { x, y };
      send('cursor-move', { x, y, real: true });
    }
  } catch (e) { /* ignore */ }
}

function setActive(on) {
  active = !!on;
  if (active) {
    const w = ensureWindow();
    if (!w.isVisible()) { try { w.showInactive(); } catch (e) { /* ignore */ } }
    send('cursor-show');
    poll();
    if (!pollTimer) pollTimer = setInterval(poll, 16);
  } else {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    send('cursor-hide');
    try { if (win && !win.isDestroyed() && win.isVisible()) win.hide(); } catch (e) { /* ignore */ }
  }
}

// 返回 true = 本层已接管，main.js 的全局光标遮罩不再叠加
function forward(msg) {
  if (!active || !msg || !msg.t) return false;
  switch (msg.t) {
    // AI 动作：Freefall 的 fly(to:) —— 贝塞尔飞到目标，落地时 clickRipple(at: f.end)
    case 'move':
    case 'down':
    case 'up':
    case 'click':
      // CG 全局点 → 覆盖层窗口本地点；与 screen.getCursorScreenPoint() 同一坐标系
      const o = syncOrigin();
      send('cursor-action', { a: 'fly',
        x: Math.round((msg.x - o.x) * 10) / 10, y: Math.round((msg.y - o.y) * 10) / 10,
        kind: msg.t });
      break;
    // Sky Fantasy 期间水滴就是鼠标本身，常驻跟随真实光标；
    // ComputerUse 动作间隙发的 hide/show 不该把它隐藏（否则鼠标静止时会「看不到鼠标」，
    // 而全局黑色箭头遮罩会趁机露出）。只有胶囊关闭的 setActive(false) 才隐藏。
    case 'hide': break;
    case 'show': send('cursor-show'); break;
    default: break;
  }
  return true;
}

function destroy() {
  active = false;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  try { if (win && !win.isDestroyed()) win.destroy(); } catch (e) { /* ignore */ }
  win = null;
  loaded = false;
}

module.exports = { setActive, forward, destroy, isActive: () => active };
