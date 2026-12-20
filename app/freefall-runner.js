// Freefall 独立模块：内置配置与安装/启动逻辑，默认「关闭 + 不安装」。
// 只使用 AI Copilot「AI 设置 → AI配置」里已有的模型（密钥不出主进程）；
// 与 AI 助手 / MCP / 其它模块完全解耦：不写 MCP 配置、不改 ai-config、不落盘密钥。
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { app, dialog } = require('electron');

const REPO = 'https://github.com/walidboulanouar/freefall.git';
const DEFAULT_INSTALL_DIR = '~/Developer/freefall';

const DEFAULT_CONFIG = {
  enabled: false,       // 默认关闭
  plannerId: '',        // AI Copilot 的 profile id（规划模型）
  deciderId: '__local__', // '__local__' 离线启发式 | '__same__' 跟随规划模型 | profile id
  sttLanguage: 'zh',
  installDir: DEFAULT_INSTALL_DIR,
  bin: '',              // 安装后自动填，可手动改
  appPath: '',          // 安装后自动填，可手动改
};

let launchedPid = null;
let installRunning = false;

function expand(p) {
  const s = String(p || '').trim();
  if (!s) return '';
  return s.startsWith('~') ? path.join(os.homedir(), s.slice(1)) : s;
}
function configPath() { return path.join(app.getPath('userData'), 'freefall-config.json'); }

function getConfig() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(configPath(), 'utf8')) || {}; } catch (e) { /* 未配置过 */ }
  return {
    enabled: !!(saved.enabled),   // 默认关闭
    plannerId: String(saved.plannerId || ''),
    deciderId: String(saved.deciderId || DEFAULT_CONFIG.deciderId),
    sttLanguage: String(saved.sttLanguage || DEFAULT_CONFIG.sttLanguage),
    installDir: String(saved.installDir || DEFAULT_INSTALL_DIR),
    bin: String(saved.bin || ''),
    appPath: String(saved.appPath || ''),
  };
}

function setConfig(cfg) {
  const prev = getConfig();
  const next = {
    enabled: !!(cfg && cfg.enabled),
    plannerId: String((cfg && cfg.plannerId) || ''),
    deciderId: String((cfg && cfg.deciderId) || DEFAULT_CONFIG.deciderId),
    sttLanguage: String((cfg && cfg.sttLanguage) || DEFAULT_CONFIG.sttLanguage),
    installDir: String((cfg && cfg.installDir) || DEFAULT_INSTALL_DIR).trim(),
    bin: String((cfg && cfg.bin) || '').trim(),
    appPath: String((cfg && cfg.appPath) || '').trim(),
  };
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(next, null, 2), 'utf8');
  // 开关从开→关时停止本模块启动的进程
  if (prev.enabled && !next.enabled) stop();
  return next;
}

// 只把模型摘要交给界面，API Key 永远留在主进程
function listModels() {
  let state = { profiles: [], activeId: null };
  try { state = require('./ai-config').getState() || state; } catch (e) { /* ignore */ }
  return (state.profiles || []).map((p) => ({
    id: p.id,
    name: p.providerName || p.provider || p.id,
    model: String(p.model || ''),
    baseUrl: String(p.baseUrl || ''),
    active: p.id === state.activeId,
  }));
}

function findProfile(id) {
  let state = { profiles: [], activeId: null };
  try { state = require('./ai-config').getState() || state; } catch (e) { /* ignore */ }
  const list = state.profiles || [];
  return list.find((p) => p.id === id) || list.find((p) => p.id === state.activeId) || null;
}

function exeOf(appPath) {
  if (!appPath) return '';
  const macDir = path.join(expand(appPath), 'Contents', 'MacOS');
  try {
    const first = fs.readdirSync(macDir).find((f) => {
      try { return fs.statSync(path.join(macDir, f)).isFile(); } catch (e) { return false; }
    });
    return first ? path.join(macDir, first) : '';
  } catch (e) { return ''; }
}

// 只认配置里记录的路径 / 安装目录，不扫描本机其它位置
function detect(cfg) {
  const dir = expand(cfg.installDir || DEFAULT_INSTALL_DIR);
  const bin = expand(cfg.bin) || path.join(dir, '.venv', 'bin', 'freefall');
  const appPath = expand(cfg.appPath) || path.join(dir, 'app', 'build', 'Freefall.app');
  return {
    dir,
    bin, binExists: isFile(bin),
    appPath, appExists: fs.existsSync(appPath), exe: exeOf(appPath),
  };
}
function isFile(p) { try { return fs.statSync(p).isFile(); } catch (e) { return false; } }
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }

function pgrep(pattern) {
  return new Promise((resolve) => {
    execFile('pgrep', ['-fl', pattern], { timeout: 3000 }, (_e, out) => {
      resolve(String(out || '').split('\n').filter(Boolean).map((l) => {
        const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)) || 0, cmd: l.slice(i + 1) };
      }).filter((x) => x.pid));
    });
  });
}

async function getStatus() {
  const cfg = getConfig();
  const found = detect(cfg);
  const procs = await pgrep('Freefall.app/Contents/MacOS');
  return {
    ok: true,
    config: cfg,
    models: listModels(),
    installed: found.binExists && !!found.exe,
    installRunning,
    running: procs.length > 0,
    pid: procs[0] ? procs[0].pid : (launchedPid || 0),
    paths: found,
    brain: { socket: fs.existsSync(path.join(os.homedir(), '.freefall', 'control-8765.sock')) },
    readiness: readJson(path.join(os.homedir(), 'Library', 'Application Support', 'Freefall', 'readiness.json')),
  };
}

/* ---------------- 安装（用户点「安装」才执行） ---------------- */
function run(cmd, args, cwd, onProgress) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
    const push = (buf) => {
      String(buf).split(/\r?\n/).filter(Boolean).slice(-4).forEach((line) => onProgress(line.slice(0, 240)));
    };
    p.stdout.on('data', push);
    p.stderr.on('data', push);
    p.on('error', (e) => resolve({ ok: false, error: e.message || String(e) }));
    p.on('close', (code) => resolve(code === 0 ? { ok: true } : { ok: false, error: `${cmd} 退出码 ${code}（详见日志）` }));
  });
}

// 中文版编译：只替换 Swift 源码里与映射表完全一致的纯文本字符串字面量，
// 跳过含 \(...) 插值和逻辑状态值，避免破坏编译或运行逻辑。
function applyChinese(dir, report) {
  let table = {};
  try { table = JSON.parse(fs.readFileSync(path.join(__dirname, 'freefall-zh.json'), 'utf8')); }
  catch (e) { report('中文文案表缺失，按英文原版编译'); return 0; }
  const srcDir = path.join(dir, 'app', 'Sources', 'FreefallApp');
  let files = 0, hits = 0;
  try {
    for (const f of fs.readdirSync(srcDir)) {
      if (!f.endsWith('.swift')) continue;
      const p = path.join(srcDir, f);
      const orig = fs.readFileSync(p, 'utf8');
      let n = 0;
      const next = orig.replace(/"((?:[^"\\\n]|\\.)*)"/g, (m, inner) => {
        const zh = table[inner];
        if (!zh || inner.indexOf('\\(') >= 0 || inner.indexOf('\\') >= 0) return m;
        n += 1;
        return '"' + String(zh).replace(/"/g, '\\"') + '"';
      });
      if (next !== orig) { fs.writeFileSync(p, next, 'utf8'); files += 1; hits += n; }
    }
  } catch (e) { report('中文文案应用失败（按英文原版编译）：' + (e.message || String(e))); return 0; }
  report(`已应用中文版文案：${files} 个界面文件、${hits} 处（共 ${Object.keys(table).length} 条）`);
  return hits;
}

async function install(cfg, onProgress) {
  if (installRunning) return { ok: false, error: '安装正在进行中' };
  const cur = getConfig();
  const dir = expand((cfg && cfg.installDir) || cur.installDir || DEFAULT_INSTALL_DIR);
  const report = typeof onProgress === 'function' ? onProgress : () => {};
  installRunning = true;
  try {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    report('准备安装目录：' + dir);
    if (fs.existsSync(path.join(dir, '.git'))) {
      report('已存在 freefall 源码，执行 git pull…');
      const r = await run('git', ['pull'], dir, report);
      if (!r.ok) return r;
    } else if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
      return { ok: false, error: `目录已存在且非空：${dir}，请更换安装目录或清空后重试` };
    } else {
      report('从 GitHub 克隆 freefall…');
      const r = await run('git', ['clone', REPO, dir], os.homedir(), report);
      if (!r.ok) return r;
    }
    // 编译中文版：把内置的中文字案写回 Swift 界面源码，再 make app
    if (!(cfg && cfg.chinese === false)) applyChinese(dir, report);
    report('编译 Freefall.app（make app，首次可能需要几分钟）…');
    const r2 = await run('make', ['app'], dir, report);
    if (!r2.ok) return r2;
    const cfg2 = setConfig({
      ...getConfig(), installDir: (cfg && cfg.installDir) || cur.installDir,
      bin: path.join(dir, '.venv', 'bin', 'freefall'),
      appPath: path.join(dir, 'app', 'build', 'Freefall.app'),
    });
    const found = detect(cfg2);
    if (!found.binExists || !found.exe) {
      return { ok: false, error: '安装结束但未找到 .venv/bin/freefall 或 app/build/Freefall.app，请看日志' };
    }
    report('✅ 安装完成：' + found.appPath);
    return { ok: true, bin: found.bin, appPath: found.appPath };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  } finally {
    installRunning = false;
  }
}

/* ---------------- 启动（用户点「开启」才执行） ---------------- */
// 由 AI Copilot 的 profile 生成 freefall 的模型规格与环境变量（密钥只在进程环境里）
function buildEnv(planner, deciderSpec, sttLanguage) {
  const baseUrl = String(planner.baseUrl || '').trim().replace(/\/+$/, '');
  const model = String(planner.model || '').trim();
  return {
    FREEFALL_PROVIDER: `openai-compatible:${model}`,
    FREEFALL_DECIDER: deciderSpec,
    FREEFALL_STT_LANGUAGE: String(sttLanguage || 'zh'),
    FREEFALL_OPENAI_COMPATIBLE_BASE_URL: baseUrl,
    OPENAI_COMPATIBLE_API_KEY: String(planner.apiKey || ''),
  };
}

function deciderSpecOf(cfg, planner) {
  const id = cfg.deciderId || '__local__';
  if (id === '__local__') return 'local'; // 离线启发式，不额外调用模型
  const p = (id === '__same__') ? planner : findProfile(id);
  if (!p || !p.model) return 'local';
  return `structured:openai-compatible:${String(p.model).trim()}`;
}

async function launch(opts) {
  const cfg = { ...getConfig(), ...(opts || {}) };
  const found = detect(cfg);
  if (!found.binExists || !found.exe) return { ok: false, error: '尚未安装 Freefall，请先点「安装」' };
  const planner = findProfile(cfg.plannerId);
  if (!planner || !planner.model || !planner.baseUrl) {
    return { ok: false, error: '请先在本页选择规划模型（模型来自「AI 设置 → AI配置」）' };
  }
  const running = await pgrep('Freefall.app/Contents/MacOS');
  if (running.length && !cfg.restart) {
    return { ok: false, alreadyRunning: true, error: 'Freefall 已在运行，若要换模型请点「重启并应用」' };
  }
  if (running.length && cfg.restart) {
    for (const p of running) { try { process.kill(p.pid, 'SIGTERM'); } catch (e) { /* ignore */ } }
    await new Promise((r) => setTimeout(r, 700));
  }
  const envSpec = buildEnv(planner, deciderSpecOf(cfg, planner), cfg.sttLanguage);
  try {
    const child = spawn(found.exe, [], { env: { ...process.env, ...envSpec }, detached: true, stdio: 'ignore', cwd: os.homedir() });
    child.unref();
    launchedPid = child.pid || null;
    return {
      ok: true, pid: child.pid,
      provider: envSpec.FREEFALL_PROVIDER, decider: envSpec.FREEFALL_DECIDER,
      baseUrl: envSpec.FREEFALL_OPENAI_COMPATIBLE_BASE_URL,
      modelName: planner.providerName || planner.provider || planner.id,
    };
  } catch (e) {
    return { ok: false, error: '启动失败：' + (e && e.message ? e.message : String(e)) };
  }
}

function stop() {
  const pid = launchedPid;
  if (!pid) return { ok: false, error: 'Freefall 不是由本模块启动的，请在它的菜单栏自行退出' };
  try { process.kill(pid, 'SIGTERM'); launchedPid = null; return { ok: true }; }
  catch (e) { launchedPid = null; return { ok: false, error: '进程已退出' }; }
}

async function pickPath(kind) {
  try {
    const isApp = kind === 'app';
    const isDir = kind === 'dir';
    const r = await dialog.showOpenDialog({
      properties: (isApp || isDir) ? ['openDirectory'] : ['openFile'],
      treatPackageAsDirectory: isApp,
      title: isApp ? '选择 Freefall.app' : (isDir ? '选择安装目录' : '选择 freefall 可执行文件'),
      defaultPath: path.join(os.homedir(), 'Downloads'),
    });
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return { ok: false, canceled: true };
    return { ok: true, path: r.filePaths[0] };
  } catch (e) { return { ok: false, error: e.message || String(e) }; }
}

module.exports = {
  getConfig, setConfig, getStatus, install, launch, stop, pickPath,
  listModels, detect, buildEnv, deciderSpecOf, applyChinese, DEFAULT_INSTALL_DIR,
};
