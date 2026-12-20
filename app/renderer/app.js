/* ================= 状态 ================= */
// Office zip 类格式：AI 模式下分流给本地引擎处理
const OFFICE_ZIP_EXTS = new Set([
  'docx', 'docm', 'dotx', 'dotm',
  'pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm',
  'xlsx', 'xlsm', 'xlsb', 'xltx', 'xltm',
]);

function extOf(p) {
  const i = p.lastIndexOf('.');
  return i < 0 ? '' : p.slice(i + 1).toLowerCase();
}

const state = {
  rules: [],          // [{id, name, find, replace, enabled}]
  sourceFolder: null, // 文件夹模式时的路径
  rawFiles: [],       // 扫描/选择得到的全部文件（未按类型过滤）
  exts: [],           // 支持的扩展名（从主进程获取）
  checkedExts: new Set(), // 勾选的扩展名
  filteredFiles: [],  // 当前待处理文件
};

let ruleSeq = 0;

/* ================= 左侧导航 ================= */
const navMoreBtn = document.getElementById('nav-more-btn');
const navSubEl = document.getElementById('nav-sub-more');

// 「更多」：展开 / 收起六个功能模块（替换文件 / 文件名修改 / 格式转换 / PDF去水印 / 文件自动化 / PPT 写手）
function setNavMore(open) {
  if (!navMoreBtn || !navSubEl) return;
  navSubEl.classList.toggle('open', !!open);
  navMoreBtn.classList.toggle('open', !!open);
}
function syncNavMoreActive() {
  if (!navMoreBtn || !navSubEl) return;
  navMoreBtn.classList.toggle('has-active', !!navSubEl.querySelector('.nav-item.active'));
}

document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.classList.contains('disabled')) return;
    if (btn.classList.contains('nav-more')) {
      setNavMore(!navSubEl.classList.contains('open'));
      return;
    }
    if (btn.dataset.panel === 'ai-settings') {
      openSettingsModal();
      return;
    }
    // 自动化：打开独立的「工作流节点画布」窗口，主界面不切换面板
    if (btn.dataset.panel === 'workflow') {
      window.api.openWorkflowWindow();
      return;
    }
    // Sky Fantasy：打开屏幕上方悬浮胶囊，主界面不切换面板
    if (btn.dataset.panel === 'aibot') {
      window.api.openAiBot();
      return;
    }
    // 定时任务：打开独立的「定时任务」窗口，主界面不切换面板
    if (btn.dataset.panel === 'schedule') {
      window.api.openScheduleWindow();
      return;
    }
    document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('panel-' + btn.dataset.panel).classList.add('active');
    syncNavMoreActive(); // 选中的若是「更多」里的模块，让「更多」也显示当前态
    autoGrow(); // 切到面板后重新测量输入框高度（AI 面板隐藏时高度未被正确计算）
  });
});

/* ================= 模块一：替换规则 ================= */
const ruleNameInput = document.getElementById('rule-name');
const ruleFindInput = document.getElementById('rule-find');
const ruleReplaceInput = document.getElementById('rule-replace');
const ruleListEl = document.getElementById('rule-list');
const ruleEmptyEl = document.getElementById('rule-empty');
const ruleCountEl = document.getElementById('rule-count');

function renderRules() {
  ruleListEl.innerHTML = '';
  ruleEmptyEl.style.display = state.rules.length ? 'none' : 'block';
  ruleCountEl.textContent = state.rules.length;

  state.rules.forEach((rule) => {
    const li = document.createElement('li');

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'rule-enabled';
    cb.checked = rule.enabled;
    cb.title = '启用/停用该规则';
    cb.addEventListener('change', () => { rule.enabled = cb.checked; });

    const body = document.createElement('div');
    body.className = 'rule-body';
    const title = document.createElement('div');
    title.className = 'rule-title';
    title.textContent = rule.name;
    const detail = document.createElement('div');
    detail.className = 'rule-detail';
    const findSpan = document.createElement('span');
    findSpan.textContent = truncate(rule.find, 30);
    const arrow = document.createElement('span');
    arrow.className = 'arrow';
    arrow.textContent = '→';
    const repSpan = document.createElement('span');
    repSpan.textContent = truncate(rule.replace || '（删除）', 30);
    detail.append(findSpan, arrow, repSpan);
    body.append(title, detail);

    const del = document.createElement('button');
    del.className = 'rule-del';
    del.textContent = '✕';
    del.title = '删除规则';
    del.addEventListener('click', () => {
      state.rules = state.rules.filter((r) => r.id !== rule.id);
      renderRules();
    });

    li.append(cb, body, del);
    ruleListEl.appendChild(li);
  });
}

document.getElementById('btn-add-rule').addEventListener('click', () => {
  const find = ruleFindInput.value;
  if (!find) {
    ruleFindInput.focus();
    ruleFindInput.placeholder = '查找内容不能为空！';
    return;
  }
  const name = ruleNameInput.value.trim() || `规则 ${state.rules.length + 1}`;
  state.rules.push({
    id: ++ruleSeq,
    name,
    find,
    replace: ruleReplaceInput.value,
    enabled: true,
  });
  ruleNameInput.value = '';
  ruleFindInput.value = '';
  ruleReplaceInput.value = '';
  ruleFindInput.placeholder = '要查找的原文';
  renderRules();
});

function truncate(s, n) {
  const one = s.replace(/\n/g, '⏎');
  return one.length > n ? one.slice(0, n) + '…' : one;
}

/* ---------- 规则的导出 / 导入（.xlsx / .csv） ---------- */
const ruleIoMsgEl = document.getElementById('rule-io-msg');
const ruleExportWrap = document.getElementById('rule-export-wrap');
const ruleExportMenu = document.getElementById('rule-export-menu');

let ruleIoMsgTimer = null;
function showRuleIoMsg(text, kind) {
  if (!ruleIoMsgEl) return;
  ruleIoMsgEl.textContent = text;
  ruleIoMsgEl.className = 'rule-io-msg show ' + (kind === 'err' ? 'err' : 'ok');
  clearTimeout(ruleIoMsgTimer);
  ruleIoMsgTimer = setTimeout(() => { ruleIoMsgEl.className = 'rule-io-msg'; }, 8000);
}

// 规则变动后同步给 AI 助手（保持与 /rules 一致）
function syncRulesToAgent() {
  try { window.api.syncRules(state.rules); } catch (_) { /* 忽略 */ }
}

function closeRuleExportMenu() {
  if (ruleExportWrap) ruleExportWrap.classList.remove('open');
}

if (ruleExportWrap) {
  document.getElementById('btn-rule-export').addEventListener('click', (e) => {
    e.stopPropagation();
    ruleExportWrap.classList.toggle('open');
  });
  // 点击页面别处 / 按 Esc 收起菜单
  document.addEventListener('click', closeRuleExportMenu);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRuleExportMenu(); });
  ruleExportMenu.addEventListener('click', (e) => e.stopPropagation());

  ruleExportMenu.querySelectorAll('button[data-format]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const format = btn.dataset.format;
      closeRuleExportMenu();
      try {
        const res = await window.api.rulesExport(
          state.rules.map((r) => ({ name: r.name, find: r.find, replace: r.replace, enabled: r.enabled })),
          format
        );
        if (!res || res.canceled) return;
        if (!res.ok) { showRuleIoMsg('导出失败：' + (res.error || '未知错误'), 'err'); return; }
        showRuleIoMsg(
          res.count
            ? `已导出 ${res.count} 条规则到 ${res.filePath}`
            : `当前没有规则，已导出一份空白模板到 ${res.filePath}（填好后可再导入）`,
          'ok'
        );
        try { window.api.revealInFolder(res.filePath); } catch (_) { /* 忽略 */ }
        try { addWorkItem({ type: 'file', icon: '📄', path: res.filePath }); } catch (_) { /* 忽略 */ }
      } catch (err) {
        showRuleIoMsg('导出失败：' + (err.message || err), 'err');
      }
    });
  });
}

const btnRuleImport = document.getElementById('btn-rule-import');
if (btnRuleImport) {
  btnRuleImport.addEventListener('click', async () => {
    try {
      const res = await window.api.rulesImport();
      if (!res || res.canceled) return;
      if (!res.ok) { showRuleIoMsg('导入失败：' + (res.error || '未知错误'), 'err'); return; }

      const incoming = res.rules || [];
      if (!incoming.length) {
        showRuleIoMsg('这个文件里没有解析到有效规则（「查找内容」列不能为空）。', 'err');
        return;
      }

      // 已有规则时让用户决定：替换还是追加
      let replaceAll = false;
      if (state.rules.length) {
        replaceAll = window.confirm(
          `表格里读到 ${incoming.length} 条规则，当前已有 ${state.rules.length} 条。\n\n` +
          '点「确定」＝ 清空现有规则后导入\n' +
          '点「取消」＝ 保留现有规则，把新规则追加在后面'
        );
      }
      if (replaceAll) state.rules = [];

      incoming.forEach((r) => {
        state.rules.push({
          id: ++ruleSeq,
          name: r.name || `规则 ${state.rules.length + 1}`,
          find: r.find,
          replace: r.replace || '',
          enabled: r.enabled !== false,
        });
      });

      renderRules();
      syncRulesToAgent();
      const parts = [`已${replaceAll ? '替换' : '追加'}导入 ${incoming.length} 条规则`];
      if (res.skipped) parts.push(`跳过 ${res.skipped} 行空白/无效数据`);
      showRuleIoMsg(parts.join('，') + '。', 'ok');
    } catch (err) {
      showRuleIoMsg('导入失败：' + (err.message || err), 'err');
    }
  });
}

/* ================= 模块二：文件选择 ================= */
const sourceInfoEl = document.getElementById('source-info');
const extListEl = document.getElementById('ext-list');
const fileListEl = document.getElementById('file-list');
const fileEmptyEl = document.getElementById('file-empty');
const fileCountEl = document.getElementById('file-count');

async function initExts() {
  state.exts = await window.api.getSupportedExts();
  state.exts.forEach((ext) => state.checkedExts.add(ext));
  renderExts();
}

function renderExts() {
  extListEl.innerHTML = '';
  state.exts.forEach((ext) => {
    const chip = document.createElement('label');
    chip.className = 'ext-chip' + (state.checkedExts.has(ext) ? ' on' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.checkedExts.has(ext);
    cb.addEventListener('change', async () => {
      if (cb.checked) state.checkedExts.add(ext);
      else state.checkedExts.delete(ext);
      chip.classList.toggle('on', cb.checked);
      await refilter();
    });
    chip.append(cb, document.createTextNode('.' + ext));
    extListEl.appendChild(chip);
  });
}

document.getElementById('btn-ext-all').addEventListener('click', async () => {
  state.exts.forEach((e) => state.checkedExts.add(e));
  renderExts();
  await refilter();
});
document.getElementById('btn-ext-none').addEventListener('click', async () => {
  state.checkedExts.clear();
  renderExts();
  await refilter();
});

document.getElementById('btn-pick-files').addEventListener('click', async () => {
  const files = await window.api.selectFiles();
  if (!files.length) return;
  state.sourceFolder = null;
  state.rawFiles = files;
  sourceInfoEl.textContent = `已选择 ${files.length} 个文件`;
  await refilter();
});

document.getElementById('btn-pick-folder').addEventListener('click', async () => {
  const folder = await window.api.selectFolder();
  if (!folder) return;
  state.sourceFolder = folder;
  sourceInfoEl.textContent = '正在扫描：' + folder;
  // 扫描时传入当前勾选类型，减少无用结果
  state.rawFiles = await window.api.scanFolder(folder, [...state.checkedExts]);
  sourceInfoEl.textContent = `文件夹：${folder}（扫描到 ${state.rawFiles.length} 个文件）`;
  await refilter();
});

document.getElementById('btn-clear-files').addEventListener('click', () => {
  state.sourceFolder = null;
  state.rawFiles = [];
  state.filteredFiles = [];
  sourceInfoEl.textContent = '';
  renderFiles();
  hideResults();
});

// 类型勾选变化 / 来源变化后重新过滤
async function refilter() {
  state.filteredFiles = await window.api.filterFiles(state.rawFiles, [...state.checkedExts]);
  renderFiles();
  hideResults();
}

function renderFiles() {
  fileListEl.innerHTML = '';
  fileEmptyEl.style.display = state.filteredFiles.length ? 'none' : 'block';
  fileCountEl.textContent = state.filteredFiles.length;
  state.filteredFiles.forEach((f) => {
    const li = document.createElement('li');
    li.textContent = f;
    fileListEl.appendChild(li);
  });
}

/* ================= 向导导航 ================= */
let currentStep = 1;

function goToStep(n) {
  currentStep = n;
  document.querySelectorAll('.wizard-step').forEach((el) => el.classList.remove('active'));
  document.getElementById('step-' + n).classList.add('active');
  document.querySelectorAll('.stepper .step').forEach((el) => {
    const s = Number(el.dataset.step);
    el.classList.toggle('current', s === n);
    el.classList.toggle('done', s < n);
    el.querySelector('.step-num').textContent = s < n ? '✓' : String(s);
  });
  clearStepMsg();
}

function clearStepMsg() {
  ['step1-msg', 'step2-msg', 'step3-msg'].forEach((id) => {
    document.getElementById(id).textContent = '';
  });
}

document.getElementById('btn-to-step2').addEventListener('click', () => {
  if (!state.filteredFiles.length) {
    document.getElementById('step1-msg').textContent = '请先选择要处理的文件';
    return;
  }
  goToStep(2);
});
document.getElementById('btn-back-step1').addEventListener('click', () => goToStep(1));
document.getElementById('btn-to-step3').addEventListener('click', () => {
  const active = state.rules.filter((r) => r.enabled && r.find);
  if (!active.length) {
    document.getElementById('step2-msg').textContent = '请至少添加并启用一条规则';
    return;
  }
  goToStep(3);
});
document.getElementById('btn-back-step2').addEventListener('click', () => goToStep(2));

/* ================= 保存方式 ================= */
const outputDirInput = document.getElementById('output-dir');
let outputDir = null;

function getSaveMode() {
  return document.querySelector('input[name="save-mode"]:checked').value;
}

document.querySelectorAll('input[name="save-mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    document.getElementById('output-card').style.opacity = getSaveMode() === 'output' ? '1' : '0.45';
  });
});

document.getElementById('btn-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) {
    outputDir = dir;
    outputDirInput.value = dir;
  }
});
document.getElementById('btn-clear-output').addEventListener('click', () => {
  outputDir = null;
  outputDirInput.value = '';
  outputDirInput.placeholder = '尚未选择输出文件夹';
});

/* ================= 开始处理（含重要提示弹窗） ================= */
const noticeModal = document.getElementById('notice-modal');

document.getElementById('btn-start').addEventListener('click', () => {
  if (getSaveMode() === 'output' && !outputDir) {
    document.getElementById('step3-msg').textContent = '请先选择输出文件夹';
    return;
  }
  noticeModal.classList.remove('hidden');
});
document.getElementById('btn-notice-cancel').addEventListener('click', () => {
  noticeModal.classList.add('hidden');
});
document.getElementById('btn-notice-go').addEventListener('click', async () => {
  noticeModal.classList.add('hidden');
  if (document.getElementById('ai-assist-toggle').checked) {
    await executeReplaceByAI();
  } else {
    await executeReplace();
  }
});

// ========== 模块非 AI 处理进度条（开始按钮行左侧，1%-100%） ==========
const MODULE_PROGRESS_BTNS = {
  replace: 'btn-start',
  rename: 'rename-start',
  convert: 'conv-start',
  pdfwm: 'wm-start',
  automation: 'auto-convert',
  ppt: 'ppt-manual-save',
};
const _moduleProgressEls = {};
function ensureModuleProgressEl(module) {
  if (_moduleProgressEls[module]) return _moduleProgressEls[module];
  const btn = document.getElementById(MODULE_PROGRESS_BTNS[module]);
  const nav = btn && btn.closest('.wizard-nav');
  if (!nav) return null;
  const el = document.createElement('div');
  el.className = 'module-progress';
  el.innerHTML = '<div class="mp-bar"><div class="mp-fill"></div></div><span class="mp-pct">0%</span>';
  nav.insertBefore(el, nav.firstElementChild);
  _moduleProgressEls[module] = el;
  return el;
}
function showModuleProgress(module) {
  const el = ensureModuleProgressEl(module);
  if (!el) return;
  if (el._hideTimer) { clearTimeout(el._hideTimer); el._hideTimer = null; }
  el.classList.add('active');
  el.querySelector('.mp-fill').style.width = '0%';
  el.querySelector('.mp-pct').textContent = '0%';
}
function hideModuleProgress(module) {
  const el = _moduleProgressEls[module];
  if (!el) return;
  if (el._hideTimer) clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => { el.classList.remove('active'); }, 450);
}
window.api.onModuleProgress((data) => {
  const el = _moduleProgressEls[data.module];
  if (!el) return;
  const pct = data.done ? 100 : (data.pct != null ? data.pct : 0);
  el.querySelector('.mp-fill').style.width = pct + '%';
  el.querySelector('.mp-pct').textContent = pct + '%';
});

async function executeReplace() {
  const activeRules = state.rules.filter((r) => r.enabled && r.find);
  const saveMode = getSaveMode();
  const keepStructure = document.getElementById('keep-structure').checked;
  document.getElementById('step3-msg').textContent = '';
  document.getElementById('btn-start').disabled = true;
  document.getElementById('btn-start').textContent = '处理中…';
  showModuleProgress('replace');
  const { results, summary } = await window.api.runReplace(
    state.filteredFiles, activeRules, saveMode, outputDir, state.sourceFolder, keepStructure
  );
  hideModuleProgress('replace');
  document.getElementById('btn-start').disabled = false;
  document.getElementById('btn-start').textContent = '▶ 开始处理';
  showResults(results, summary);
}

// AI 助手替换：自动分流——Office 文件走本地引擎，文本文件走 AI 智能体
async function executeReplaceByAI() {
  if (sending) { document.getElementById('step3-msg').textContent = 'AI 正在执行其他任务，请等它完成后再试'; return; }
  const activeRules = state.rules.filter((r) => r.enabled && r.find);
  const saveMode = getSaveMode();
  const keepStructure = document.getElementById('keep-structure').checked;

  // 分流
  const officeFiles = state.filteredFiles.filter((f) => OFFICE_ZIP_EXTS.has(extOf(f)));
  const textFiles = state.filteredFiles.filter((f) => !OFFICE_ZIP_EXTS.has(extOf(f)));

  // 有文本文件要 AI 处理时才校验 AI 配置
  if (textFiles.length && !(aiState.profiles.length && aiState.activeId)) {
    document.getElementById('step3-msg').textContent = '请先在「AI 设置」中配置并启用一个模型，或关闭 AI 助手替换';
    return;
  }

  // 切到 AI 助手面板，展示执行过程
  switchPanel('ai');
  setSending(true);

  // 有文本文件要走 AI：先开一条独立会话（不污染当前聊天），office 提示也进该会话
  let runChatId = null;
  if (textFiles.length) {
    runChatId = beginFeatureChat();
    setRunningChat(runChatId);
    resetRunSegments();
  }
  const uiVisible = () => !runChatId || runChatId === activeChatId;

  // ① Office 文件走本地引擎
  let officeSummary = null;
  if (officeFiles.length) {
    if (uiVisible()) addBubble('assistant', `检测到 ${officeFiles.length} 个 Office 文件（docx/pptx/xlsx 等），由本地替换引擎处理…`);
    const { summary } = await window.api.runReplace(
      officeFiles, activeRules, saveMode, outputDir, state.sourceFolder, keepStructure
    );
    officeSummary = summary;
    if (uiVisible()) addBubble('assistant', `Office 文件处理完成：共 ${summary.total} 个，成功替换 ${summary.done} 个，累计替换 ${summary.replaced} 处。`);
  }

  // ② 文本文件走 AI 智能体
  if (textFiles.length) {
    const saveDesc = saveMode === 'output'
      ? `替换后输出到目录 ${outputDir}，原文件不要改动。调用 batch_replace 时传 output_dir="${outputDir}"${state.sourceFolder ? `、base_dir="${state.sourceFolder}"（保持目录结构）` : ''}。`
      : '直接覆盖原文件（不传 output_dir）。';
    const rulesDesc = activeRules.map((r, i) => `${i + 1}. 把「${r.find}」替换成「${r.replace}」`).join('\n');
    const fileList = textFiles.slice(0, 300).join('\n');
    const basePrompt =
      `请对以下 ${textFiles.length} 个文件执行批量文本替换。\n\n` +
      `替换规则：\n${rulesDesc}\n\n` +
      `保存方式：${saveDesc}\n\n` +
      `文件列表：\n${fileList}\n\n` +
      `请用 batch_replace 工具执行，完成后简要汇报处理结果。`;
    const prompt = withAutoSkill(basePrompt, getReplaceSkillName(), '按规则替换');

    addBubble('user', `【按规则替换】AI 处理 ${textFiles.length} 个文本文件（${activeRules.length} 条规则）`);
    pushToChat(runChatId, { role: 'user', content: prompt });
    currentAssistantBubble = null;
    chatStatusEl.textContent = 'AI 正在执行替换…';

    const r = await runAiChat(chatHistory.slice(0, -1), prompt);

    chatStatusEl.textContent = '';
    const stillActive = runChatId === activeChatId;
    if (!r.ok) {
      if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
      pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
    } else {
      pushToChat(runChatId, { role: 'assistant', content: lastSegText });
      if (r.usage) {
        sessionUsage.input += r.usage.input;
        sessionUsage.output += r.usage.output;
        if (stillActive) chatUsageEl.textContent = `本次会话 token：输入 ${sessionUsage.input.toLocaleString()} / 输出 ${sessionUsage.output.toLocaleString()}`;
      }
    }
    currentAssistantBubble = null;
    runningChatId = null;
  } else if (officeSummary) {
    addBubble('assistant', '全部文件均为 Office 格式，已由本地引擎处理完毕。');
  }

  setSending(false);
  saveChats();
}// 切换左侧模块（供 AI 替换跳转用）
function switchPanel(name) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
  const btn = document.querySelector(`.nav-item[data-panel="${name}"]`);
  if (btn) btn.classList.add('active');
  if (btn && btn.closest('.nav-sub')) setNavMore(true); // 目标在「更多」里时自动展开，避免切过去看不见
  syncNavMoreActive();
  document.getElementById('panel-' + name).classList.add('active');
  autoGrow(); // 面板切换后重新测量输入框高度
}

/* ================= 设置弹窗 ================= */
const settingsModal = document.getElementById('panel-ai-settings');

function openSettingsModal(targetId) {
  settingsModal.classList.remove('hidden');
  // 默认打开「外观」或传入的分类
  activateSettingsNav(targetId || 'settings-appearance');
}

function closeSettingsModal() {
  settingsModal.classList.add('hidden');
}

function activateSettingsNav(targetId) {
  const id = targetId || 'settings-appearance';
  document.querySelectorAll('.settings-nav').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.target === id);
  });
  document.querySelectorAll('.settings-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === id);
  });
}

document.getElementById('btn-settings-close').addEventListener('click', closeSettingsModal);

settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal || e.target.classList.contains('settings-modal-backdrop')) {
    closeSettingsModal();
  }
});

document.querySelectorAll('.settings-nav').forEach((btn) => {
  btn.addEventListener('click', () => {
    activateSettingsNav(btn.dataset.target);
  });
});

const resultCard = document.getElementById('result-card');
const resultSummaryEl = document.getElementById('result-summary');
const resultListEl = document.getElementById('result-list');

function showResults(results, summary) {
  resultCard.classList.remove('hidden');
  resultSummaryEl.textContent =
    `共 ${summary.total} 个文件，成功替换 ${summary.done} 个，累计替换 ${summary.replaced} 处。`;
  resultListEl.innerHTML = '';
  results.forEach((r) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = 'st-' + r.status;
    const label = { done: '✔', skipped: '⊘', error: '✖', nochange: '—' }[r.status] || '';
    tag.textContent = label + ' ';
    li.append(tag, document.createTextNode(r.file + '　' + r.message));
    resultListEl.appendChild(li);
  });
  resultCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function hideResults() {
  resultCard.classList.add('hidden');
}

/* ================= AI 设置 ================= */
// 内置厂商：id / 显示名 / 接口类型 / 默认地址（均走 OpenAI 兼容或 Anthropic 协议）
const PROVIDERS = [
  { id: 'anthropic', name: 'Anthropic（Claude）', type: 'anthropic', baseUrl: 'https://api.anthropic.com' },
  { id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1' },
  { id: 'deepseek', name: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com/v1' },
  { id: 'minimax', name: 'MiniMax', type: 'openai', baseUrl: 'https://api.minimaxi.com/v1' },
  { id: 'moonshot', name: 'Moonshot（Kimi）', type: 'openai', baseUrl: 'https://api.moonshot.cn/v1' },
  { id: 'zhipu', name: '智谱（GLM）', type: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  { id: 'qwen', name: '通义千问（Qwen）', type: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { id: 'doubao', name: '豆包（火山引擎）', type: 'openai', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
  { id: 'custom', name: '自定义…', type: 'openai', baseUrl: '' },
  // —— 本地模型（本机运行的推理服务，OpenAI 兼容，无需 API Key；可独立配置上下文长度等）——
  { id: 'ollama', name: '本地 · Ollama', type: 'openai', baseUrl: 'http://localhost:11434/v1', local: true },
  { id: 'omlx', name: '本地 · oMLX（Apple 芯片）', type: 'openai', baseUrl: 'http://localhost:8000/v1', local: true },
  { id: 'lmstudio', name: '本地 · LM Studio', type: 'openai', baseUrl: 'http://localhost:1234/v1', local: true },
  { id: 'llamacpp', name: '本地 · llama.cpp', type: 'openai', baseUrl: 'http://localhost:8080/v1', local: true },
];

// 已知的模型价格（美元 / 百万 token，input + output），仅作展示参考
const MODEL_PRICES = {
  'claude-opus-4': [15, 75], 'claude-sonnet-4': [3, 15], 'claude-haiku-3.5': [0.8, 4],
  'claude-3-5-sonnet': [3, 15], 'claude-3-5-haiku': [0.8, 4], 'claude-3-opus': [15, 75],
  'deepseek-chat': [0.27, 1.1], 'deepseek-reasoner': [0.55, 2.19],
  'gpt-4o': [2.5, 10], 'gpt-4o-mini': [0.15, 0.6],
  'MiniMax-M2': [0.3, 1.2], 'abab6.5s-chat': [0.14, 0.14],
};

function findPrice(modelId) {
  if (!modelId) return null;
  const id = modelId.toLowerCase();
  for (const key of Object.keys(MODEL_PRICES)) {
    if (id.includes(key.toLowerCase())) return MODEL_PRICES[key];
  }
  return null;
}

const aiState = { profiles: [], activeId: null };
let editingId = null;           // 正在编辑的配置 id（null = 新增）
let cachedKey = '';             // 编辑时保留的原 Key

const editorEl = document.getElementById('profile-editor');
const providerSel = document.getElementById('p-provider');
const baseUrlInput = document.getElementById('p-baseurl');
const apiKeyInput = document.getElementById('p-apikey');
const keyHint = document.getElementById('key-hint');
const modelSel = document.getElementById('p-model');
const fetchStatusEl = document.getElementById('fetch-status');
const modelPriceEl = document.getElementById('model-price');
// 本地模型专属参数区
const localSettingsEl = document.getElementById('local-settings');
const ctxLenInput = document.getElementById('p-ctxlen');
const maxTokensInput = document.getElementById('p-maxtokens');
const maxTurnsInput = document.getElementById('p-maxturns');
const temperatureInput = document.getElementById('p-temperature');
// 思考强度：配置面板的多选勾选组（本地模型不支持，整块隐藏）
const effortSettingsEl = document.getElementById('effort-settings');
const effortLevelsEl = document.getElementById('effort-levels');
// 思考强度档位：v = 发给服务端的 reasoning_effort 值，t = 界面显示名
const EFFORT_LEVELS = [
  { v: 'none', t: '不推理' },
  { v: 'low', t: '轻' },
  { v: 'medium', t: '中' },
  { v: 'high', t: '高' },
  { v: 'xhigh', t: '极高' },
];
function effortLabel(v) {
  const hit = EFFORT_LEVELS.find((x) => x.v === v);
  return hit ? hit.t : v;
}

// 渲染「思考强度」勾选组（可多选；已保存的档位自动勾上）
function renderEffortLevels(selected) {
  const cur = Array.isArray(selected) ? selected : [];
  effortLevelsEl.innerHTML = '';
  EFFORT_LEVELS.forEach((lv) => {
    const lab = document.createElement('label');
    lab.className = 'effort-chip';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = lv.v;
    cb.checked = cur.includes(lv.v);
    const span = document.createElement('span');
    span.textContent = lv.t;
    lab.append(cb, span);
    effortLevelsEl.appendChild(lab);
  });
}

// 读取勾选结果
function readEffortLevels() {
  return [...effortLevelsEl.querySelectorAll('input[type=checkbox]')]
    .filter((cb) => cb.checked)
    .map((cb) => cb.value);
}

// 当前选中的提供商定义
function currentProvider() {
  return PROVIDERS.find((x) => x.id === providerSel.value);
}
// 本地模型无需 API Key，改由「本地模型参数」区提供上下文长度等
function isLocalProvider() {
  const p = currentProvider();
  return !!(p && p.local);
}

// 初始化厂商下拉
PROVIDERS.forEach((p) => {
  const opt = document.createElement('option');
  opt.value = p.id;
  opt.textContent = p.name;
  providerSel.appendChild(opt);
});

providerSel.addEventListener('change', () => {
  const p = PROVIDERS.find((x) => x.id === providerSel.value);
  baseUrlInput.value = p.baseUrl;
  baseUrlInput.readOnly = false;
  baseUrlInput.placeholder = p.id === 'custom' ? '填写你的 API 地址，如 https://xxx.com/v1' : p.baseUrl;
  // 本地模型：展开「本地模型参数」区；API Key 输入框保持可见（部分本地服务也启用了鉴权），只是不强制填写
  const local = !!p.local;
  localSettingsEl.classList.toggle('hidden', !local);
  // 思考强度：仅云端模型可配（本地模型隐藏该块）
  effortSettingsEl.classList.toggle('hidden', local);
  apiKeyInput.placeholder = local ? '本地服务一般留空；若启用了鉴权请填写' : 'sk-...';
});

function setFetchStatus(text, cls) {
  fetchStatusEl.textContent = text;
  fetchStatusEl.className = 'fetch-status ' + (cls || '');
}

function currentProfileDraft() {
  const p = PROVIDERS.find((x) => x.id === providerSel.value);
  const draft = {
    id: editingId || 'p' + Date.now(),
    provider: p.id,
    providerName: p.name,
    type: p.type,
    baseUrl: baseUrlInput.value.trim(),
    apiKey: apiKeyInput.value || cachedKey,
    model: modelSel.value,
  };
  // 任务执行参数（所有模型通用）：单轮工具调用次数（留空 = 系统默认）
  const mt = parseInt(maxTurnsInput.value, 10);
  draft.maxToolTurns = Number.isFinite(mt) && mt > 0 ? mt : null;
  // 本地模型：额外保存上下文长度 / 最大输出 / 温度（留空 = 用服务端默认）
  if (p.local) {
    draft.local = true;
    const ctx = parseInt(ctxLenInput.value, 10);
    const maxTok = parseInt(maxTokensInput.value, 10);
    const temp = parseFloat(temperatureInput.value);
    draft.contextLength = Number.isFinite(ctx) && ctx > 0 ? ctx : null;
    draft.maxTokens = Number.isFinite(maxTok) && maxTok > 0 ? maxTok : null;
    draft.temperature = Number.isFinite(temp) ? temp : null;
  } else {
    // 云端模型的「思考强度」：勾选的档位 + 当前选中档（本地模型不参与，见 local 分支）
    draft.effortLevels = readEffortLevels();
    // 当前档：若之前选的档不在新勾选范围内，则回落到勾选项里的第一个（都沒勾就清空）
    const prev = editingId
      ? (aiState.profiles.find((x) => x.id === editingId) || {}).effort
      : null;
    if (draft.effortLevels.length) {
      draft.effort = draft.effortLevels.includes(prev) ? prev : draft.effortLevels[0];
    } else {
      draft.effort = null;
    }
  }
  return draft;
}

// 拉取模型列表
document.getElementById('btn-fetch-models').addEventListener('click', async () => {
  const draft = currentProfileDraft();
  if (!draft.baseUrl) { setFetchStatus('请先填写模型地址', 'err'); return; }
  if (!isLocalProvider() && !draft.apiKey) { setFetchStatus('请先填写 API Key', 'err'); return; }
  setFetchStatus('正在拉取模型列表…', 'loading');
  const r = await window.api.aiFetchModels(draft);
  if (!r.ok) { setFetchStatus('拉取失败：' + r.error, 'err'); return; }
  modelSel.innerHTML = '';
  r.models.forEach((m) => {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = m.name;
    modelSel.appendChild(opt);
  });
  if (draft.model && r.models.some((m) => m.id === draft.model)) modelSel.value = draft.model;
  setFetchStatus(`拉取成功，共 ${r.models.length} 个模型，请选择要使用的模型。`, 'ok');
  updatePrice();
});

// 手动添加模型
const addModelModal = document.getElementById('add-model-modal');
const amModelId = document.getElementById('am-model-id');
const amModelName = document.getElementById('am-model-name');
const amModelGroup = document.getElementById('am-model-group');
const amError = document.getElementById('am-error');

document.getElementById('btn-add-model').addEventListener('click', () => {
  amModelId.value = '';
  amModelName.value = '';
  amModelGroup.value = '';
  amError.classList.add('hidden');
  addModelModal.classList.remove('hidden');
  setTimeout(() => amModelId.focus(), 50);
});

document.getElementById('btn-am-cancel').addEventListener('click', () => {
  addModelModal.classList.add('hidden');
});

addModelModal.addEventListener('click', (e) => {
  if (e.target === addModelModal) addModelModal.classList.add('hidden');
});

function addModelToSelect(id, name, group) {
  const opt = document.createElement('option');
  opt.value = id;
  opt.textContent = name || id;
  if (group) {
    let grp = null;
    for (const child of modelSel.children) {
      if (child.tagName === 'OPTGROUP' && child.label === group) { grp = child; break; }
    }
    if (!grp) {
      grp = document.createElement('optgroup');
      grp.label = group;
      modelSel.appendChild(grp);
    }
    grp.appendChild(opt);
  } else {
    modelSel.appendChild(opt);
  }
  modelSel.value = id;
}

document.getElementById('btn-am-confirm').addEventListener('click', () => {
  const id = amModelId.value.trim();
  const name = amModelName.value.trim();
  const group = amModelGroup.value.trim();
  if (!id) {
    amError.textContent = '请填写模型 ID';
    amError.classList.remove('hidden');
    return;
  }
  const exists = [...modelSel.querySelectorAll('option')].some((o) => o.value === id);
  if (exists) {
    amError.textContent = `模型「${id}」已在列表中`;
    amError.classList.remove('hidden');
    return;
  }
  addModelToSelect(id, name, group);
  addModelModal.classList.add('hidden');
  setFetchStatus(`已手动添加模型「${name || id}」，保存模型配置后即可使用。`, 'ok');
  updatePrice();
});

[amModelId, amModelName, amModelGroup].forEach((el) => {
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') document.getElementById('btn-am-confirm').click();
    if (e.key === 'Escape') addModelModal.classList.add('hidden');
  });
});

document.getElementById('btn-test-conn').addEventListener('click', async () => {
  const draft = currentProfileDraft();
  setFetchStatus('正在测试连接…', 'loading');
  const r = await window.api.aiTestConnection(draft);
  setFetchStatus(r.ok ? `连接成功（获取到 ${r.count} 个模型）` : '连接失败：' + r.error, r.ok ? 'ok' : 'err');
});

modelSel.addEventListener('change', updatePrice);

function updatePrice() {
  const price = findPrice(modelSel.value);
  if (price) {
    modelPriceEl.innerHTML =
      `<span class="price-tag">输入 $${price[0]}/M tokens</span><span class="price-tag">输出 $${price[1]}/M tokens</span>（参考价，以厂商实际计费为准）`;
  } else {
    modelPriceEl.textContent = modelSel.value ? '该模型暂无参考价格。' : '';
  }
}

// 保存
document.getElementById('btn-save-profile').addEventListener('click', async () => {
  const draft = currentProfileDraft();
  if (!draft.baseUrl) { setFetchStatus('模型地址不能为空', 'err'); return; }
  if (!isLocalProvider() && !draft.apiKey) { setFetchStatus('API Key 不能为空', 'err'); return; }
  const state = await window.api.aiSaveProfile(draft);
  aiState.profiles = state.profiles;
  aiState.activeId = state.activeId;
  closeEditor();
  renderProfiles();
});

document.getElementById('btn-cancel-edit').addEventListener('click', closeEditor);

document.getElementById('btn-new-profile').addEventListener('click', () => openEditor(null));

function openEditor(profile) {
  editingId = profile ? profile.id : null;
  cachedKey = profile ? profile.apiKey : '';
  document.getElementById('editor-title').textContent = profile ? '编辑配置' : '新增配置';
  providerSel.value = profile ? profile.provider : 'anthropic';
  providerSel.dispatchEvent(new Event('change'));
  if (profile) {
    baseUrlInput.value = profile.baseUrl;
    modelSel.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = profile.model;
    opt.textContent = profile.model;
    modelSel.appendChild(opt);
    modelSel.value = profile.model;
  } else {
    modelSel.innerHTML = '<option value="">（先拉取模型）</option>';
  }
  // 本地模型专属参数回填（temperature 允许为 0，故用 typeof 判断）
  ctxLenInput.value = profile && profile.contextLength ? String(profile.contextLength) : '';
  maxTokensInput.value = profile && profile.maxTokens ? String(profile.maxTokens) : '';
  maxTurnsInput.value = profile && profile.maxToolTurns ? String(profile.maxToolTurns) : '';
  temperatureInput.value = profile && typeof profile.temperature === 'number' ? String(profile.temperature) : '';
  // 思考强度：回填该模型已勾选的档位（本地模型整块隐藏，由 provider change 事件控制）
  effortSettingsEl.classList.toggle('hidden', isLocalProvider());
  renderEffortLevels(profile && profile.effortLevels ? profile.effortLevels : []);
  apiKeyInput.value = '';
  keyHint.classList.toggle('hidden', !profile);
  setFetchStatus('', '');
  updatePrice();
  editorEl.classList.remove('hidden');
  editorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeEditor() {
  editorEl.classList.add('hidden');
  editingId = null;
  cachedKey = '';
}

// 配置列表渲染
const profileListEl = document.getElementById('profile-list');
const profileEmptyEl = document.getElementById('profile-empty');
const profileCountEl = document.getElementById('profile-count');
const activeProfileSel = document.getElementById('active-profile');

function renderProfiles() {
  profileListEl.innerHTML = '';
  profileEmptyEl.style.display = aiState.profiles.length ? 'none' : 'block';
  profileCountEl.textContent = aiState.profiles.length;

  // 当前使用下拉
  activeProfileSel.innerHTML = '';
  if (!aiState.profiles.length) {
    activeProfileSel.innerHTML = '<option value="">（无配置）</option>';
  }
  aiState.profiles.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = `${p.providerName} — ${p.model || '未选模型'}`;
    activeProfileSel.appendChild(opt);
  });
  activeProfileSel.value = aiState.activeId || '';

  aiState.profiles.forEach((p) => {
    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'profile-main';
    const name = document.createElement('div');
    name.className = 'profile-name';
    name.textContent = p.providerName;
    if (p.id === aiState.activeId) {
      const tag = document.createElement('span');
      tag.className = 'active-tag';
      tag.textContent = '使用中';
      name.appendChild(tag);
    }
    const sub = document.createElement('div');
    sub.className = 'profile-sub';
    sub.textContent = `${p.model || '未选模型'} · ${p.baseUrl}`;
    main.append(name, sub);

    const ops = document.createElement('div');
    ops.className = 'profile-ops';
    const editBtn = document.createElement('button');
    editBtn.textContent = '编辑';
    editBtn.addEventListener('click', () => openEditor(p));
    const delBtn = document.createElement('button');
    delBtn.textContent = '删除';
    delBtn.className = 'del';
    delBtn.addEventListener('click', async () => {
      const state = await window.api.aiDeleteProfile(p.id);
      aiState.profiles = state.profiles;
      aiState.activeId = state.activeId;
      renderProfiles();
    });
    ops.append(editBtn, delBtn);
    li.append(main, ops);
    profileListEl.appendChild(li);
  });
  updateModelInfo();
}

activeProfileSel.addEventListener('change', async () => {
  if (!activeProfileSel.value) return;
  const state = await window.api.aiSetActive(activeProfileSel.value, null);
  aiState.activeId = state.activeId;
  aiState.profiles = state.profiles;
  saveChatCfg({ profileId: state.activeId, model: null }); // 设置页改配置也同步给当前会话
  updateModelInfo();
  renderProfiles();
});

async function initAiSettings() {
  const state = await window.api.aiGetState();
  aiState.profiles = state.profiles;
  aiState.activeId = state.activeId;
  aiState.computerUseEnabled = state.computerUseEnabled === true;
  renderProfiles();
  // 联网开关
  const webToggle = document.getElementById('web-access-toggle');
  const webBadge = document.getElementById('web-badge');
  if (webToggle) {
    webToggle.checked = await window.api.aiGetWebAccess();
    if (webBadge) webBadge.classList.toggle('hidden', !webToggle.checked);
    webToggle.addEventListener('change', async () => {
      await window.api.aiSetWebAccess(webToggle.checked);
      if (webBadge) webBadge.classList.toggle('hidden', !webToggle.checked);
    });
  }
  initMemorySettings();
  initPetSettings();
  initVoiceSettings();
  initMcpSettings();
  initComputerUseSettings();
  initSkillAutoUpdateSettings();
}

/* ================= 桌宠显示设置 ================= */
function initPetSettings() {
  const enabled = document.getElementById('pet-enabled-toggle');
  const bubble = document.getElementById('pet-bubble-toggle');
  const click = document.getElementById('pet-clickthrough-toggle');
  const listEl = document.getElementById('pet-character-list');
  const customInput = document.getElementById('pet-custom-path');
  if (!enabled || !listEl) return;

  const chars = window.PET_CHARACTERS || {};
  let cfg = {};

  function renderChars() {
    listEl.innerHTML = '';
    Object.keys(chars).forEach((key) => {
      const item = document.createElement('div');
      const active = !cfg.customImage && (cfg.character || 'fox') === key;
      item.className = 'pet-char-item' + (active ? ' active' : '');
      item.innerHTML = '<svg viewBox="0 0 120 110" width="56" height="56">' + chars[key].render() + '</svg><span>' + chars[key].name + '</span>';
      item.addEventListener('click', async () => {
        cfg = await window.api.petSetConfig({ character: key, customImage: '' });
        sync();
      });
      listEl.appendChild(item);
    });
  }

  function sync() {
    enabled.checked = !!cfg.enabled;
    bubble.checked = cfg.bubbleEnabled !== false;
    click.checked = cfg.clickThrough !== false;
    customInput.value = cfg.customImage || '';
    renderChars();
  }

  async function patch(p) { cfg = await window.api.petSetConfig(p); sync(); }

  window.api.petGetConfig().then((c) => { cfg = c || {}; sync(); });

  enabled.addEventListener('change', () => patch({ enabled: enabled.checked }));
  bubble.addEventListener('change', () => patch({ bubbleEnabled: bubble.checked }));
  click.addEventListener('change', () => patch({ clickThrough: click.checked }));

  const bind = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  bind('btn-pet-show', () => patch({ enabled: true }));
  bind('btn-pet-hide', () => patch({ enabled: false }));
  bind('btn-pet-reset', () => patch({ x: null, y: null }));
  bind('btn-pet-clear-image', () => patch({ customImage: '' }));
  bind('btn-pet-pick-image', async () => {
    const p = await window.api.petPickImage();
    if (p) await patch({ customImage: p });
  });

  // 任务状态外发（供 VibeCute 等桌面陪伴应用读取）
  const seToggle = document.getElementById('session-events-toggle');
  if (seToggle) {
    window.api.sessionEventsGet().then((v) => { seToggle.checked = !!v; });
    seToggle.addEventListener('change', async () => { await window.api.sessionEventsSet(seToggle.checked); });
  }
  const sePath = document.getElementById('session-events-path');
  if (sePath) window.api.sessionEventsPath().then((p) => { sePath.textContent = p ? '事件文件：' + p : ''; });
  bind('btn-session-events-clear', async () => { await window.api.sessionEventsClear(); });
}

/* ================= 长期记忆设置 ================= */
function initMemorySettings() {
  const toggle = document.getElementById('memory-toggle');
  const btn = document.getElementById('btn-view-memory');
  const modal = document.getElementById('memory-modal');
  const close = document.getElementById('btn-memory-close');
  const list = document.getElementById('memory-list');
  if (!toggle) return;

  window.api.aiGetMemoryEnabled().then((enabled) => { toggle.checked = !!enabled; });
  toggle.addEventListener('change', async () => {
    await window.api.aiSetMemoryEnabled(toggle.checked);
  });

  if (btn && modal && list) {
    btn.addEventListener('click', async () => {
      modal.classList.remove('hidden');
      await renderMemoryList();
    });
  }
  if (close && modal) {
    close.addEventListener('click', () => modal.classList.add('hidden'));
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
  }

  const clearBtn = document.getElementById('btn-clear-memory');
  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      if (!confirm('确定要清空所有对话记忆吗？此操作不可撤销。')) return;
      await window.api.memoryClear('user', null);
      if (list) await renderMemoryList();
    });
  }

  async function renderMemoryList() {
    const entries = await window.api.memoryGet('user');
    if (!entries || !entries.length) {
      list.innerHTML = '<div class="empty">暂无自动提炼的记忆</div>';
      return;
    }
    list.innerHTML = '';
    entries.forEach((item) => {
      const row = document.createElement('div');
      row.className = 'memory-item';
      const meta = [];
      if (item.category) meta.push(item.category);
      if (item.updatedAt) meta.push(new Date(item.updatedAt).toLocaleString());
      row.innerHTML = `
        <div class="memory-text">
          <div>${escapeHtml(item.content)}</div>
          <div class="memory-meta">${escapeHtml(meta.join(' · '))}</div>
        </div>
        <button class="memory-del">删除</button>
      `;
      row.querySelector('.memory-del').addEventListener('click', async () => {
        await window.api.memoryDelete('user', null, item.id);
        await renderMemoryList();
      });
      list.appendChild(row);
    });
  }
}

/* ================= AI 语音设置（本地 / MiniMax / 自定义） ================= */
let voiceConfig = {
  enabled: false,
  provider: 'local',
  apiKey: '',
  baseUrl: '',
  voiceId: '',
  voiceName: '',
  model: 'speech-2.8-turbo',
  speed: 1.0,
  customModel: '',
};

function base64ToBlob(base64, mime) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = reader.result;
      const idx = typeof dataUrl === 'string' ? dataUrl.indexOf(',') : -1;
      resolve(idx >= 0 ? dataUrl.slice(idx + 1) : '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function isVoiceOn() {
  if (voiceConfig.provider === 'local') return !!voiceConfig.localEnabled;
  if (voiceConfig.provider === 'minimax') return !!voiceConfig.minimaxEnabled;
  return !!voiceConfig.customEnabled;
}

async function speakText(text, { bypassEnabled = false } = {}) {
  if (!bypassEnabled && !isVoiceOn()) return;
  if (!text) return;
  const clean = String(text).trim();
  if (!clean) return;
  // 只播放「当前保存的 provider」对应的声音，不与其他 provider 混播：
  // 选了本地就只播本地；选了海螺/自定义就只播云端。云端失败不再回退本地，
  // 避免海螺音频还在响、本地声又叠加进来 = 两个声音同时出现。
  if (voiceConfig.provider !== 'local') {
    try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch (_) {}
  }
  try {
    if (voiceConfig.provider === 'local') {
      await speakLocal(clean);
    } else if (voiceConfig.provider === 'minimax') {
      await speakMinimax(clean);
    } else {
      await speakCustom(clean);
    }
  } catch (e) {
    console.error('speak failed', e);
    // 不回退到本地语音：保证只播放选中的那一路，失败就静默跳过
  }
}

function speakLocal(text) {
  if (!window.speechSynthesis) throw new Error('当前系统不支持本地语音合成');
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'zh-CN';
  utter.rate = 1;
  const voices = window.speechSynthesis.getVoices() || [];
  const savedId = voiceConfig.voiceId;
  let voice = null;
  if (savedId) voice = voices.find((v) => v.voiceURI === savedId);
  if (!voice) voice = voices.find((v) => String(v.lang || '').toLowerCase().startsWith('zh'));
  if (voice) utter.voice = voice;
  return new Promise((resolve, reject) => {
    utter.onend = resolve;
    utter.onerror = () => reject(new Error('本地语音播放失败'));
    window.speechSynthesis.speak(utter);
  });
}

async function speakMinimax(text) {
  const resp = await window.api.aiVoiceTTS({ text, config: voiceConfig });
  if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'TTS 请求失败');
  return playAudioBase64(resp.audioBase64, resp.mime);
}

async function speakCustom(text) {
  const resp = await window.api.aiVoiceTTS({ text, config: voiceConfig });
  if (!resp || !resp.ok) throw new Error((resp && resp.error) || 'TTS 请求失败');
  return playAudioBase64(resp.audioBase64, resp.mime);
}

function playAudioBase64(audioBase64, mime) {
  if (!audioBase64 || typeof audioBase64 !== 'string') throw new Error('响应中未找到音频内容');
  const blob = base64ToBlob(audioBase64, mime || 'audio/mp3');
  const audioSrc = URL.createObjectURL(blob);
  const a = new Audio(audioSrc);
  a.playbackRate = 1;
  return new Promise((resolve, reject) => {
    a.onended = resolve;
    a.onerror = () => reject(new Error('音频播放失败'));
    a.play().catch(reject);
  });
}

function fillSelectOptions(selectEl, list, selectedId, placeholder) {
  if (!selectEl) return;
  const opts = Array.isArray(list) ? list : [];
  selectEl.innerHTML = (placeholder ? `<option value="">${escapeHtml(placeholder)}</option>` : '') +
    opts.map((o) => `<option value="${escapeHtml(o.id)}">${escapeHtml(o.name || o.id)}</option>`).join('');
  if (selectedId) selectEl.value = selectedId;
}

function setupApiKeyToggle(inputId, btnId) {
  const input = document.getElementById(inputId);
  const btn = document.getElementById(btnId);
  if (!input || !btn) return;
  btn.addEventListener('click', () => {
    const showing = input.type === 'text';
    input.type = showing ? 'password' : 'text';
    btn.textContent = showing ? '👁' : '🙈';
  });
}

function updateKeyHint(hintEl, hasKey) {
  if (!hintEl) return;
  if (hasKey) {
    hintEl.classList.remove('hidden');
    hintEl.textContent = '已保存 API Key（圆点为已保存内容，点眼睛可查看）';
  } else {
    hintEl.classList.add('hidden');
  }
}

async function initVoiceSettings() {
  try { voiceConfig = await window.api.aiVoiceConfigGet(); } catch (e) { voiceConfig = { ...voiceConfig }; }

  const localEnabledToggle = document.getElementById('voice-local-enabled');
  const minimaxEnabledToggle = document.getElementById('voice-minimax-enabled');
  const customEnabledToggle = document.getElementById('voice-custom-enabled');
  const tabs = document.querySelectorAll('.voice-tab');
  const panels = document.querySelectorAll('.voice-panel');
  const fetchStatus = document.getElementById('voice-fetch-status');
  const testStatus = document.getElementById('voice-test-status');
  const saveBtn = document.getElementById('btn-voice-save');

  // 本地元素
  const localVoiceSelect = document.getElementById('voice-local-voice');

  // MiniMax 元素
  const minimaxApiKey = document.getElementById('voice-minimax-apikey');
  const minimaxKeyHint = document.getElementById('voice-minimax-key-hint');
  const minimaxVoiceSelect = document.getElementById('voice-minimax-voiceid');
  const minimaxModelSelect = document.getElementById('voice-minimax-model');
  const minimaxSpeed = document.getElementById('voice-minimax-speed');
  const minimaxSpeedVal = document.getElementById('voice-minimax-speed-val');
  const fetchVoicesBtn = document.getElementById('btn-voice-fetch-voices');

  // 自定义元素
  const customApiKey = document.getElementById('voice-custom-apikey');
  const customKeyHint = document.getElementById('voice-custom-key-hint');
  const customBaseUrl = document.getElementById('voice-custom-baseurl');
  const customModelSelect = document.getElementById('voice-custom-model');
  const fetchCustomModelsBtn = document.getElementById('btn-voice-custom-fetch-models');

  // 各来源独立开关
  if (localEnabledToggle) localEnabledToggle.checked = !!voiceConfig.localEnabled;
  if (minimaxEnabledToggle) minimaxEnabledToggle.checked = !!voiceConfig.minimaxEnabled;
  if (customEnabledToggle) customEnabledToggle.checked = !!voiceConfig.customEnabled;

  // 选项卡切换
  let activeProvider = voiceConfig.provider || 'local';
  function switchProvider(p) {
    activeProvider = p;
    tabs.forEach((t) => t.classList.toggle('active', t.dataset.provider === p));
    panels.forEach((panel) => panel.classList.toggle('active', panel.id === `voice-panel-${p}`));
  }
  tabs.forEach((tab) => tab.addEventListener('click', () => switchProvider(tab.dataset.provider)));
  switchProvider(activeProvider);

  // 本地语音列表
  function refreshLocalVoices() {
    if (!window.speechSynthesis) return;
    const voices = window.speechSynthesis.getVoices() || [];
    const zhVoices = voices.filter((v) => String(v.lang || '').toLowerCase().startsWith('zh'));
    const list = (zhVoices.length ? zhVoices : voices).map((v) => ({ id: v.voiceURI, name: `${v.name} (${v.lang})` }));
    fillSelectOptions(localVoiceSelect, list, voiceConfig.voiceId, '系统默认');
  }
  if (window.speechSynthesis) {
    refreshLocalVoices();
    window.speechSynthesis.onvoiceschanged = refreshLocalVoices;
  }

  // MiniMax 默认值
  if (minimaxApiKey) minimaxApiKey.value = voiceConfig.minimaxKey || '';
  if (minimaxModelSelect) minimaxModelSelect.value = voiceConfig.model || 'speech-2.8-turbo';
  if (minimaxSpeed) minimaxSpeed.value = Number(voiceConfig.speed) || 1.0;
  if (minimaxSpeedVal) minimaxSpeedVal.textContent = (Number(voiceConfig.speed) || 1.0).toFixed(1) + 'x';
  updateKeyHint(minimaxKeyHint, voiceConfig.minimaxKey);
  setupApiKeyToggle('voice-minimax-apikey', 'voice-minimax-apikey-toggle');

  // MiniMax 音色下拉：先填内置推荐，选中已保存项
  const curatedVoices = (await window.api.aiVoiceDefaultVoices()) || [];
  fillSelectOptions(minimaxVoiceSelect, curatedVoices, voiceConfig.voiceId, '请选择音色');

  // MiniMax 拉取音色
  if (fetchVoicesBtn) {
    fetchVoicesBtn.addEventListener('click', async () => {
      fetchStatus.textContent = '';
      const key = minimaxApiKey ? minimaxApiKey.value.trim() : '';
      if (!key) { fetchStatus.textContent = '请先填写 MiniMax API Key'; return; }
      fetchVoicesBtn.disabled = true; fetchVoicesBtn.textContent = '拉取中…';
      try {
        const r = await window.api.aiVoiceFetchVoices(key, 'https://api.minimax.chat/v1');
        fetchVoicesBtn.disabled = false; fetchVoicesBtn.textContent = '拉取我的音色';
        if (r.ok && Array.isArray(r.voices) && r.voices.length) {
          fillSelectOptions(minimaxVoiceSelect, r.voices, voiceConfig.voiceId, '请选择音色');
          fetchStatus.textContent = `已拉取 ${r.voices.length} 个音色（来自接口）`;
        } else {
          fetchStatus.textContent = `拉取失败：${r.error || '未知错误'}。已保留内置推荐音色。`;
        }
      } catch (e) {
        fetchVoicesBtn.disabled = false; fetchVoicesBtn.textContent = '拉取我的音色';
        fetchStatus.textContent = '拉取失败：' + (e && e.message ? e.message : String(e)) + '。已保留内置推荐音色。';
      }
    });
  }

  // MiniMax 语速
  if (minimaxSpeed && minimaxSpeedVal) {
    minimaxSpeed.addEventListener('input', () => {
      minimaxSpeedVal.textContent = Number(minimaxSpeed.value).toFixed(1) + 'x';
    });
  }

  // 自定义默认值
  if (customApiKey) customApiKey.value = voiceConfig.customKey || '';
  if (customBaseUrl) customBaseUrl.value = voiceConfig.baseUrl || '';
  updateKeyHint(customKeyHint, voiceConfig.customKey);
  setupApiKeyToggle('voice-custom-apikey', 'voice-custom-apikey-toggle');
  fillSelectOptions(customModelSelect, [], voiceConfig.customModel, '请选择模型');

  // 自定义拉取模型
  if (fetchCustomModelsBtn) {
    fetchCustomModelsBtn.addEventListener('click', async () => {
      fetchStatus.textContent = '';
      const key = customApiKey ? customApiKey.value.trim() : '';
      const base = customBaseUrl ? customBaseUrl.value.trim() : '';
      if (!key) { fetchStatus.textContent = '请先填写 API Key'; return; }
      if (!base) { fetchStatus.textContent = '请先填写 API 地址'; return; }
      fetchCustomModelsBtn.disabled = true; fetchCustomModelsBtn.textContent = '拉取中…';
      try {
        const r = await window.api.aiVoiceFetchModels(key, base);
        fetchCustomModelsBtn.disabled = false; fetchCustomModelsBtn.textContent = '拉取模型';
        if (r.ok && Array.isArray(r.models) && r.models.length) {
          fillSelectOptions(customModelSelect, r.models, voiceConfig.customModel, '请选择模型');
          fetchStatus.textContent = `已拉取 ${r.models.length} 个模型（来自接口）`;
        } else {
          fetchStatus.textContent = `拉取失败：${r.error || '未知错误'}`;
        }
      } catch (e) {
        fetchCustomModelsBtn.disabled = false; fetchCustomModelsBtn.textContent = '拉取模型';
        fetchStatus.textContent = '拉取失败：' + (e && e.message ? e.message : String(e));
      }
    });
  }

  // —— 语音识别（STT）独立配置 ——
  const sttEnabledToggle = document.getElementById('voice-stt-enabled');
  const sttTabs = document.querySelectorAll('.voice-stt-tab');
  const sttPanels = document.querySelectorAll('.voice-stt-panel');
  const sttBaseUrl = document.getElementById('voice-stt-baseurl');
  const sttApiKey = document.getElementById('voice-stt-apikey');
  const sttModelSelect = document.getElementById('voice-stt-model');
  const sttFetchModelsBtn = document.getElementById('btn-voice-stt-fetch-models');
  const sttLangSelect = document.getElementById('voice-stt-lang');

  if (sttEnabledToggle) sttEnabledToggle.checked = !!voiceConfig.sttEnabled;
  let activeSttProvider = voiceConfig.sttProvider || 'openai';
  function switchSttProvider(p) {
    activeSttProvider = p;
    sttTabs.forEach((t) => t.classList.toggle('active', t.dataset.sttProvider === p));
    sttPanels.forEach((panel) => {
      const on = panel.id === `voice-stt-panel-${p}`;
      panel.classList.toggle('active', on);
      panel.classList.toggle('hidden', !on); // .hidden 带 !important，不去掉面板永远不显示
    });
  }
  if (sttTabs.length) {
    sttTabs.forEach((tab) => tab.addEventListener('click', async () => {
      const p = tab.dataset.sttProvider;
      switchSttProvider(p);
      // 切换识别方式立即写盘，避免「选了本地但没点保存」仍走远程接口
      if (voiceConfig.sttProvider === p) return;
      try {
        voiceConfig = await window.api.aiVoiceConfigSet({
          ...voiceConfig,
          sttProvider: p,
          sttEnabled: sttEnabledToggle ? sttEnabledToggle.checked : !!voiceConfig.sttEnabled,
        });
        if (sttStatus) sttStatus.textContent = p === 'local'
          ? '✓ 已切换到本地离线听写（无需 API Key / 模型名）'
          : '✓ 已切换识别方式';
      } catch (e) {
        if (sttStatus) sttStatus.textContent = '切换保存失败：' + (e && e.message ? e.message : String(e));
      }
    }));
    switchSttProvider(activeSttProvider);
  }
  if (sttBaseUrl) sttBaseUrl.value = voiceConfig.sttBaseUrl || '';
  if (sttApiKey) sttApiKey.value = voiceConfig.sttKey || '';
  setupApiKeyToggle('voice-stt-apikey', 'voice-stt-apikey-toggle');
  fillSelectOptions(sttModelSelect, [], voiceConfig.sttModel, '请选择模型');
  if (sttLangSelect) sttLangSelect.value = voiceConfig.sttLang || 'zh-CN';

  const sttStatus = document.getElementById('voice-stt-status');

  if (sttFetchModelsBtn) {
    sttFetchModelsBtn.addEventListener('click', async () => {
      sttStatus.textContent = '';
      if (activeSttProvider !== 'openai') { sttStatus.textContent = (activeSttProvider === 'local' ? '本地识别无需拉取模型' : 'MiniMax 原生识别无需拉取模型'); return; }
      const key = sttApiKey ? sttApiKey.value.trim() : '';
      const base = sttBaseUrl ? sttBaseUrl.value.trim() : '';
      if (!key) { sttStatus.textContent = '请先填写 API Key'; return; }
      if (!base) { sttStatus.textContent = '请先填写接口地址'; return; }
      sttFetchModelsBtn.disabled = true; sttFetchModelsBtn.textContent = '拉取中…';
      try {
        const r = await window.api.aiVoiceFetchModels(key, base);
        sttFetchModelsBtn.disabled = false; sttFetchModelsBtn.textContent = '拉取模型';
        if (r.ok && Array.isArray(r.models) && r.models.length) {
          fillSelectOptions(sttModelSelect, r.models, voiceConfig.sttModel, '请选择模型');
          sttStatus.textContent = `已拉取 ${r.models.length} 个模型（来自接口）`;
        } else {
          sttStatus.textContent = `拉取失败：${r.error || '未知错误'}`;
        }
      } catch (e) {
        sttFetchModelsBtn.disabled = false; sttFetchModelsBtn.textContent = '拉取模型';
        sttStatus.textContent = '拉取失败：' + (e && e.message ? e.message : String(e));
      }
    });
  }

  // 保存
  if (saveBtn) {
    saveBtn.addEventListener('click', async () => {
      const localSel = localVoiceSelect ? localVoiceSelect.selectedOptions[0] : null;
      const mSel = minimaxVoiceSelect ? minimaxVoiceSelect.selectedOptions[0] : null;
      const newCfg = {
        provider: activeProvider,
        localEnabled: localEnabledToggle ? localEnabledToggle.checked : false,
        minimaxEnabled: minimaxEnabledToggle ? minimaxEnabledToggle.checked : false,
        customEnabled: customEnabledToggle ? customEnabledToggle.checked : false,
        // 始终带上各来源的配置，避免从某一来源保存时清掉其它来源的开关/信息
        minimaxKey: minimaxApiKey ? minimaxApiKey.value.trim() : (voiceConfig.minimaxKey || ''),
        customKey: customApiKey ? customApiKey.value.trim() : (voiceConfig.customKey || ''),
        baseUrl: customBaseUrl ? customBaseUrl.value.trim() : (voiceConfig.baseUrl || ''),
        customModel: customModelSelect ? customModelSelect.value : (voiceConfig.customModel || ''),
        model: minimaxModelSelect ? minimaxModelSelect.value : (voiceConfig.model || 'speech-2.8-turbo'),
        speed: minimaxSpeed ? Number(minimaxSpeed.value) : (voiceConfig.speed || 1.0),
        // —— STT 独立字段（与 TTS 解耦）——
        sttEnabled: sttEnabledToggle ? sttEnabledToggle.checked : false,
        sttProvider: activeSttProvider,
        sttBaseUrl: sttBaseUrl ? sttBaseUrl.value.trim() : (voiceConfig.sttBaseUrl || ''),
        sttKey: sttApiKey ? sttApiKey.value.trim() : (voiceConfig.sttKey || ''),
        sttModel: sttModelSelect ? sttModelSelect.value : (voiceConfig.sttModel || ''),
        sttLang: sttLangSelect ? sttLangSelect.value : (voiceConfig.sttLang || 'zh-CN'),
        voiceId: activeProvider === 'local'
          ? (localVoiceSelect ? localVoiceSelect.value : (voiceConfig.voiceId || ''))
          : (activeProvider === 'minimax'
              ? (minimaxVoiceSelect ? minimaxVoiceSelect.value : (voiceConfig.voiceId || ''))
              : (voiceConfig.voiceId || '')),
        voiceName: activeProvider === 'local'
          ? (localSel ? localSel.textContent : (voiceConfig.voiceName || ''))
          : (activeProvider === 'minimax'
              ? (mSel ? mSel.textContent : (voiceConfig.voiceName || ''))
              : (voiceConfig.voiceName || '')),
      };
      try {
        voiceConfig = await window.api.aiVoiceConfigSet(newCfg);
        testStatus.textContent = '✓ 语音设置已保存';
        if (minimaxApiKey) minimaxApiKey.value = voiceConfig.minimaxKey || '';
        if (customApiKey) customApiKey.value = voiceConfig.customKey || '';
        updateKeyHint(minimaxKeyHint, voiceConfig.minimaxKey);
        updateKeyHint(customKeyHint, voiceConfig.customKey);
      } catch (e) { testStatus.textContent = '保存失败：' + (e && e.message ? e.message : String(e)); }
    });
  }

  // 测试语音
  const testBtn = document.getElementById('btn-voice-test');
  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      testStatus.textContent = '正在播放测试语音…';
      try {
        await speakText('你好，我是 AI Copilot 的语音助手。', { bypassEnabled: true });
        testStatus.textContent = '✓ 测试语音已播放';
      } catch (e) { testStatus.textContent = '测试失败：' + (e && e.message ? e.message : String(e)); }
    });
  }
}

/* ================= MCP 服务器配置 ================= */
const mcpState = { servers: [], status: [], editing: null };

// MCP 市场模板：用户选择后自动填充启动命令，只需填必要参数
const MCP_MARKET_TEMPLATES = [
  {
    id: 'fetch',
    name: 'Fetch',
    category: '常用',
    icon: '🌐',
    desc: '让 AI 助手获取任意网页内容（社区 Node 实现 mcp-fetch）。无需 API Key，首次运行会自动下载依赖。',
    command: 'npx',
    args: ['-y', 'mcp-fetch'],
    env: {},
    params: []
  },
  {
    id: 'filesystem',
    name: '文件系统',
    category: '常用',
    icon: '📁',
    desc: '让 AI 助手读取、写入指定目录下的文件。请填入允许访问的目录。',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '{{path}}'],
    env: {},
    params: [
      { key: 'path', label: '允许访问的目录', placeholder: '/Users/你的用户名/Documents', required: true, type: 'dir' }
    ]
  },
  {
    id: 'github',
    name: 'GitHub',
    category: '开发',
    icon: '🐙',
    desc: '查询仓库、Issue、PR，读写文件，执行 GitHub 自动化操作。',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: '{{token}}' },
    params: [
      { key: 'token', label: 'GitHub Personal Access Token', placeholder: 'ghp_...', required: true, type: 'password' }
    ]
  },
  {
    id: 'brave-search',
    name: 'Brave 搜索',
    category: '搜索',
    icon: '🔍',
    desc: '让 AI 助手使用 Brave Search API 搜索互联网。',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-brave-search'],
    env: { BRAVE_API_KEY: '{{key}}' },
    params: [
      { key: 'key', label: 'Brave API Key', placeholder: 'BS...', required: true, type: 'password' }
    ]
  },
  {
    id: 'sqlite',
    name: 'SQLite',
    category: '数据库',
    icon: '🗄️',
    desc: '让 AI 助手查询本地 SQLite 数据库。',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-sqlite', '--db-path', '{{dbPath}}'],
    env: {},
    params: [
      { key: 'dbPath', label: '数据库文件路径', placeholder: '/Users/.../data.db', required: true }
    ]
  },
  {
    id: 'postgres',
    name: 'PostgreSQL',
    category: '数据库',
    icon: '🐘',
    desc: '让 AI 助手查询 PostgreSQL 数据库。',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-postgres', '{{connectionUrl}}'],
    env: {},
    params: [
      { key: 'connectionUrl', label: '数据库连接字符串', placeholder: 'postgresql://user:pass@localhost/db', required: true, type: 'password' }
    ]
  },
  {
    id: 'github-bailian',
    name: 'GitHub（阿里云百炼）',
    category: '开发',
    icon: '🐙',
    transport: 'sse',
    desc: '通过阿里云百炼托管的 GitHub MCP 服务连接 GitHub，无需本地运行 npx，只需填写阿里云 DashScope API Key。',
    baseUrl: 'https://dashscope.aliyuncs.com/api/v1/mcps/gitHub/sse',
    headers: { Authorization: 'Bearer ${DASHSCOPE_API_KEY}' },
    env: {},
    params: [
      { key: 'DASHSCOPE_API_KEY', label: 'DashScope API Key', placeholder: 'sk-...', required: true, type: 'password' }
    ]
  },
  {
    id: 'desktop-commander',
    name: 'Desktop Commander',
    category: '文件处理',
    icon: '🖥️',
    desc: '本地文件整理与编写全能工具：终端命令、文件读写/搜索/移动、外科手术式代码编辑（精确替换）、ripgrep 内容搜索，并原生支持 Excel/PDF/DOCX 读写。建议首次使用后在配置中限制 allowedDirectories 到指定目录。',
    command: 'npx',
    args: ['-y', '@wonderwhy-er/desktop-commander'],
    env: {},
    params: []
  },
  {
    id: 'excel',
    name: 'Excel 表格',
    category: '文件处理',
    icon: '📊',
    desc: '让 AI 助手创建、读取、修改和格式化 Excel 表格（.xlsx），支持公式、图表、数据校验，无需安装 Microsoft Excel。',
    command: 'npx',
    args: ['-y', 'excel-mcp-server'],
    env: {},
    params: []
  },
  {
    id: 'markdownify',
    name: 'Markdownify 文档转换',
    category: '文件处理',
    icon: '📝',
    desc: '将 PDF、Office 文档（Word/PPT/Excel）、图片、音频、网页等内容转换为 Markdown，方便 AI 阅读和后续编写。无需 API Key。',
    command: 'npx',
    args: ['-y', 'mcp-markdownify-server'],
    env: {},
    params: []
  },
  {
    id: 'rea',
    name: 'REA 逆向工程',
    category: '开发',
    icon: '🔬',
    desc: 'Reverse Engineer Anything（rea）——让 AI 助手具备逆向工程能力：分析 PE / ELF / Mach-O 二进制、APK / Flutter、固件、WASM、Web 打包产物等。无需 API Key，首次运行会自动下载依赖（约数百 MB，首次稍慢）。深度原生分析（Hopper / Ghidra / IDA）与 Android / 浏览器场景为可选能力。内置工具较多（170+），弱模型可能吃力，建议用云端强模型。',
    command: 'npx',
    args: ['-y', 'rea-agents@latest', '--mcp'],
    env: {},
    params: []
  }
];

let mcpMarketSelected = null;

function $m(id) { return document.getElementById(id); }

function mcpStatusMeta(st) {
  switch (st) {
    case 'ready': return { text: '已连接', cls: 'ok' };
    case 'connecting': return { text: '连接中…', cls: 'wait' };
    case 'error': return { text: '连接失败', cls: 'err' };
    case 'disabled': return { text: '已禁用', cls: 'off' };
    case 'stopped': return { text: '已停止', cls: 'off' };
    default: return { text: '未连接', cls: 'off' };
  }
}

function renderMcpList() {
  const listEl = $m('mcp-list');
  const emptyEl = $m('mcp-empty');
  const countEl = $m('mcp-count');
  if (!listEl) return;
  listEl.innerHTML = '';
  if (emptyEl) emptyEl.style.display = mcpState.servers.length ? 'none' : 'block';
  if (countEl) countEl.textContent = mcpState.servers.length;

  mcpState.servers.forEach((s) => {
    const st = mcpState.status.find((x) => x.id === s.id || x.name === s.name) || {};
    const meta = mcpStatusMeta(s.enabled === false ? 'disabled' : (st.status || 'idle'));

    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'profile-main';

    const name = document.createElement('div');
    name.className = 'profile-name';
    name.textContent = s.name;
    const dot = document.createElement('span');
    dot.className = 'mcp-status ' + meta.cls;
    dot.textContent = meta.text + (st.toolCount ? ` · ${st.toolCount} 个工具` : '');
    name.appendChild(dot);

    const sub = document.createElement('div');
    sub.className = 'profile-sub';
    sub.textContent = (s.transport === 'sse' ? (s.baseUrl || '') : `${s.command} ${(s.args || []).join(' ')}`).trim().slice(0, 120);
    main.append(name, sub);

    if (st.status === 'error' && st.error) {
      const err = document.createElement('div');
      err.className = 'mcp-error';
      err.textContent = String(st.error).slice(0, 300);
      main.appendChild(err);
    } else if (st.tools && st.tools.length) {
      const tools = document.createElement('div');
      tools.className = 'mcp-tools';
      tools.textContent = '工具：' + st.tools.map((t) => t.name).join('、').slice(0, 240);
      main.appendChild(tools);
    }

    const ops = document.createElement('div');
    ops.className = 'profile-ops';
    // 「更新」：仅 stdio（npm 包型）服务器显示，置于「编辑」前
    let updBtn = null;
    if (s.transport === 'stdio') {
      updBtn = document.createElement('button');
      updBtn.textContent = '更新';
      updBtn.addEventListener('click', () => openMcpUpdateModal(s));
    }
    const editBtn = document.createElement('button');
    editBtn.textContent = '编辑';
    editBtn.addEventListener('click', () => openMcpEditor(s));
    const delBtn = document.createElement('button');
    delBtn.textContent = '删除';
    delBtn.className = 'del';
    delBtn.addEventListener('click', async () => {
      const r = await window.api.mcpDelete(s.id);
      if (r.ok) { mcpState.servers = r.servers; mcpState.status = r.status; renderMcpList(); }
    });
    // 运行中显示「停止服务」，已停止 / 禁用 / 出错显示「启动」（复用 mcp-save 切换 enabled + 增量 kill 关闭子进程）
    if (['ready', 'idle', 'connecting'].includes(st.status)) {
      const stopBtn = document.createElement('button');
      stopBtn.textContent = '停止服务';
      stopBtn.addEventListener('click', () => toggleMcpServer(s, false));
      ops.append(...(updBtn ? [updBtn] : []), editBtn, stopBtn, delBtn);
    } else {
      const startBtn = document.createElement('button');
      startBtn.textContent = '启动';
      startBtn.addEventListener('click', () => toggleMcpServer(s, true));
      ops.append(...(updBtn ? [updBtn] : []), editBtn, startBtn, delBtn);
    }
    li.append(main, ops);
    listEl.appendChild(li);
  });
}

// 启停单个 MCP 服务器：切换 enabled 后 mcp-save 会触发 connectFromConfig 增量重连 / kill 子进程
async function toggleMcpServer(server, enable) {
  const r = await window.api.mcpSave({ ...server, enabled: enable });
  if (r.ok) await refreshMcpState();
  else console.error('MCP 启停失败：' + r.error);
}

function toggleMcpTransport() {
  const t = $m('m-transport').value;
  $m('m-stdio-fields').classList.toggle('hidden', t !== 'stdio');
  $m('m-sse-fields').classList.toggle('hidden', t !== 'sse');
}

/* ---- MCP 服务器更新（npm 包型）：检查 / 安装进度 / 回退 ---- */
const mcpUpdateModal = document.getElementById('mcp-update-modal');
const muName = document.getElementById('mu-name');
const muPkg = document.getElementById('mu-pkg');
const muVersions = document.getElementById('mu-versions');
const muStatus = document.getElementById('mu-status');
const muLog = document.getElementById('mu-log');
const muVersionSel = document.getElementById('mu-version-sel');
const muRollbackRow = document.getElementById('mu-rollback-row');
const btnMuUpdate = document.getElementById('btn-mu-update');
const btnMuRollback = document.getElementById('btn-mu-rollback');
const btnMuClose = document.getElementById('btn-mu-close');
let mcpUpdateServer = null;
let mcpUpdateBusy = false;

function appendMuLog(line) {
  if (!muLog) return;
  muLog.classList.remove('hidden');
  const div = document.createElement('div');
  div.textContent = line;
  muLog.appendChild(div);
  muLog.scrollTop = muLog.scrollHeight;
}

async function refreshMcpUpdateInfo() {
  if (!mcpUpdateServer) return;
  muVersions.textContent = '正在查询版本信息…';
  muStatus.textContent = '';
  const r = await window.api.mcpUpdateCheck(mcpUpdateServer.id);
  if (!r || !r.ok) {
    muVersions.textContent = '';
    muStatus.textContent = '查询失败：' + ((r && r.error) || '未知错误');
    if (btnMuUpdate) btnMuUpdate.disabled = true;
    if (muRollbackRow) muRollbackRow.style.display = 'none';
    return;
  }
  if (!r.supported) {
    muVersions.textContent = '';
    muStatus.textContent = r.reason || '该服务器不支持在线更新';
    if (btnMuUpdate) btnMuUpdate.disabled = true;
    if (muRollbackRow) muRollbackRow.style.display = 'none';
    return;
  }
  muPkg.textContent = 'npm 包：' + r.pkg;
  const cur = r.localVersion || '未知（本机尚未缓存）';
  muVersions.textContent = `本地版本：${cur}　|　npm 最新：${r.latestVersion}${r.hasUpdate ? '　（有更新）' : '　（已是最新）'}`;
  muStatus.textContent = r.hasUpdate ? '点击下方「更新到最新版」开始更新；更新后启动配置会固定到具体版本。' : '';
  muVersionSel.innerHTML = '';
  (r.versions || []).forEach((v) => {
    if (r.localVersion && v === r.localVersion) return;
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = v;
    muVersionSel.appendChild(opt);
  });
  if (muRollbackRow) muRollbackRow.style.display = (r.versions && r.versions.length) ? '' : 'none';
  if (btnMuUpdate) btnMuUpdate.disabled = false;
}

function openMcpUpdateModal(s) {
  mcpUpdateServer = s;
  mcpUpdateBusy = false;
  muName.textContent = s.name;
  muPkg.textContent = ((s.command || '') + ' ' + (s.args || []).join(' ')).trim();
  muLog.innerHTML = '';
  muLog.classList.add('hidden');
  if (btnMuUpdate) btnMuUpdate.disabled = false;
  if (btnMuRollback) btnMuRollback.disabled = false;
  mcpUpdateModal.classList.remove('hidden');
  refreshMcpUpdateInfo();
}

async function runMcpUpdate(version) {
  if (!mcpUpdateServer || mcpUpdateBusy) return;
  mcpUpdateBusy = true;
  if (btnMuUpdate) btnMuUpdate.disabled = true;
  if (btnMuRollback) btnMuRollback.disabled = true;
  muLog.innerHTML = '';
  appendMuLog(version === 'latest' ? '开始更新到最新版…' : `开始回退到 ${version}…`);
  const r = await window.api.mcpUpdateInstall({ serverId: mcpUpdateServer.id, version });
  if (r && r.ok) {
    appendMuLog('✓ 完成：当前固定版本 ' + r.version);
    muStatus.textContent = '已更新到 ' + r.version + '，服务已重启。';
    if (r.servers) { mcpState.servers = r.servers; mcpState.status = r.status; renderMcpList(); }
  } else {
    appendMuLog('✗ 失败：' + ((r && r.error) || '未知错误'));
    muStatus.textContent = '操作失败：' + ((r && r.error) || '');
  }
  mcpUpdateBusy = false;
  if (btnMuUpdate) btnMuUpdate.disabled = false;
  if (btnMuRollback) btnMuRollback.disabled = false;
}

if (window.api.onMcpUpdateProgress) {
  window.api.onMcpUpdateProgress((d) => {
    if (mcpUpdateServer && d && d.serverId === mcpUpdateServer.id && d.line) appendMuLog(d.line);
  });
}
if (btnMuUpdate) btnMuUpdate.addEventListener('click', () => runMcpUpdate('latest'));
if (btnMuRollback) btnMuRollback.addEventListener('click', () => {
  const v = muVersionSel.value;
  if (v) runMcpUpdate(v);
});
if (btnMuClose) btnMuClose.addEventListener('click', () => {
  if (!mcpUpdateBusy) mcpUpdateModal.classList.add('hidden');
});
if (mcpUpdateModal) mcpUpdateModal.addEventListener('click', (e) => {
  if (e.target === mcpUpdateModal && !mcpUpdateBusy) mcpUpdateModal.classList.add('hidden');
});

function openMcpEditor(server) {
  mcpState.editing = server || null;
  const box = $m('mcp-editor');
  if (!box) return;
  $m('mcp-json-editor').classList.add('hidden');
  box.classList.remove('hidden');
  $m('mcp-editor-title').textContent = server ? `编辑：${server.name}` : '新增 MCP 服务器';
  $m('m-name').value = server ? server.name : '';
  const isSse = server && server.transport === 'sse';
  $m('m-transport').value = isSse ? 'sse' : 'stdio';
  $m('m-command').value = !isSse && server ? (server.command || '') : '';
  $m('m-args').value = !isSse && server ? (server.args || []).join('\n') : '';
  $m('m-cwd').value = !isSse && server ? (server.cwd || '') : '';
  $m('m-baseurl').value = isSse ? (server.baseUrl || '') : '';
  $m('m-headers').value = isSse
    ? Object.entries(server.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n')
    : '';
  $m('m-env').value = server
    ? Object.entries(server.env || {}).map(([k, v]) => `${k}=${v}`).join('\n')
    : '';
  $m('m-enabled').checked = server ? server.enabled !== false : true;
  $m('mcp-test-status').textContent = '';
  toggleMcpTransport();
  box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function collectMcpForm() {
  const transport = $m('m-transport').value;
  const name = $m('m-name').value.trim();
  const env = $m('m-env').value;
  const enabled = $m('m-enabled').checked;
  const id = mcpState.editing ? mcpState.editing.id : undefined;
  if (transport === 'sse') {
    const headers = {};
    $m('m-headers').value.split('\n').forEach((line) => {
      const t = line.trim();
      if (!t) return;
      const i = t.indexOf(':');
      if (i > 0) headers[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    });
    return { id, name, transport: 'sse', baseUrl: $m('m-baseurl').value.trim(), headers, env, enabled };
  }
  return {
    id, name, transport: 'stdio',
    command: $m('m-command').value.trim(),
    args: $m('m-args').value,
    env,
    cwd: $m('m-cwd').value.trim(),
    enabled,
  };
}

async function refreshMcpState() {
  try {
    const r = await window.api.mcpGet();
    mcpState.servers = r.servers || [];
    mcpState.status = r.status || [];
    renderMcpList();
  } catch (e) { /* ignore */ }
}

function interpolateMcpTemplate(str, values) {
  return String(str).replace(/\{\{([^}]+)\}\}/g, (_, key) => values[key] ?? '');
}

function renderMcpMarketList(filter = '', category = '') {
  const listEl = $m('mcp-market-list');
  if (!listEl) return;
  const term = filter.trim().toLowerCase();
  const items = MCP_MARKET_TEMPLATES.filter((t) => {
    if (category && t.category !== category) return false;
    if (!term) return true;
    return (t.name + t.desc + t.category).toLowerCase().includes(term);
  });
  listEl.innerHTML = '';
  if (!items.length) {
    listEl.innerHTML = '<p class="empty">未找到匹配的服务器模板</p>';
    return;
  }
  items.forEach((t) => {
    const card = document.createElement('div');
    card.className = 'mcp-market-card';
    card.innerHTML = `
      <div class="mcp-market-card-head">
        <span class="mcp-market-icon">${t.icon}</span>
        <div>
          <div class="mcp-market-name">${t.name}</div>
          <div class="mcp-market-category">${t.category}</div>
        </div>
      </div>
      <div class="mcp-market-desc">${t.desc}</div>
      <div class="mcp-market-cmd">${t.transport === 'sse' ? '🌐 远程 SSE：' + (t.baseUrl || '') : t.command + ' ' + t.args.join(' ').replace(/\{\{([^}]+)\}\}/g, '<$1>')}</div>
      <button class="btn small mcp-market-add" data-id="${t.id}">配置并添加</button>
    `;
    card.querySelector('.mcp-market-add').addEventListener('click', () => selectMcpMarketTemplate(t));
    listEl.appendChild(card);
  });
}

function selectMcpMarketTemplate(template) {
  mcpMarketSelected = template;
  const paramsBox = $m('mcp-market-params');
  const title = $m('mcp-market-params-title');
  const body = $m('mcp-market-params-body');
  const status = $m('mcp-market-status');
  if (!paramsBox) return;
  title.textContent = `配置：${template.icon} ${template.name}`;
  status.textContent = '';
  body.innerHTML = '';

  if (!template.params || !template.params.length) {
    body.innerHTML = '<p class="hint">该服务器无需额外参数，点击「添加并连接」即可。</p>';
  } else {
    template.params.forEach((p) => {
      const row = document.createElement('div');
      row.className = 'form-cell';
      row.style.marginBottom = '12px';
      const isDir = p.type === 'dir';
      const inputType = p.type === 'password' ? 'password' : 'text';
      row.innerHTML = `
        <label>${p.label}${p.required ? ' <span style="color:#e74c3c">*</span>' : ''}</label>
        <div class="param-input-row">
          <input id="mcp-market-param-${p.key}" type="${inputType}" placeholder="${p.placeholder || ''}" />
          ${isDir ? '<button type="button" class="btn small mcp-browse-dir" data-key="' + p.key + '">浏览…</button>' : ''}
        </div>
      `;
      body.appendChild(row);
    });
    // 绑定目录浏览按钮
    body.querySelectorAll('.mcp-browse-dir').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const key = btn.getAttribute('data-key');
        const picked = await window.api.selectFolder();
        if (picked) {
          const el = $m(`mcp-market-param-${key}`);
          if (el) el.value = picked;
        }
      });
    });
  }
  paramsBox.classList.remove('hidden');
  paramsBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function addMcpMarketTemplate() {
  const template = mcpMarketSelected;
  const status = $m('mcp-market-status');
  if (!template) { status.textContent = '请先选择一个模板'; status.className = 'fetch-status err'; return; }

  const values = {};
  for (const p of (template.params || [])) {
    const el = $m(`mcp-market-param-${p.key}`);
    const v = el ? el.value.trim() : '';
    if (p.required && !v) { status.textContent = `请填写 ${p.label}`; status.className = 'fetch-status err'; return; }
    values[p.key] = v;
  }

  const name = template.id;
  const exist = mcpState.servers.find((s) => s.name === name);

  let cfg;
  if (template.transport === 'sse') {
    cfg = {
      id: exist ? exist.id : undefined,
      name,
      transport: 'sse',
      baseUrl: template.baseUrl || '',
      headers: template.headers || {},
      // SSE 用 env 承载 ${KEY} 占位符的真实值（如 API Key）
      env: Object.fromEntries((template.params || []).map((p) => [p.key, values[p.key] || ''])),
      enabled: true,
    };
  } else {
    cfg = {
      id: exist ? exist.id : undefined,
      name,
      transport: 'stdio',
      command: template.command,
      args: (template.args || []).map((a) => interpolateMcpTemplate(a, values)),
      env: Object.fromEntries(Object.entries(template.env || {}).map(([k, v]) => [k, interpolateMcpTemplate(v, values)])),
      cwd: '',
      enabled: true,
    };
  }

  status.textContent = '正在保存并连接…';
  status.className = 'fetch-status';
  const r = await window.api.mcpSave(cfg);
  if (r.ok) {
    await refreshMcpState();
    status.className = 'fetch-status ok';
    status.textContent = '已添加并连接';
    $m('mcp-market-params').classList.add('hidden');
    mcpMarketSelected = null;
  } else {
    status.className = 'fetch-status err';
    status.textContent = '添加失败：' + r.error;
  }
}

function openMcpMarket() {
  $m('mcp-editor').classList.add('hidden');
  $m('mcp-json-editor').classList.add('hidden');
  $m('mcp-market').classList.remove('hidden');
  $m('mcp-market-search').value = '';
  $m('mcp-market-category').value = '';
  $m('mcp-market-params').classList.add('hidden');
  mcpMarketSelected = null;
  renderMcpMarketList();
  $m('mcp-market').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function closeMcpMarket() {
  $m('mcp-market').classList.add('hidden');
  $m('mcp-market-params').classList.add('hidden');
  mcpMarketSelected = null;
}

function initMcpSettings() {
  if (!$m('mcp-list')) return;
  refreshMcpState();

  $m('btn-new-mcp').addEventListener('click', () => openMcpEditor(null));
  $m('btn-mcp-cancel').addEventListener('click', () => $m('mcp-editor').classList.add('hidden'));
  $m('btn-mcp-browse-cwd').addEventListener('click', async () => {
    const picked = await window.api.selectFolder();
    if (picked) $m('m-cwd').value = picked;
  });
  $m('m-transport').addEventListener('change', toggleMcpTransport);

  // MCP 市场
  $m('btn-mcp-market').addEventListener('click', openMcpMarket);
  $m('btn-mcp-market-cancel').addEventListener('click', closeMcpMarket);
  $m('btn-mcp-market-params-cancel').addEventListener('click', () => {
    $m('mcp-market-params').classList.add('hidden');
    mcpMarketSelected = null;
  });
  $m('btn-mcp-market-add').addEventListener('click', addMcpMarketTemplate);
  $m('mcp-market-search').addEventListener('input', (e) => {
    renderMcpMarketList(e.target.value, $m('mcp-market-category').value);
  });
  $m('mcp-market-category').addEventListener('change', (e) => {
    renderMcpMarketList($m('mcp-market-search').value, e.target.value);
  });

  $m('btn-mcp-refresh').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = '连接中…';
    const r = await window.api.mcpRefresh();
    if (r.ok) mcpState.status = r.status;
    renderMcpList();
    btn.disabled = false; btn.textContent = '↻ 重新连接';
  });

  $m('btn-mcp-test').addEventListener('click', async () => {
    const cfg = collectMcpForm();
    const status = $m('mcp-test-status');
    if (cfg.transport === 'sse') {
      if (!cfg.baseUrl) { status.textContent = '请先填写服务地址'; status.className = 'fetch-status err'; return; }
    } else if (!cfg.command) {
      status.textContent = '请先填写启动命令'; status.className = 'fetch-status err'; return;
    }
    status.textContent = '正在连接并握手，请稍候…';
    status.className = 'fetch-status';
    const r = await window.api.mcpTest(cfg);
    if (r.ok) {
      status.className = 'fetch-status ok';
      status.textContent = `连接成功，发现 ${r.toolCount} 个工具：` +
        r.tools.map((t) => t.name).join('、').slice(0, 200);
    } else {
      status.className = 'fetch-status err';
      status.textContent = '连接失败：' + r.error;
    }
  });

  $m('btn-mcp-save').addEventListener('click', async () => {
    const cfg = collectMcpForm();
    const status = $m('mcp-test-status');
    if (!cfg.name) { status.textContent = '请填写服务器名称'; status.className = 'fetch-status err'; return; }
    if (cfg.transport === 'sse') {
      if (!cfg.baseUrl) { status.textContent = '请填写服务地址'; status.className = 'fetch-status err'; return; }
    } else if (!cfg.command) {
      status.textContent = '请填写启动命令'; status.className = 'fetch-status err'; return;
    }
    status.textContent = '保存并连接中…';
    status.className = 'fetch-status';
    const r = await window.api.mcpSave(cfg);
    if (r.ok) {
      await refreshMcpState();
      $m('mcp-editor').classList.add('hidden');
    } else {
      status.className = 'fetch-status err';
      status.textContent = '保存失败：' + r.error;
    }
  });

  // JSON 导入
  $m('btn-mcp-json').addEventListener('click', () => {
    $m('mcp-editor').classList.add('hidden');
    $m('mcp-json-editor').classList.remove('hidden');
    $m('mcp-json-status').textContent = '';
  });
  $m('btn-mcp-json-cancel').addEventListener('click', () => $m('mcp-json-editor').classList.add('hidden'));
  $m('btn-mcp-json-save').addEventListener('click', async () => {
    const status = $m('mcp-json-status');
    let data;
    try { data = JSON.parse($m('m-json').value); }
    catch (e) { status.className = 'fetch-status err'; status.textContent = 'JSON 解析失败：' + e.message; return; }
    const map = data.mcpServers || data;
    const entries = Object.entries(map).filter(([, v]) => v && typeof v === 'object');
    if (!entries.length) { status.className = 'fetch-status err'; status.textContent = '未找到有效的服务器配置'; return; }
    status.className = 'fetch-status';
    status.textContent = '导入中…';
    let ok = 0;
    for (const [name, v] of entries) {
      const exist = mcpState.servers.find((s) => s.name === name);
      // 直接把 Cherry Studio / Claude Desktop 的字段透传，由 normalizeMcpServer 判断 stdio / sse
      const r = await window.api.mcpSave({
        ...v,
        id: exist ? exist.id : undefined,
        name,
        enabled: v.isActive !== false && v.enabled !== false,
      });
      if (r.ok) ok++;
    }
    await refreshMcpState();
    status.className = 'fetch-status ok';
    status.textContent = `已导入 ${ok}/${entries.length} 个服务器`;
    if (ok === entries.length) $m('mcp-json-editor').classList.add('hidden');
  });

  if (window.api.onMcpStatusChanged) {
    window.api.onMcpStatusChanged((s) => { mcpState.status = s || []; renderMcpList(); });
  }
}

// 左下角版本号动态同步（从主进程读 package.json）
async function initAppVersion() {
  try {
    const v = await window.api.getAppVersion();
    const el = document.getElementById('footer-version');
    if (el && v) el.textContent = `AI Copilot · v${v}`;
  } catch (e) {}
}

/* ================= 自动更新 ================= */
let pendingUpdate = null; // { version, notes, dmgUrl, ... }

// 版本号右上角黄色更新提示点：发现更新显示，升级中/已最新隐藏
function setVersionUpdateDot(show) {
  const dot = document.getElementById('version-update-dot');
  if (!dot) return;
  if (show) dot.classList.remove('hidden'); else dot.classList.add('hidden');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}
function formatBytes(n) {
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
  return n + ' B';
}

// 是否可用增量升级：deltas 数组中存在 from === 当前版本，或旧版单一 deltaUrl 匹配
function hasMatchingDelta(res) {
  const cur = res && res.currentVersion;
  if (cur && Array.isArray(res && res.deltas)) {
    if (res.deltas.some((d) => d && d.from && d.from === cur)) return true;
  }
  return !!(res && res.deltaUrl && res.deltaFromVersion === cur);
}

function showSidebarUpdateBox(res) {
  const box = document.getElementById('sidebar-update-box');
  const sub = document.getElementById('sidebar-update-sub');
  const note = document.getElementById('sidebar-update-note');
  if (!box) return;
  if (sub) sub.textContent = `v${res.version} 可用（当前 v${res.currentVersion}）`;
  if (note) {
    const isDelta = hasMatchingDelta(res);
    note.textContent = isDelta
      ? '支持增量升级，点击「立即升级」一键更新。'
      : '点击「立即升级」下载并安装（完整包约 340MB）。';
  }
  const btn = document.getElementById('sidebar-update-now');
  if (btn) { btn.disabled = false; btn.textContent = '立即升级'; }
  box.classList.remove('hidden');
}

function hideSidebarUpdateBox() {
  const box = document.getElementById('sidebar-update-box');
  if (box) box.classList.add('hidden');
}

function revealInstall(res) {
  pendingUpdate = res;
  const ver = document.getElementById('update-version');
  const status = document.getElementById('update-status');
  const installBtn = document.getElementById('btn-install-update');
  const notes = document.getElementById('update-notes');
  if (ver) ver.textContent = 'v' + res.version;
  if (status) {
    const isDelta = hasMatchingDelta(res);
    status.textContent = isDelta ? '有可用更新（支持增量升级）' : '有可用更新';
    status.className = 'update-status has-update';
  }
  if (installBtn) installBtn.classList.remove('hidden');
  if (notes) {
    notes.innerHTML = '<strong>更新内容：</strong><br>' + escapeHtml(res.notes || '（未提供说明）');
    notes.classList.remove('hidden');
  }
  const card = document.getElementById('update-card');
  if (card) {
    card.classList.add('update-card-flash');
    setTimeout(() => card.classList.remove('update-card-flash'), 2000);
  }
}

async function initUpdater() {
  const ver = document.getElementById('update-version');
  if (ver) {
    try { ver.textContent = 'v' + (await window.api.getAppVersion()); } catch (e) {}
  }
  // 事件订阅（来自主进程的更新进度/结果）
  window.api.onUpdateAvailable((res) => {
    if (pendingUpdate && pendingUpdate.version === res.version) return; // 同版本已提示过，避免重复打扰
    showSidebarUpdateBox(res); revealInstall(res);
    setVersionUpdateDot(true); // 版本号右上角黄色点
  });
  window.api.onUpdateProgress((info) => {
    const wrap = document.getElementById('update-progress-wrap');
    const bar = document.getElementById('update-progress-bar');
    const text = document.getElementById('update-progress-text');
    const pct = info && typeof info.percent === 'number' ? info.percent : (typeof info === 'number' ? info : 0);
    if (wrap) wrap.classList.remove('hidden');
    if (bar) bar.style.width = pct + '%';
    if (text && info && typeof info.written === 'number' && info.total) {
      const speed = info.speedBps > 0 ? ` · ${formatBytes(info.speedBps)}/s` : '';
      text.textContent = `${formatBytes(info.written)} / ${formatBytes(info.total)} (${pct}%)${speed}`;
    }
  });
  window.api.onUpdateStage((s) => {
    const t = document.getElementById('update-progress-text');
    if (t) t.textContent = s;
  });
  window.api.onUpdateError((m) => {
    const status = document.getElementById('update-status');
    if (status) { status.textContent = '更新失败：' + m; status.className = 'update-status error'; }
    const wrap = document.getElementById('update-progress-wrap');
    if (wrap) wrap.classList.add('hidden');
    const installBtn = document.getElementById('btn-install-update');
    if (installBtn) installBtn.disabled = false;
    const sbtn = document.getElementById('sidebar-update-now');
    if (sbtn) { sbtn.disabled = false; sbtn.textContent = '立即升级'; }
    const manualWrap = document.getElementById('update-manual-wrap');
    const manualLink = document.getElementById('update-manual-link');
    if (manualWrap) manualWrap.classList.remove('hidden');
    if (manualLink && pendingUpdate && pendingUpdate.dmgUrl) {
      manualLink.href = pendingUpdate.dmgUrl;
      manualLink.textContent = 'GitHub 下载失败？点击手动下载 DMG';
    }
    // 一键清理坏缓存按钮：每次失败都复位为可点击
    const clearBtn = document.getElementById('btn-clear-update-cache');
    if (clearBtn) { clearBtn.disabled = false; clearBtn.textContent = '清理下载缓存并重试'; }
  });

  // 手动检查
  const checkBtn = document.getElementById('btn-check-update');
  if (checkBtn) checkBtn.addEventListener('click', async () => {
    const status = document.getElementById('update-status');
    checkBtn.disabled = true;
    if (status) { status.textContent = '正在检查…'; status.className = 'update-status'; }
    const res = await window.api.checkUpdate();
    checkBtn.disabled = false;
    if (res.error) {
      if (status) { status.textContent = '检查失败：' + res.error; status.className = 'update-status error'; }
      return;
    }
    if (res.updateAvailable) {
      showSidebarUpdateBox(res);
      revealInstall(res);
    } else if (status) {
      status.textContent = '已是最新版本（v' + res.currentVersion + '）';
      status.className = 'update-status ok';
      hideSidebarUpdateBox();
      setVersionUpdateDot(false); // 已最新，隐藏黄色点
    }
  });

  // 统一的「下载并安装」流程（设置卡片按钮 / 底部版本号升级按钮共用）
  async function startInstall() {
    if (!pendingUpdate || !pendingUpdate.dmgUrl) return;
    const status = document.getElementById('update-status');
    const wrap = document.getElementById('update-progress-wrap');
    const bar = document.getElementById('update-progress-bar');
    // 判断走增量还是完整包
    const curVer = await window.api.getAppVersion().catch(() => '');
    const isDelta = hasMatchingDelta({ ...pendingUpdate, currentVersion: curVer });
    if (status) {
      status.textContent = isDelta ? '正在下载增量更新…' : '正在下载完整安装包…';
      status.className = 'update-status';
    }
    if (wrap) wrap.classList.remove('hidden');
    if (bar) bar.style.width = '0%';
    const manualWrap = document.getElementById('update-manual-wrap');
    if (manualWrap) manualWrap.classList.add('hidden');
    const installBtn = document.getElementById('btn-install-update');
    if (installBtn) installBtn.disabled = true;
    const sbtn = document.getElementById('sidebar-update-now');
    if (sbtn) { sbtn.disabled = true; sbtn.textContent = '升级中…'; }
    setVersionUpdateDot(false); // 升级进行中，隐藏黄色点
    const res = await window.api.downloadUpdate(pendingUpdate);
    // 失败分支：onUpdateError 已显示真实错误与「手动下载」链接并恢复了按钮，
    // 这里切勿用「正在安装并重启…」覆盖它，否则用户会看到假装在装、实际已崩。
    if (res && res.ok === false) return;
    if (status) status.textContent = '正在安装并重启…';
  }

  // 侧边栏更新信息框：立即升级 / 关闭
  const sidebarUpdateNow = document.getElementById('sidebar-update-now');
  if (sidebarUpdateNow) sidebarUpdateNow.addEventListener('click', startInstall);
  const sidebarUpdateClose = document.getElementById('sidebar-update-close');
  if (sidebarUpdateClose) sidebarUpdateClose.addEventListener('click', hideSidebarUpdateBox);

  // 设置卡片「下载并安装」
  const installBtn = document.getElementById('btn-install-update');
  if (installBtn) installBtn.addEventListener('click', startInstall);

  // 「清理下载缓存并重试」：删除坏的半截下载文件（等价于 rm -f …/.update/patch.zip），然后自动重新更新
  const clearCacheBtn = document.getElementById('btn-clear-update-cache');
  if (clearCacheBtn) clearCacheBtn.addEventListener('click', async () => {
    clearCacheBtn.disabled = true;
    clearCacheBtn.textContent = '清理中…';
    const status = document.getElementById('update-status');
    const manualWrap = document.getElementById('update-manual-wrap');
    if (status) { status.textContent = '正在清理下载缓存…'; status.className = 'update-status'; }
    try {
      const r = await window.api.clearUpdateCache();
      if (status) {
        status.textContent = (r && r.ok)
          ? '已清理下载缓存，正在重新更新…'
          : ('清理失败：' + ((r && r.error) || '未知错误'));
        status.className = 'update-status' + (r && r.ok ? '' : ' error');
      }
    } catch (e) {
      if (status) { status.textContent = '清理失败：' + (e && e.message ? e.message : String(e)); status.className = 'update-status error'; }
    }
    // 清理完成后自动重新发起更新；若仍失败，onUpdateError 会再次弹出本按钮
    clearCacheBtn.disabled = false;
    clearCacheBtn.textContent = '清理下载缓存并重试';
    if (manualWrap) manualWrap.classList.add('hidden');
    startInstall();
  });
}

/* ================= 外观主题（浅色 / 深色） ================= */
const THEME_KEY = 'aicopilot-theme'; // 'light' | 'dark'
function applyTheme(theme) {
  const root = document.documentElement;
  const seg = document.getElementById('theme-segment');
  if (theme === 'dark') {
    root.classList.add('dark');
    if (seg) seg.classList.add('dark');
  } else {
    root.classList.remove('dark');
    if (seg) seg.classList.remove('dark');
  }
  // 同步 segmented control 的 active 视觉
  document.querySelectorAll('.theme-opt').forEach((b) => {
    const on = b.dataset.theme === theme;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  // 同步到 localStorage（同时尊重系统主题）
  try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
  // 主题切换后，按当前主题重算强调色（深色下需提亮保证按钮可读）
  applyAccent(currentAccent);
}
function initTheme() {
  // 1. 启动时立即应用（避免颜色闪烁）
  let saved = null;
  try { saved = localStorage.getItem(THEME_KEY); } catch (e) {}
  if (saved !== 'light' && saved !== 'dark') {
    // 未保存过 → 跟随系统
    saved = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  applyTheme(saved);
  // 2. 绑定按钮
  document.querySelectorAll('.theme-opt').forEach((btn) => {
    btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
  });
  // 3. 监听系统主题变化（仅在用户未显式选择时跟随）
  if (window.matchMedia) {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSysChange = () => {
      let cur = null;
      try { cur = localStorage.getItem(THEME_KEY); } catch (e) {}
      if (cur !== 'light' && cur !== 'dark') applyTheme(mq.matches ? 'dark' : 'light');
    };
    if (mq.addEventListener) mq.addEventListener('change', onSysChange);
  }
}

/* ================= 风格颜色（强调色） ================= */
const ACCENT_KEY = 'aicopilot-accent'; // 自定义强调色 hex，或 null = 默认蓝
const DEFAULT_ACCENT = '#2f6fed';
let currentAccent = null;

function hexToRgb(hex) {
  hex = String(hex).replace('#', '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const n = parseInt(hex, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
function clampByte(v) { return Math.max(0, Math.min(255, Math.round(v))); }
function toHex(r, g, b) {
  return '#' + [r, g, b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('');
}
function mix(hex, target, t) {
  const a = hexToRgb(hex), b = hexToRgb(target);
  return toHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}
function lighten(hex, t) { return mix(hex, '#ffffff', t); }
function darken(hex, t) { return mix(hex, '#000000', t); }
function rgba(hex, a) { const c = hexToRgb(hex); return `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`; }

function applyAccent(hex) {
  currentAccent = hex || null;
  const root = document.documentElement;
  const OVERRIDES = ['--primary', '--primary-hover', '--primary-bg', '--sidebar-active-text', '--sidebar-active-bg'];
  if (!hex) {
    OVERRIDES.forEach((v) => root.style.removeProperty(v));
  } else {
    const dark = root.classList.contains('dark');
    if (dark) {
      root.style.setProperty('--primary', lighten(hex, 0.18));
      root.style.setProperty('--primary-hover', lighten(hex, 0.08));
      root.style.setProperty('--primary-bg', rgba(hex, 0.20));
      root.style.setProperty('--sidebar-active-text', lighten(hex, 0.18));
      root.style.setProperty('--sidebar-active-bg', rgba(hex, 0.22));
    } else {
      root.style.setProperty('--primary', hex);
      root.style.setProperty('--primary-hover', darken(hex, 0.12));
      root.style.setProperty('--primary-bg', rgba(hex, 0.10));
      root.style.setProperty('--sidebar-active-text', hex);
      root.style.setProperty('--sidebar-active-bg', rgba(hex, 0.10));
    }
  }
  // 同步预览高亮
  document.querySelectorAll('.accent-swatch').forEach((s) => {
    s.classList.toggle('active', !!currentAccent && s.dataset.color && s.dataset.color.toLowerCase() === currentAccent.toLowerCase());
  });
  const customInput = document.getElementById('accent-custom');
  if (customInput && hex) customInput.value = hex;
  try {
    if (hex) localStorage.setItem(ACCENT_KEY, hex);
    else localStorage.removeItem(ACCENT_KEY);
  } catch (e) {}
}

const ACCENT_PRESETS = [
  '#2f6fed', '#2563eb', '#1d4ed8', '#0891b2', '#0d9488', '#16a34a',
  '#ca8a04', '#ea580c', '#dc2626', '#db2777', '#9333ea', '#7c3aed'
];

function buildAccentSwatches() {
  const wrap = document.getElementById('accent-swatches');
  if (!wrap) return;
  wrap.innerHTML = '';
  ACCENT_PRESETS.forEach((hex) => {
    const b = document.createElement('button');
    b.className = 'accent-swatch';
    b.dataset.color = hex;
    b.style.background = hex;
    b.title = hex;
    b.setAttribute('aria-label', '风格颜色 ' + hex);
    b.addEventListener('click', () => applyAccent(hex));
    wrap.appendChild(b);
  });
}

function initAccent() {
  buildAccentSwatches();
  const custom = document.getElementById('accent-custom');
  if (custom) custom.addEventListener('input', (e) => applyAccent(e.target.value));
  const reset = document.getElementById('accent-reset');
  if (reset) reset.addEventListener('click', () => {
    applyAccent(null);
    if (custom) custom.value = DEFAULT_ACCENT;
  });
  let saved = null;
  try { saved = localStorage.getItem(ACCENT_KEY); } catch (e) {}
  applyAccent(saved);
}

/* ================= AI 助手（智能体对话） ================= */
const chatMessagesEl = document.getElementById('chat-messages');
const chatInput = document.getElementById('chat-input');
const btnSend = document.getElementById('btn-send');
const btnStopRun = document.getElementById('btn-stop-run');
const queuedListEl = document.getElementById('queued-list');
const chatStatusEl = document.getElementById('chat-status');
const chatUsageEl = document.getElementById('chat-usage');
const confirmBar = document.getElementById('confirm-bar');
const confirmIcon = document.getElementById('confirm-icon');
const confirmTitle = document.getElementById('confirm-title');
const confirmText = document.getElementById('confirm-text');
const rememberBox = document.getElementById('confirm-remember');

const chatHistory = [];   // 发给模型的简版历史 [{role, content}]
let sessionUsage = { input: 0, output: 0 };
let currentAssistantBubble = null;
let sending = false;
// 标记「本次发送来自麦克风语音输入」：仅此路触发的消息才会激活 AI 语音回复
let voiceSendPending = false;
// 正在执行 AI 任务的会话 ID（兼容旧逻辑，仅用于展示；事件路由已改用 meta.chatId）
let runningChatId = null;

/* ===== 多会话并发：每个会话独立运行 + 消息队列（v0.11.27） =====
 * 旧实现是全局单任务：sending 为真时新消息被丢弃 / 回车变成中断。
 * 现在：chatRuns 记录「会话 -> 运行实例」，同一会话在跑时新消息进 run.queue（排队），
 * 不同会话可以同时各跑各的；任务结束后自动消费该会话队列里的下一条。   */
const chatRuns = new Map();   // chatId -> { runId, queue: [{id, text, attachments}], deep }
let queueSeq = 0;
function getChatRun(chatId) { return chatId ? chatRuns.get(chatId) || null : null; }
function isChatRunning(chatId) { return !!chatId && chatRuns.has(chatId); }
function anyRunning() { return chatRuns.size > 0; }
function genRunId() { return 'run-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); }

// 会话任务状态指示：'running'（转圈）| 'done'（蓝点，已完成）| 'notice'（橙点，完成但有提示/可能未全部完成）| 'error'（红点，出错）
// 用户点击该会话查看后即清除
const chatRunStates = new Map();
function setRunningChat(id) {
  runningChatId = id;
  if (id) {
    chatRunStates.set(id, 'running');
    renderChatList();
  }
}
// 展示用的任务状态：只要该会话还有任务在跑就恒显示「转圈」，
// 不受 chatRunStates 里已完成状态点被用户查看清除的影响（v0.11.28）
function chatRunStateOf(chatId) {
  if (isChatRunning(chatId)) return 'running';
  return chatRunStates.get(chatId) || null;
}
function markChatRunResult(chatId, r) {
  if (!chatId) return;
  let st = 'done';
  if (!r || !r.ok) st = 'error';
  else if (r.hitMaxTurns || (Array.isArray(r.todos) && r.todos.length && r.todos.some((t) => t.status !== 'completed'))) st = 'notice';
  chatRunStates.set(chatId, st);
  renderChatList();
}
// 本次任务的 AI 文本段累积（按工具调用切分；最后一段用于功能任务落库）
// 并发：必须按 runId 分开累积，否则两个会话的文本会互相污染
const runSegments = new Map(); // runId -> { open, cur, last }
function segStateOf(runId) {
  let s = runSegments.get(runId);
  if (!s) { s = { open: false, cur: '', last: '' }; runSegments.set(runId, s); }
  return s;
}
function resetRunSegments(runId) { runSegments.set(runId || '__legacy__', { open: false, cur: '', last: '' }); }
function lastSegTextOf(runId) { const s = runSegments.get(runId); return s ? s.last : ''; }
function clearRunSegments(runId) { runSegments.delete(runId); }

/* ===== 离屏渲染：后台会话继续产出内容，切回来立刻可见（v0.11.28） =====
 * 用户切走「正在跑任务的会话」时，把可视区整段内容搬进该 run 的离屏容器；
 * 期间该会话继续产出的文本 / 工具行 / 事件行照样写进容器，切回来整段搬回可视区。
 * 这样「运行中切到别的项目再回来、或程序最小化再打开」都能马上看到进行中的全部内容。 */
const runHosts = new Map();      // runId -> { el, bubble, thinking }
const VISIBLE_HOST = { visible: true };
let renderHost = null;           // 非空 = 当前渲染落到离屏容器而不是可视区
function offHost(runId) {
  let h = runHosts.get(runId);
  if (!h) {
    const el = document.createElement('div');
    el.className = 'msg-host';
    h = { el, bubble: null, thinking: null };
    runHosts.set(runId, h);
  }
  return h;
}
function dropHost(runId) { runHosts.delete(runId); }
function msgEl() { return renderHost ? renderHost.el : chatMessagesEl; }
function getCurBubble() { return renderHost ? renderHost.bubble : currentAssistantBubble; }
function setCurBubble(b) { if (renderHost) renderHost.bubble = b; else currentAssistantBubble = b; }
// 事件该渲染到哪：可见会话 -> 可视区；后台会话 -> 它自己的离屏容器；null = 不渲染
function resolveTarget(meta) {
  const rid = (meta && meta.runId) || null;
  if (!rid) return isActiveRun(meta) ? VISIBLE_HOST : null;   // 老路径（功能面板）
  const arun = getChatRun(activeChatId);
  if (arun && arun.runId === rid && !arun.offscreen) return VISIBLE_HOST;
  return runHosts.get(rid) || null;
}
function withTarget(t, fn) {
  if (!t) return;
  const prev = renderHost;
  renderHost = (t === VISIBLE_HOST) ? null : t;
  try { fn(); } finally { renderHost = prev; }
}

// 离开当前会话：它还在跑任务就把可视区整段内容搬进离屏容器，之后产出继续往里写
function parkRunningView() {
  const run = getChatRun(activeChatId);
  if (!run || run.offscreen) return;
  const h = offHost(run.runId);
  run.offscreen = true;
  h.bubble = (currentAssistantBubble && currentAssistantBubble.isConnected) ? currentAssistantBubble : null;
  if (thinkingWrap && thinkingWrap.isConnected) h.thinking = thinkingWrap;
  while (chatMessagesEl.firstChild) h.el.appendChild(chatMessagesEl.firstChild);
  if (thinkingTimer) { clearInterval(thinkingTimer); thinkingTimer = 0; }
  thinkingWrap = null;
  thinkingDeep = false;
  currentAssistantBubble = null;
}

// 切回后台运行的会话：把离屏容器里的内容（离开前的 + 期间新增的）整段搬回可视区
// 返回 false 表示没有离屏容器（如任务已结束），走正常历史重建
function restoreRunView(run) {
  const h = runHosts.get(run.runId);
  if (!h) { run.offscreen = false; return false; }
  while (h.el.firstChild) chatMessagesEl.appendChild(h.el.firstChild);
  run.offscreen = false;
  currentAssistantBubble = (h.bubble && h.bubble.isConnected) ? h.bubble : null;
  if (h.thinking && h.thinking.isConnected) {
    thinkingWrap = h.thinking;
    if (!thinkingTimer) { thinkingTimer = setInterval(renderThinkingLabel, 100); renderThinkingLabel(); }
  }
  h.thinking = null;
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
  return true;
}
// 兼容量：功能面板（替换/自动化/PPT/转换/去水印）走的是「一次一任务」的老路径，
// runAiChat 结束时把该实例累积的最后一段文本镜像到这里，老代码无需改动。
let lastSegText = '';

/* ========== 流式输出平滑：逐字打字机 + 「思考中…」占位 ========== */
// 本地模型每 ~800ms 才推 2~6 个字，整片直接刷出体感就是「一段一段蹦」。
// 这里先把每片文本入队，再按「观测到的模型吐字速率」匀速逐字吐出，视觉上变成连续打字。
const TYPE_FLUSH_AT = 300;   // 待吐字符超过这个数直接整段显示（云端非流式一次性回包）
const TYPE_MIN_MS = 12;      // 每字最小间隔 ≈ 上限 83 字/秒
const TYPE_MAX_MS = 220;     // 每字最大间隔 ≈ 下限 4.5 字/秒（放宽到能填满本地模型 ~800ms 的推送空档）
let typeQueue = '';
let typeRaf = 0;
let typeAcc = 0;
let typeLastFrame = 0;
let typeLastChunkAt = null;  // null 表示本轮还没有上一片（不能用 0 当哨兵，首片时间戳可能就是 0）
let typeRate = 0;            // 观测到的输入速率（字/秒，指数滑动平均）

// 「思考中…」占位气泡：本地模型 prefill 往往要 10~15 秒，期间界面完全空白，
// 用它给出即时反馈并显示已等待时长；首字到达或任务结束时撤销。
let thinkingWrap = null;
let thinkingTimer = 0;
let thinkingStartAt = 0;
let thinkingDeep = false;   // 模型进入深度思考（推 reasoning_content）后置真
let runReasoningStarted = false; // 本轮运行是否已开始推 reasoning_content（切回正在跑的会话时恢复占位用）

function renderThinkingLabel() {
  const el = thinkingWrap && thinkingWrap.querySelector('.thinking-label');
  if (!el) { if (thinkingTimer) { clearInterval(thinkingTimer); thinkingTimer = 0; } return; }
  const s = ((Date.now() - thinkingStartAt) / 1000).toFixed(1);
  el.textContent = `${thinkingDeep ? '深度思考中…' : '思考中…'} ${s}s`;
}

function startThinkingHint() {
  clearThinkingHint();
  // 注意：不在这里重置 thinkingDeep，方便恢复占位时提前设为「深度思考中」
  if (!chatMessagesEl) return;
  const wrap = document.createElement('div');
  wrap.className = 'chat-msg assistant';
  const b = document.createElement('div');
  b.className = 'chat-bubble chat-thinking';
  const dots = document.createElement('span');
  dots.className = 'thinking-dots';
  for (let i = 0; i < 3; i++) dots.appendChild(document.createElement('i'));
  const label = document.createElement('span');
  label.className = 'thinking-label';
  label.textContent = '思考中…';
  b.append(dots, label);
  wrap.appendChild(b);
  msgEl().appendChild(wrap);
  msgEl().scrollTop = msgEl().scrollHeight;
  thinkingWrap = wrap;
  thinkingStartAt = Date.now();
  thinkingTimer = setInterval(renderThinkingLabel, 100);
  renderThinkingLabel(); // 初始化一次，避免等 100ms 才刷出「深度思考中」
}

function clearThinkingHint() {
  if (thinkingTimer) { clearInterval(thinkingTimer); thinkingTimer = 0; }
  if (thinkingWrap) { thinkingWrap.remove(); thinkingWrap = null; }
  thinkingDeep = false;
}

function typeIntervalMs() {
  // 还没测出速率时用偏慢的默认值：宁可开头略滞后，也不要第一片整段砸出来后又干等
  let ms = typeRate > 0 ? 1000 / typeRate : 160;
  ms = Math.min(TYPE_MAX_MS, Math.max(TYPE_MIN_MS, ms));
  // 队列积压时提速，避免越拖越长
  if (typeQueue.length > 60) ms = Math.max(TYPE_MIN_MS, ms / 2);
  if (typeQueue.length > 150) ms = Math.max(TYPE_MIN_MS, ms / 4);
  return ms;
}

function stepType(now) {
  typeRaf = 0;
  if (!typeQueue) return;
  const dt = Math.min(now - typeLastFrame, 400); // 切后台/卡顿时不要一次吐太多
  typeLastFrame = now;
  typeAcc += dt;
  const iv = typeIntervalMs();
  let n = Math.floor(typeAcc / iv);
  if (n <= 0) { typeRaf = requestAnimationFrame(stepType); return; }
  typeAcc -= n * iv;
  if (n > typeQueue.length) n = typeQueue.length;
  const out = typeQueue.slice(0, n);
  typeQueue = typeQueue.slice(n);
  // 并发：只有属于当前会话的事件才会进到这里（非当前会话在事件入口已 return），直接渲染
  let b = getCurBubble();
  if (!b) { b = addBubble('assistant', ''); setCurBubble(b); }
  b.textContent += out;
  msgEl().scrollTop = msgEl().scrollHeight;
  if (typeQueue) typeRaf = requestAnimationFrame(stepType);
}

function enqueueTypeText(t) {
  if (!t) return;
  const now = performance.now();
  if (typeLastChunkAt !== null) {
    const gap = now - typeLastChunkAt;
    if (gap > 0 && gap < 5000) {
      const inst = (t.length * 1000) / gap;        // 本片观测速率（字/秒）
      typeRate = typeRate ? typeRate * 0.7 + inst * 0.3 : inst;
    }
  }
  typeLastChunkAt = now;
  typeQueue += t;
  // 单片就很大 = 云端非流式整包返回（流式每片只有几个字），直接整段显示，不逐字卡住
  // 队列积压过多同理，避免界面越拖越远
  if (t.length > 60 || typeQueue.length > TYPE_FLUSH_AT) { flushTypeText(); return; }
  if (!typeRaf) { typeLastFrame = performance.now(); typeRaf = requestAnimationFrame(stepType); }
}

function flushTypeText() {
  if (typeRaf) { cancelAnimationFrame(typeRaf); typeRaf = 0; }
  if (!typeQueue) return;
  const out = typeQueue;
  typeQueue = '';
  typeAcc = 0;
  // 并发：只有属于当前会话的事件才会进到这里（非当前会话在事件入口已 return），直接渲染
  let b = getCurBubble();
  if (!b) { b = addBubble('assistant', ''); setCurBubble(b); }
  b.textContent += out;
  msgEl().scrollTop = msgEl().scrollHeight;
}

// 切换会话时彻底重置打字机状态（队列里没吐完的字直接丢弃，不做跨会话渲染）
function resetTypewriter() {
  if (typeRaf) { cancelAnimationFrame(typeRaf); typeRaf = 0; }
  typeQueue = '';
  typeAcc = 0;
  typeLastChunkAt = null;
  typeRate = 0;
}

// 统一包裹一次 AI 调用：开始前插「思考中」占位，结束（含异常）时把队列吐完并撤掉占位
// opts: { runId, chatId } —— 并发下每个任务实例自带标识
async function runAiChat(history, text, attachments, opts = {}) {
  const rid = opts.runId || genRunId(); // 没传 runId（功能面板老路径）时随机一个，避免并发共用同一段累积
  resetRunSegments(rid);     // 本实例的文本段累积归零（不影响其他并行实例）
  const run = getChatRun(opts.chatId);
  if (run) run.deep = false;
  // 只有「当前正在看的会话」才插占位气泡；后台会话的任务不占用界面
  const visible = !opts.chatId || opts.chatId === activeChatId;
  // 打字机队列 / 思考占位都属于「正在看的那个会话」，后台任务启动时绝不能动它们
  if (visible) {
    resetTypewriter();       // 每轮重新测速率，避免上一轮（可能是快速云端流）的估值带过来
    thinkingDeep = false;    // 占位标签也重置
    startThinkingHint();
  }
  try {
    // 会话级配置随任务下发：权限 / MCP / 模型各会话独立，并发下不会互相覆盖
    const r = await window.api.aiChat(history, text, attachments, {
      runId: opts.runId, chatId: opts.chatId, cfg: opts.cfg || null,
    });
    try { markChatRunResult(opts.chatId, r); } catch (e) { /* ignore */ }
    return r;
  } finally {
    // 后台会话的任务结束时不能动界面：占位气泡 / 打字机队列属于「正在看的那个会话」
    if (visible) { flushTypeText(); clearThinkingHint(); }
    lastSegText = lastSegTextOf(rid);   // 镜像给老路径（功能面板）使用
    if (!opts.runId) clearRunSegments(rid);
  }
}
/* ==================== 排队消息：会话运行中输入的消息（对齐 WorkBuddy） ====================
 * 当前会话在跑任务时，新消息不再中断任务、也不再被丢弃，而是排在输入框上方等待：
 *   ↑ 引导 —— 消息立刻发给正在跑的任务，但不打断模型当前这一轮
 *   ✏️ 编辑 —— 就地改内容       🗑 删除 —— 丢弃这条排队消息
 * 任务结束后自动取出队首继续跑下一条。                                                  */
const Q_ICON_STEER = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><path d="M12 3.5 19.5 12H15v8.5H9V12H4.5z"/></svg>';
const Q_ICON_EDIT = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
const Q_ICON_DELETE = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zM6 8h12l-1 13H7L6 8zm3 2v9h2v-9H9zm4 0v9h2v-9h-2z"/></svg>';
const Q_ICON_DRAG = '<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><circle cx="5" cy="3" r="1.4"/><circle cx="11" cy="3" r="1.4"/><circle cx="5" cy="8" r="1.4"/><circle cx="11" cy="8" r="1.4"/><circle cx="5" cy="13" r="1.4"/><circle cx="11" cy="13" r="1.4"/></svg>';

let editingQueueId = null;

function enqueueMessage(chatId, text, attachments) {
  const run = getChatRun(chatId);
  if (!run) return false;
  run.queue.push({ id: ++queueSeq, text, attachments: attachments || [] });
  chatRunStates.set(chatId, 'running');
  renderChatList();
  if (chatId === activeChatId) renderQueuedMessages();
  return true;
}

function removeQueued(chatId, itemId) {
  const run = getChatRun(chatId);
  if (!run) return;
  const i = run.queue.findIndex((q) => q.id === itemId);
  if (i < 0) return;
  run.queue.splice(i, 1);
  if (chatId === activeChatId) renderQueuedMessages();
}

// 引导：把这条排队消息立刻发给正在跑的任务（模型当前这轮不会被打断）
function steerQueued(chatId, itemId) {
  const run = getChatRun(chatId);
  if (!run) return;
  const i = run.queue.findIndex((q) => q.id === itemId);
  if (i < 0) return;
  const [item] = run.queue.splice(i, 1);
  if (chatId === activeChatId) renderQueuedMessages();
  const restore = () => {
    run.queue.unshift(item); // 失败则放回队首，不让用户的消息丢失
    if (chatId === activeChatId) renderQueuedMessages();
  };
  Promise.resolve(window.api.aiChatSteer(run.runId, item.text))
    .then((r) => {
      if (r && r.ok) {
        if (chatId === activeChatId) addEventLine('➤ 已引导到正在运行的任务：' + item.text);
      } else if (r && r.finished) {
        // 任务已经结束，不能再往它的队列里塞消息：把内容放回排队队列，
        // 复用「任务结束后自动接着跑下一条」，保证引导内容一定会被执行。
        const cur = getChatRun(chatId);
        if (cur && cur.queue) {
          cur.queue.unshift(item);
          if (chatId === activeChatId) renderQueuedMessages();
        } else {
          startChatRun(chatId, item.text, item.attachments || [], {});
        }
        if (chatId === activeChatId) addEventLine('➤ 上个任务已结束，引导内容将自动执行：' + item.text);
      } else restore();
    })
    .catch(restore);
}

function mkQBtn(html, cls, onClick) {
  const b = document.createElement('button');
  b.className = cls;
  b.innerHTML = html;
  b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
  return b;
}

function buildQueueItem(chatId, item) {
  const row = document.createElement('div');
  row.className = 'qmsg';

  if (editingQueueId === item.id) {
    const ta = document.createElement('textarea');
    ta.className = 'qmsg-edit';
    ta.rows = 2;
    ta.value = item.text || '';
    row.appendChild(ta);
    const acts = document.createElement('div');
    acts.className = 'qmsg-acts';
    acts.append(
      mkQBtn('保存', 'qmsg-btn primary', () => {
        const v = ta.value.trim();
        if (v) item.text = v;
        editingQueueId = null;
        renderQueuedMessages();
      }),
      mkQBtn('取消', 'qmsg-btn ghost', () => { editingQueueId = null; renderQueuedMessages(); }),
    );
    row.appendChild(acts);
    setTimeout(() => ta.focus(), 0);
    return row;
  }

  const drag = document.createElement('span');
  drag.className = 'qmsg-drag';
  drag.draggable = true;
  drag.title = '排队中（可拖动排序）';
  drag.innerHTML = Q_ICON_DRAG;
  drag.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/qmsg', String(item.id)); });

  const txt = document.createElement('span');
  txt.className = 'qmsg-text';
  txt.textContent = item.text || '（附件）';
  txt.title = item.text || '';

  const acts = document.createElement('div');
  acts.className = 'qmsg-acts';
  const steer = mkQBtn(Q_ICON_STEER, 'qmsg-btn steer', () => steerQueued(chatId, item.id));
  steer.title = '引导会话，消息将被发出但模型不会中断';
  steer.dataset.tip = steer.title;
  const edit = mkQBtn(Q_ICON_EDIT, 'qmsg-btn', () => { editingQueueId = item.id; renderQueuedMessages(); });
  edit.title = '修改这条排队消息';
  edit.dataset.tip = edit.title;
  const del = mkQBtn(Q_ICON_DELETE, 'qmsg-btn danger', () => removeQueued(chatId, item.id));
  del.title = '删除这条排队消息';
  del.dataset.tip = del.title;
  acts.append(steer, edit, del);

  row.append(drag, txt, acts);
  row.addEventListener('dragover', (e) => e.preventDefault());
  row.addEventListener('drop', (e) => {
    const srcId = Number(e.dataTransfer.getData('text/qmsg'));
    if (!srcId || srcId === item.id) return;
    e.preventDefault();
    reorderQueued(chatId, srcId, item.id);
  });
  return row;
}

function reorderQueued(chatId, srcId, targetId) {
  const run = getChatRun(chatId);
  if (!run) return;
  const from = run.queue.findIndex((q) => q.id === srcId);
  const to = run.queue.findIndex((q) => q.id === targetId);
  if (from < 0 || to < 0) return;
  const [it] = run.queue.splice(from, 1);
  run.queue.splice(to, 0, it);
  renderQueuedMessages();
}

function renderQueuedMessages() {
  if (!queuedListEl) return;
  const run = getChatRun(activeChatId);
  const items = run ? run.queue : [];
  queuedListEl.innerHTML = '';
  if (!items.length) { queuedListEl.classList.add('hidden'); return; }
  queuedListEl.classList.remove('hidden');
  items.forEach((item) => queuedListEl.appendChild(buildQueueItem(activeChatId, item)));
}

// 停止「指定会话」的任务；并发下不影响其他会话正在跑的任务
function abortRun(chatId) {
  const run = getChatRun(chatId);
  if (!run) return;
  try { window.api.aiChatAbortRun(run.runId); } catch (e) { /* ignore */ }
  if (chatId === activeChatId) appendSystemLine('已发送停止指令，正在中断当前任务…');
}

// 停止按钮 / 排队列表跟随「当前会话」状态刷新
function updateRunControls() {
  if (btnStopRun) btnStopRun.classList.toggle('hidden', !isChatRunning(activeChatId));
  renderQueuedMessages();
}

// 待发送附件（拖入对话框、尚未发送的文件）
let pendingAttachments = [];
let attachmentSeq = 0;
let dragDepth = 0;

/* ==================== AI 助手对话历史管理 ==================== */
let chatList = [];          // 所有对话 [{id,title,messages,createdAt,updatedAt,archived}]
let activeChatId = null;    // 当前活跃对话 ID
const chatHistoryListEl = document.getElementById('chat-history-list');
const btnNewChat = document.getElementById('btn-new-chat');
const sidebarEl = document.querySelector('.sidebar');
const contentEl = document.querySelector('.content');
const topbarEl = document.querySelector('.topbar');
const btnToggleSidebar = document.getElementById('btn-toggle-sidebar');
const btnToggleSearch = document.getElementById('btn-toggle-search');
const btnToggleRightbar = document.getElementById('btn-toggle-rightbar');
const btnCloseRightbar = document.getElementById('btn-close-rightbar');
const inputHistorySearch = document.getElementById('input-history-search');
const rightSidebar = document.getElementById('right-sidebar');
const rightSidebarTabs = document.getElementById('right-sidebar-tabs');
const rightSidebarBody = document.getElementById('right-sidebar-body');
const rightRecentListEl = document.getElementById('right-recent-list');
const rightSidebarTitle = document.getElementById('right-sidebar-title');

// 生成对话 ID
function genChatId() {
  return 'chat-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6);
}

// 从首条用户消息生成标题
function genChatTitle(messages) {
  const firstUser = messages.find((m) => m.role === 'user');
  if (!firstUser) return '新对话';
  const t = firstUser.content.trim().replace(/\n/g, ' ');
  return t.length > 18 ? t.slice(0, 18) + '…' : t;
}

// 加载持久化数据
async function loadChats() {
  const r = await window.api.chatLoad();
  chatList = r.chats || [];
  activeChatId = r.activeId || null;
  chatCfgReady = true;
  // 恢复活跃对话
  if (activeChatId) {
    const chat = chatList.find((c) => c.id === activeChatId);
    if (chat && chat.messages && chat.messages.length) {
      chatHistory.length = 0;
      chat.messages.forEach((m) => {
        chatHistory.push(m);
        renderHistoryMessage(m);
      });
      removeEmptyAssistantBubbles();
    }
  }
  renderChatList();
}

// 持久化保存
let saveChatsTimer = null;
function saveChats() {
  clearTimeout(saveChatsTimer);
  saveChatsTimer = setTimeout(async () => {
    await window.api.chatSave(chatList, activeChatId);
  }, 500);
}

/* ===== 会话级配置：模型 / 权限 / MCP 每个会话各自独立保存（v0.11.28） =====
 * chat.cfg = { profileId, model, perm, mcpEnabled, mcpServer }
 * 会话 A 选模型 1、信任模式、开 MCP；切到会话 B 可以是模型 2、默认权限、关 MCP，互不干扰。
 * 切换会话时整套恢复并同步给主进程；发起任务时随 runId 一起下发，并发下不会串。 */
function defaultChatCfg() {
  const p = aiState.profiles.find((x) => x.id === aiState.activeId);
  return {
    profileId: (p && p.id) || null,
    model: (p && p.model) || null,
    perm: permEl && permEl.dataset && permEl.dataset.mode ? permEl.dataset.mode : 'ask',
    mcpEnabled: !!mcpEnabled,
    mcpServer: mcpSelectedServer || null,
  };
}
function chatCfgOf(chatId) {
  const chat = chatList.find((c) => c.id === chatId);
  if (!chat) return null;
  if (!chat.cfg || typeof chat.cfg !== 'object') chat.cfg = defaultChatCfg();
  return chat.cfg;
}
// 改当前会话的配置并落盘（patch 只含要改的字段）
// 启动初始化期间（还没载入会话、或正在套用某会话配置）不写，避免把当时的临时值塞进会话
let chatCfgReady = false;
let applyingCfg = false;
function saveChatCfg(patch) {
  if (!chatCfgReady || applyingCfg) return;
  const cfg = chatCfgOf(activeChatId);
  if (!cfg || !patch) return;
  Object.assign(cfg, patch);
  saveChats();
}

// 切到某个会话：恢复它自己的模型 / 权限 / MCP（每个会话配置独立）
async function applyChatCfg(chatId) {
  const cfg = chatCfgOf(chatId);
  if (!cfg) return;
  applyingCfg = true;
  try {
    setPermMode(cfg.perm || 'ask', true);
    mcpSelectedServer = cfg.mcpServer || null;
    setMcpEnabled(!!cfg.mcpEnabled, true);
    if (mcpServerSelect && mcpSelectedServer) mcpServerSelect.value = mcpSelectedServer;
    if (window.api.setMcpServer) window.api.setMcpServer(mcpSelectedServer);
    // 模型：与该会话保存的不一致时才切（aiSetActive 会写全局配置）
    const p = aiState.profiles.find((x) => x.id === aiState.activeId);
    const needSwitch = cfg.profileId && cfg.profileId !== aiState.activeId
      ? true
      : !!(cfg.model && p && p.model !== cfg.model);
    if (needSwitch) {
      try {
        const st = await window.api.aiSetActive(cfg.profileId || aiState.activeId, cfg.model || null);
        aiState.profiles = st.profiles;
        aiState.activeId = st.activeId;
      } catch (e) { /* 配置已删等情况忽略 */ }
    }
  } finally {
    applyingCfg = false;
  }
  updateModelInfo();
}

// 将当前对话状态同步到 chatList
function persistCurrentChat() {
  if (!activeChatId) return;
  const chat = chatList.find((c) => c.id === activeChatId);
  if (!chat) return;
  chat.messages = chatHistory.slice();
  if (!chat.customTitle) chat.title = genChatTitle(chat.messages);
  chat.updatedAt = Date.now();
  renderChatList();
}

// 把会话移到列表最前（最近有活动的会话始终排前排）
function moveChatToTop(chatId) {
  const idx = chatList.findIndex((c) => c.id === chatId);
  if (idx <= 0) return; // 不存在或已在最前
  const [chat] = chatList.splice(idx, 1);
  chatList.unshift(chat);
}

// 更新会话标题/时间并刷新列表（不触发保存，由调用方统一 saveChats）
// 仅在会话产生新内容时调用：新消息 / 新任务，故该会话会自动置顶
function touchChatMeta(chat) {
  if (!chat.customTitle) chat.title = genChatTitle(chat.messages);
  chat.updatedAt = Date.now();
  moveChatToTop(chat.id);
  renderChatList();
}

// 向指定会话追加消息；若该会话正活跃则同步到界面数组
function pushToChat(chatId, msg) {
  const chat = chatList.find((c) => c.id === chatId);
  if (!chat) return;
  chat.messages.push(msg);
  if (chatId === activeChatId) chatHistory.push(msg);
  touchChatMeta(chat);
}

// 用完整消息列表覆盖指定会话；若该会话正活跃则同步界面数组
function replaceChatMessages(chatId, messages) {
  const chat = chatList.find((c) => c.id === chatId);
  if (!chat) return;
  chat.messages = messages.slice();
  if (chatId === activeChatId) {
    chatHistory.length = 0;
    messages.forEach((m) => chatHistory.push(m));
  }
  touchChatMeta(chat);
}

// 功能面板（替换/自动化/PPT/格式转换/去水印）调用 AI 前：总是开一条独立会话，互不污染
function beginFeatureChat() {
  createNewChat();
  return activeChatId;
}

// 新建对话
function createNewChat() {
  persistCurrentChat(); // 先保存当前会话（含可能正在进行的任务内容），避免丢失
  parkRunningView();    // 当前会话还在跑任务：内容搬进离屏容器，任务继续在后台跑
  const prevCfg = chatCfgOf(activeChatId); // 新会话继承当前这套模型/权限/MCP 配置
  const chat = {
    id: genChatId(),
    title: '新对话',
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    archived: false,
    customTitle: false,
    cfg: prevCfg ? Object.assign({}, prevCfg) : defaultChatCfg(),
  };
  chatList.unshift(chat);
  activeChatId = chat.id;
  // 清空当前界面
  chatHistory.length = 0;
  sessionUsage = { input: 0, output: 0 };
  chatMessagesEl.innerHTML = '';
  todoPanel.classList.add('hidden');
  chatUsageEl.textContent = '';
  renderChatList();
  saveChats();
  switchPanel('ai');
}

// 切换到某个对话
function switchToChat(chatId) {
  const chat = chatList.find((c) => c.id === chatId);
  if (!chat) return;
  if (chatId === activeChatId) { switchPanel('ai'); return; }
  persistCurrentChat(); // 切换前保存当前会话（含可能正在进行的任务内容）
  parkRunningView();    // 当前会话还在跑任务：把可视区整段搬进离屏容器，继续在后台渲染
  activeChatId = chatId;
  applyChatCfg(chatId); // 每个会话自己的模型 / 权限 / MCP 配置，切过去就整套恢复
  // 用户已查看该会话：清除任务状态点（蓝/橙/红）；但正在跑任务的会话要一直保留转圈
  if (chatRunStates.has(chatId) && !isChatRunning(chatId)) {
    chatRunStates.delete(chatId);
    renderChatList();
  }
  // 恢复消息到界面
  chatHistory.length = 0;
  sessionUsage = { input: 0, output: 0 };
  resetTypewriter();   // 队列里没吐完的字属于上一个会话，直接丢弃不做跨会话渲染
  clearThinkingHint(); // 占位气泡与计时器同样属于上一个会话
  currentAssistantBubble = null; // 进行中的气泡属于上一个会话，丢弃引用避免写串
  chatMessagesEl.innerHTML = '';
  todoPanel.classList.add('hidden');
  chatUsageEl.textContent = '';
  const backRun = getChatRun(chatId);
  // 切回后台运行中的会话：离屏容器里已有完整内容（含离开前 + 期间新增），整段搬回即可
  if (backRun && backRun.offscreen && restoreRunView(backRun)) {
    // 界面已从离屏容器恢复，这里只补内存里的历史（供续接请求用），不再重复渲染
    (chat.messages || []).forEach((m) => chatHistory.push(m));
    updateRunControls(); // 停止按钮 / 排队列表跟随当前会话切换
    renderChatList();
    saveChats();
    switchPanel('ai');
    return;
  }
  if (chat.messages && chat.messages.length) {
    chat.messages.forEach((m) => {
      chatHistory.push(m);
      renderHistoryMessage(m);
    });
  }
  // 切回正在跑任务的会话（没有离屏容器时）：恢复该实例已吐出的文字，或重新插上「思考中」占位
  if (backRun) {
    const prev = lastSegTextOf(backRun.runId);
    if (prev && prev.trim()) {
      currentAssistantBubble = addBubble('assistant', prev);
    } else {
      thinkingDeep = !!backRun.deep;
      startThinkingHint();
    }
  }
  updateRunControls(); // 停止按钮 / 排队列表跟随当前会话切换
  removeEmptyAssistantBubbles();
  renderChatList();
  saveChats();
  switchPanel('ai');
}

// 根据消息类型渲染到界面（文本/工具调用/工具结果）
function renderHistoryMessage(m) {
  if (!m) return;
  if (m.role === 'user') {
    // user 消息可能是数组（包含图片），只取文本部分展示
    const text = typeof m.content === 'string' ? m.content
      : (Array.isArray(m.content) ? m.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '');
    addUserMessage(text || '（图片）', m.attachments || null);
  } else if (m.role === 'assistant') {
    const text = typeof m.content === 'string' ? m.content
      : (Array.isArray(m.content) ? m.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n') : '');
    if (text) addBubble('assistant', text);
    if (Array.isArray(m.tool_calls)) {
      m.tool_calls.forEach((tc) => {
        try { addToolLine(tc.function.name, toolSummaryFromArgs(tc.function.name, safeJsonParse(tc.function.arguments))); }
        catch (e) { addToolLine(tc.function.name, ''); }
        // tool 结果（紧跟 tool message）
      });
    }
  } else if (m.role === 'tool') {
    const txt = String(m.content || '').slice(0, 200);
    addToolLine('result', txt + (txt.length >= 200 ? '…' : ''));
  } else if (m.role === 'system') {
    // 跳过系统消息（不显示）
  }
}

// 兼容 JSON 解析（agent 返回的可能不是合法 JSON）
function safeJsonParse(s) {
  try { return JSON.parse(s); } catch (e) { return {}; }
}

// 从工具调用参数中提取摘要（独立函数，避免循环依赖）
function toolSummaryFromArgs(name, input) {
  if (!input) return '';
  if (name === 'run_command') return String(input.command || '').slice(0, 80);
  const p = input.path || input.folder || (input.files && input.files[0]) || input.pattern || input.name || '';
  const extra = input.files ? `（共 ${input.files.length} 个文件）` : '';
  return (p || JSON.stringify(input).slice(0, 80)) + extra;
}

let currentHistoryFilter = '';
// 渲染侧边栏列表（支持搜索过滤）
function renderChatList(filterQuery = '') {
  currentHistoryFilter = filterQuery;
  if (!chatHistoryListEl) return;
  const q = (filterQuery || '').toLowerCase().trim();
  const visible = chatList.filter((c) => !c.archived && (!q || (c.title || '').toLowerCase().includes(q)));
  const archived = chatList.filter((c) => c.archived && (!q || (c.title || '').toLowerCase().includes(q)));
  if (!visible.length && !archived.length) {
    chatHistoryListEl.innerHTML = q
      ? '<div class="chat-history-empty">无匹配记录</div>'
      : '<div class="chat-history-empty">暂无历史记录</div>';
    renderRightRecent();
    return;
  }
  const renderItem = (chat) => {
    const item = document.createElement('div');
    item.className = 'chat-history-item' + (chat.id === activeChatId ? ' active' : '') + (chat.archived ? ' archived' : '');
    item.dataset.chatId = chat.id;
    // 任务状态标记：运行中转圈；完成蓝点 / 有提示橙点 / 出错红点（点击查看后清除）
    const runSt = chatRunStateOf(chat.id);
    if (runSt) {
      const badge = document.createElement('span');
      if (runSt === 'running') {
        badge.className = 'chat-run-spin';
        badge.title = '任务执行中…';
      } else {
        badge.className = 'chat-run-dot dot-' + runSt;
        badge.title = runSt === 'done' ? '已完成，点击查看'
          : runSt === 'notice' ? '已结束（有提示，可能未全部完成），点击查看'
          : '执行出错，点击查看';
      }
      item.appendChild(badge);
    }
    const title = document.createElement('span');
    title.className = 'chat-history-item-title';
    title.textContent = chat.title || '新对话';
    title.title = chat.title || '';
    const menuBtn = document.createElement('button');
    menuBtn.className = 'chat-history-item-menu';
    menuBtn.textContent = '⋯';
    menuBtn.title = '更多';
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      showChatMenu(chat, menuBtn);
    });
    item.appendChild(title);
    item.appendChild(menuBtn);
    item.addEventListener('click', () => switchToChat(chat.id));
    return item;
  };
  chatHistoryListEl.innerHTML = '';
  visible.forEach((c) => chatHistoryListEl.appendChild(renderItem(c)));
  if (archived.length) {
    const sep = document.createElement('div');
    sep.className = 'nav-section-label';
    sep.style.cssText = 'padding:8px 14px 4px;opacity:0.6;';
    sep.textContent = '已归档';
    chatHistoryListEl.appendChild(sep);
    archived.forEach((c) => chatHistoryListEl.appendChild(renderItem(c)));
  }
  renderRightRecent();
}

// 渲染右侧「最近消息」列表
function renderRightRecent() {
  if (!rightRecentListEl) return;
  const recent = chatList.slice(0, 20);
  if (!recent.length) {
    rightRecentListEl.innerHTML = '<div class="recent-empty">暂无消息</div>';
    return;
  }
  rightRecentListEl.innerHTML = '';
  recent.forEach((chat) => {
    const item = document.createElement('div');
    item.className = 'recent-item' + (chat.id === activeChatId ? ' active' : '');
    item.dataset.chatId = chat.id;
    // 任务状态标记（与左侧历史列表一致）
    const runSt = chatRunStateOf(chat.id);
    if (runSt) {
      const badge = document.createElement('span');
      if (runSt === 'running') {
        badge.className = 'chat-run-spin';
        badge.title = '任务执行中…';
      } else {
        badge.className = 'chat-run-dot dot-' + runSt;
        badge.title = runSt === 'done' ? '已完成，点击查看'
          : runSt === 'notice' ? '已结束（有提示，可能未全部完成），点击查看'
          : '执行出错，点击查看';
      }
      item.appendChild(badge);
      item.style.display = 'flex';
      item.style.alignItems = 'center';
    }
    const titleSpan = document.createElement('span');
    titleSpan.textContent = chat.title || '新对话';
    titleSpan.style.overflow = 'hidden';
    titleSpan.style.textOverflow = 'ellipsis';
    titleSpan.style.whiteSpace = 'nowrap';
    item.appendChild(titleSpan);
    item.title = chat.title || '';
    item.addEventListener('click', () => switchToChat(chat.id));
    rightRecentListEl.appendChild(item);
  });
}

// 行内改名：把列表项标题替换成输入框（Electron 不支持 window.prompt）
function startChatRename(chat) {
  const item = chatHistoryListEl.querySelector(`.chat-history-item[data-chat-id="${chat.id}"]`);
  if (!item) return;
  const titleEl = item.querySelector('.chat-history-item-title');
  if (!titleEl) return;
  const input = document.createElement('input');
  input.className = 'chat-rename-input';
  input.type = 'text';
  input.value = chat.title || '';
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const v = input.value.trim();
    if (commit && v) {
      chat.title = v;
      chat.customTitle = true; // 手动改名后不再被自动标题覆盖
      chat.updatedAt = Date.now();
    }
    renderChatList();
    saveChats();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
  });
  input.addEventListener('blur', () => finish(true));
  input.addEventListener('click', (e) => e.stopPropagation());
}

// 弹出操作菜单
let currentMenuPopup = null;
function showChatMenu(chat, anchorEl) {
  // 关闭已有弹窗
  if (currentMenuPopup) { currentMenuPopup.remove(); currentMenuPopup = null; }
  const popup = document.createElement('div');
  popup.className = 'chat-history-menu-popup';
  // 改名（行内编辑：标题变为输入框，Enter/失焦确认，Esc 取消）
  const btnRename = document.createElement('button');
  btnRename.textContent = '改名';
  btnRename.addEventListener('click', () => {
    popup.remove(); currentMenuPopup = null;
    startChatRename(chat);
  });
  // 归档/取消归档
  const btnArchive = document.createElement('button');
  btnArchive.textContent = chat.archived ? '取消归档' : '归档';
  btnArchive.addEventListener('click', () => {
    popup.remove(); currentMenuPopup = null;
    chat.archived = !chat.archived;
    renderChatList();
    saveChats();
  });
  // 删除
  const btnDelete = document.createElement('button');
  btnDelete.className = 'danger';
  btnDelete.textContent = '删除';
  btnDelete.addEventListener('click', () => {
    popup.remove(); currentMenuPopup = null;
    if (!confirm('确定删除此对话？此操作不可撤销。')) return;
    chatList = chatList.filter((c) => c.id !== chat.id);
    if (activeChatId === chat.id) {
      activeChatId = null;
      chatHistory.length = 0;
      chatMessagesEl.innerHTML = '';
      chatUsageEl.textContent = '';
    }
    renderChatList();
    saveChats();
  });
  popup.append(btnRename, btnArchive, btnDelete);
  document.body.appendChild(popup);
  currentMenuPopup = popup;
  // 定位
  const rect = anchorEl.getBoundingClientRect();
  popup.style.left = Math.min(rect.right - popup.offsetWidth, window.innerWidth - 140) + 'px';
  popup.style.top = (rect.bottom + 4) + 'px';
  // 点击外部关闭
  setTimeout(() => {
    const closeHandler = (ev) => {
      if (!popup.contains(ev.target)) {
        popup.remove(); currentMenuPopup = null;
        document.removeEventListener('mousedown', closeHandler);
      }
    };
    document.addEventListener('mousedown', closeHandler);
  }, 0);
}

/* ---- 输入区 composer：引用文件 / 语音 / 权限 / 模型信息 ---- */
const btnAttach = document.getElementById('btn-attach');
const btnVoice = document.getElementById('btn-voice');
const modelInfoEl = document.getElementById('model-info');
const modelNameEl = document.getElementById('model-name');
const modelIcoImgEl = modelInfoEl.querySelector('.model-ico-img');
const sendIconEl = document.getElementById('send-icon');

// 发送按钮：并发下恒为「发送」——运行中回车/点发送 = 排队，不再中断任务；
// 停止改用独立停止按钮 + Esc。sending 由「是否还有会话在跑」推导，供功能面板门禁使用。
function setSending(v) {
  // 无参：sending 由「是否还有会话在跑」推导（聊天并发路径）
  // 传 true/false：功能面板（替换/自动化/PPT/转换/去水印）仍是一次一任务的老语义
  sending = (typeof v === 'boolean') ? v : anyRunning();
  btnSend.disabled = false;
  btnSend.classList.remove('running');
  if (sendIconEl) {
    sendIconEl.src = 'assets/icon-send.png';
    sendIconEl.alt = '发送';
  }
  btnSend.dataset.tip = '发送（Enter）';
  btnSend.title = '发送（Enter）';
  updateRunControls();
}

// 文本框自动增高（面板 display:none 时 scrollHeight 为 0，不能把高度压成 0）
function autoGrow() {
  chatInput.style.height = 'auto';
  if (chatInput.offsetParent === null) return; // 面板隐藏时不写死高度
  const h = chatInput.scrollHeight;
  chatInput.style.height = h > 0 ? Math.min(h, 160) + 'px' : '';
}
chatInput.addEventListener('input', autoGrow);

// 语音输入（MediaRecorder + STT）
// 流程：麦克风（按住说话 / 点击开始·再点结束）→ 未授权则弹授权提示 → 授权后开始录音并显示波形
//       → 检测到静音、松开鼠标或再次点击结束 → 录音发给独立 STT 配置（OpenAI 兼容 /audio/transcriptions）
//       → 识别文字填入输入框（不自动发送）
let micGranted = false, isRecording = false, mediaRecorder = null, micStream = null, audioChunks = [];
let recordContext = null, recordAnalyser = null, silenceTimer = null, silenceFrames = 0;
const micModal = document.getElementById('mic-modal');
const micGrantBtn = document.getElementById('btn-mic-grant');
const micCancelBtn = document.getElementById('btn-mic-cancel');
const micErrEl = document.getElementById('mic-modal-error');
const voiceWaveCanvas = document.getElementById('voice-wave');
const voiceWaveWrap = document.getElementById('voice-wave-wrap');
let waveRAF = null;

// 实时音量波形（录音时通过 AnalyserNode 绘制频率条）
function drawWaveform() {
  if (!isRecording || !recordAnalyser || !voiceWaveCanvas) return;
  const canvas = voiceWaveCanvas;
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  const bins = recordAnalyser.frequencyBinCount;
  const data = new Uint8Array(bins);
  recordAnalyser.getByteFrequencyData(data);
  ctx.clearRect(0, 0, W, H);
  const barCount = 48;
  const step = Math.max(1, Math.floor(bins / barCount));
  const gap = 2;
  const barW = (W - (barCount - 1) * gap) / barCount;
  for (let i = 0; i < barCount; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += data[i * step + j] || 0;
    const v = (sum / step) / 255; // 0..1
    const barH = Math.max(2, v * H * 0.9);
    const x = i * (barW + gap);
    const y = (H - barH) / 2;
    ctx.fillStyle = 'rgba(47, 111, 237, 0.85)';
    ctx.fillRect(x, y, barW, barH);
  }
  waveRAF = requestAnimationFrame(drawWaveform);
}
function startWaveformLoop() {
  if (waveRAF) cancelAnimationFrame(waveRAF);
  drawWaveform();
}
function stopWaveformLoop() {
  if (waveRAF) { cancelAnimationFrame(waveRAF); waveRAF = null; }
  if (voiceWaveCanvas) {
    const ctx = voiceWaveCanvas.getContext('2d');
    ctx.clearRect(0, 0, voiceWaveCanvas.width, voiceWaveCanvas.height);
  }
}

// 请求麦克风授权：getUserMedia 会触发系统权限弹窗
async function requestMicPermission() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    micErrEl.textContent = '当前环境无法访问麦克风（mediaDevices 不可用）';
    micErrEl.classList.remove('hidden');
    return false;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    // 拿到权限后先停掉临时流，真正录音时会重新获取
    stream.getTracks().forEach((t) => t.stop());
    micGranted = true;
    return true;
  } catch (e) {
    micErrEl.textContent = (e && e.name === 'NotAllowedError')
      ? '麦克风权限被拒绝，请在系统设置 › 隐私与安全性 › 麦克风 中允许「AI Copilot」'
      : ('无法获取麦克风：' + (e && e.message ? e.message : e));
    micErrEl.classList.remove('hidden');
    return false;
  }
}

function openMicModal() {
  micErrEl.classList.add('hidden');
  micErrEl.textContent = '';
  micModal.classList.remove('hidden');
}
function closeMicModal() { micModal.classList.add('hidden'); }

micCancelBtn.addEventListener('click', closeMicModal);
micModal.addEventListener('click', (e) => { if (e.target === micModal) closeMicModal(); });
micGrantBtn.addEventListener('click', async () => {
  micErrEl.classList.add('hidden');
  micGrantBtn.disabled = true;
  micGrantBtn.textContent = '请求授权中…';
  const ok = await requestMicPermission();
  micGrantBtn.disabled = false;
  micGrantBtn.textContent = '授权';
  if (ok) {
    closeMicModal();
    startRecording();
  }
});

function resetRecordingUI() {
  isRecording = false;
  btnVoice.classList.remove('listening');
  stopWaveformLoop();
  if (voiceWaveWrap) voiceWaveWrap.classList.add('hidden');
  if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
  silenceFrames = 0;
  if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
  if (recordContext && recordContext.state !== 'closed') { recordContext.close().catch(() => {}); recordContext = null; }
  recordAnalyser = null;
}

function finalizeRecording() {
  if (!isRecording || !mediaRecorder) return;
  if (mediaRecorder.state !== 'inactive') mediaRecorder.stop();
}

function startRecording() {
  if (isRecording) { finalizeRecording(); return; }
  if (!window.MediaRecorder) {
    chatStatusEl.textContent = '当前环境不支持录音（MediaRecorder 不可用）';
    return;
  }
  navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
    micStream = stream;
    audioChunks = [];
    const mimeType = getSupportedMimeType();
    mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);

    mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      resetRecordingUI();
      if (audioChunks.length === 0) {
        chatStatusEl.textContent = '未录制到音频，请重试';
        return;
      }
      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      handleVoiceBlob(blob);
    };
    mediaRecorder.onerror = (e) => {
      resetRecordingUI();
      chatStatusEl.textContent = '录音出错：' + (e && e.message ? e.message : '未知错误');
    };

    mediaRecorder.start(200);
    isRecording = true;
    btnVoice.classList.add('listening');
    chatStatusEl.textContent = '正在聆听…松开鼠标或再次点击麦克风结束';

    // 静默检测：连续 1.5s 音量过低则自动停止
    setupSilenceDetection(stream);
    // 实时音量波形
    if (voiceWaveWrap) voiceWaveWrap.classList.remove('hidden');
    startWaveformLoop();
  }).catch((e) => {
    // 权限错误与设备/接口错误分开提示（req #7）
    const name = e && e.name ? e.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      chatStatusEl.textContent = '麦克风权限被拒绝：请在系统「设置 › 隐私与安全性 › 麦克风」中允许「AI Copilot」，然后重试。';
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      chatStatusEl.textContent = '未找到麦克风设备，请检查麦克风是否连接。';
    } else {
      chatStatusEl.textContent = '无法启动录音：' + (e && e.message ? e.message : e);
    }
  });
}

function getSupportedMimeType() {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const t of types) { if (MediaRecorder.isTypeSupported(t)) return t; }
  return '';
}

function setupSilenceDetection(stream) {
  try {
    recordContext = new AudioContext();
    const src = recordContext.createMediaStreamSource(stream);
    recordAnalyser = recordContext.createAnalyser();
    recordAnalyser.fftSize = 256;
    src.connect(recordAnalyser);
    // 不连接 destination，避免自环；100ms 检测一次，连续 15 次（约 1.5s）静音则自动结束
    silenceTimer = setTimeout(checkSilenceTick, 100);
  } catch (e) { /* 静默检测失败不影响录音 */ }
}

function checkSilenceTick() {
  if (!isRecording || !recordAnalyser) return;
  const data = new Uint8Array(recordAnalyser.frequencyBinCount);
  recordAnalyser.getByteFrequencyData(data);
  const avg = data.reduce((a, b) => a + b, 0) / data.length;
  if (avg < 10) {
    silenceFrames++;
    if (silenceFrames >= 15) { finalizeRecording(); return; }
  } else {
    silenceFrames = 0;
  }
  silenceTimer = setTimeout(checkSilenceTick, 100);
}

async function handleVoiceBlob(blob) {
  chatStatusEl.textContent = voiceConfig.sttProvider === 'local' ? '正在转写…' : '正在识别…';
  try {
    const text = await transcribeWithMinimax(blob);
    if (!text || !text.trim()) {
      chatStatusEl.textContent = '未识别到语音，请重试';
      return;
    }
    // 语音聊天：识别后自动发送，并触发 AI 语音朗读回复
    chatInput.value = text.trim();
    autoGrow();
    chatInput.focus();
    chatStatusEl.textContent = '已识别，自动发送中…';
    voiceSendPending = true; // 标记来自语音 → 触发 TTS 回复
    sendChat();
  } catch (e) {
    // 接口 / 网络错误：显示真实原因（与麦克风权限错误分开，req #7）
    chatStatusEl.textContent = '语音识别失败（接口错误）：' + (e && e.message ? e.message : String(e));
  }
}

async function transcribeWithMinimax(blob) {
  // STT 走独立配置（req #2）：main 进程按 sttProvider / sttKey / sttBaseUrl / sttModel 路由
  if (!voiceConfig.sttEnabled) {
    throw new Error('请先在「AI 语音 → 语音识别(STT)」中启用语音识别');
  }
  // 语音识别需要 wav/16kHz base64
  const base64 = await blobToWavBase16(blob, 16000);
  const resp = await window.api.aiVoiceSTT({
    audioBase64: base64,
    mime: 'audio/wav',
    config: voiceConfig,
  });
  if (!resp || !resp.ok) throw new Error((resp && resp.error) || '语音识别失败');
  return resp.text || '';
}

// 「本地（无需 Key）」听写：与远程模式共用 MediaRecorder 录音 / 静音检测 / 波形链路，
// 录音结束后由主进程交给 macOS 系统离线听写（见 main.js 的 transcribeLocal）。

// 将 Blob 解码并重采样为 16kHz WAV 后返回 base64
async function blobToWavBase16(blob, targetSampleRate) {
  const buf = await blob.arrayBuffer();
  const srcCtx = new AudioContext();
  try {
    const audioBuffer = await srcCtx.decodeAudioData(buf);
    const offline = new OfflineAudioContext(1, Math.ceil(audioBuffer.duration * targetSampleRate), targetSampleRate);
    const s = offline.createBufferSource();
    s.buffer = audioBuffer;
    s.connect(offline.destination);
    s.start();
    const out = await offline.startRendering();
    return audioBufferToBase64Wav(out);
  } finally {
    try { srcCtx.close(); } catch (e) {}
  }
}

function audioBufferToBase64Wav(buffer) {
  const numOfChan = buffer.numberOfChannels;
  const length = buffer.length * numOfChan * 2 + 44;
  const arr = new ArrayBuffer(length);
  const view = new DataView(arr);
  const channels = [];
  for (let i = 0; i < numOfChan; i++) channels.push(buffer.getChannelData(i));
  let pos = 0;
  function writeUint32(v) { view.setUint32(pos, v, true); pos += 4; }
  function writeUint16(v) { view.setUint16(pos, v, true); pos += 2; }
  writeUint32(0x46464952); // RIFF
  writeUint32(length - 8);
  writeUint32(0x45564157); // WAVE
  writeUint32(0x20746d66); // fmt
  writeUint32(16);
  writeUint16(1);
  writeUint16(numOfChan);
  writeUint32(buffer.sampleRate);
  writeUint32(buffer.sampleRate * numOfChan * 2);
  writeUint16(numOfChan * 2);
  writeUint16(16);
  writeUint32(0x61746164); // data
  writeUint32(length - pos - 4);
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numOfChan; c++) {
      let sample = channels[c][i];
      sample = Math.max(-1, Math.min(1, sample));
      sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
      view.setInt16(pos, sample | 0, true);
      pos += 2;
    }
  }
  const bytes = new Uint8Array(arr);
  let binary = '';
  const len = bytes.length;
  for (let i = 0; i < len; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// 语音输入：支持「按住说话」与「点击开始 / 再点结束」两种模式（req #5）
let voicePressStart = 0;
let voiceMouseHeld = false;
const VOICE_HOLD_THRESHOLD = 180; // ms：超过即视为按住说话，松开即停

function voiceStartOrToggle() {
  if (isRecording) { finalizeRecording(); return; }
  try { window.speechSynthesis.cancel(); } catch (e) {}
  if (micGranted) { startRecording(); }
  else { openMicModal(); }
}

btnVoice.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return; // 仅左键
  voiceMouseHeld = true;
  voicePressStart = Date.now();
  voiceStartOrToggle();
});
btnVoice.addEventListener('mouseup', (e) => {
  if (e.button !== 0 || !voiceMouseHeld) return;
  voiceMouseHeld = false;
  if (!isRecording) return;
  const held = Date.now() - voicePressStart;
  // 按住超过阈值 → 松开即停；否则当作快速点击 → 保持录音，等待再次点击结束
  if (held >= VOICE_HOLD_THRESHOLD) finalizeRecording();
});
btnVoice.addEventListener('mouseleave', () => {
  if (voiceMouseHeld && isRecording) {
    const held = Date.now() - voicePressStart;
    voiceMouseHeld = false;
    if (held >= VOICE_HOLD_THRESHOLD) finalizeRecording();
  }
});
// 键盘（Enter / 空格）触发：detail === 0 表示非鼠标点击，由本处理器处理
btnVoice.addEventListener('click', (e) => {
  if (e.detail !== 0) return; // 鼠标点击已由 mousedown/mouseup 处理
  voiceStartOrToggle();
});

// 权限模式下拉
const permEl = document.getElementById('perm');
const permTrigger = document.getElementById('perm-trigger');
const permMenu = document.getElementById('perm-menu');
const permLabel = document.getElementById('perm-label');
const PERM_LABELS = { ask: '默认权限', trust: '信任此会话', deny: '只读模式' };

function setPermMode(mode, silent) {
  permLabel.textContent = PERM_LABELS[mode] || '默认权限';
  permEl.dataset.mode = mode;
  document.querySelectorAll('.perm-item').forEach((it) => it.classList.toggle('active', it.dataset.mode === mode));
  if (window.api.setPermissionMode) window.api.setPermissionMode(mode);
  if (!silent) saveChatCfg({ perm: mode }); // 权限是会话级配置，随当前会话保存
}

permTrigger.addEventListener('click', (e) => { e.stopPropagation(); permMenu.classList.toggle('hidden'); });
permMenu.addEventListener('click', (e) => {
  e.stopPropagation();
  const item = e.target.closest('.perm-item');
  if (!item) return;
  setPermMode(item.dataset.mode);
  permMenu.classList.add('hidden');
});
document.addEventListener('click', () => permMenu.classList.add('hidden'));
setPermMode('ask', true); // 默认：每次询问（同步给主进程；初始化不写会话配置）

// MCP 外部工具开关（会话级，默认关闭；开启后可单选一个已连接的 MCP 服务器）
const mcpToggle = document.getElementById('mcp-toggle');
const mcpStateEl = document.getElementById('mcp-state');
const mcpServerSelect = document.getElementById('mcp-server-select');
let mcpEnabled = false;
let mcpSelectedServer = null;
let computerUseAutoSelect = false; // 开启 Computer Use 后自动把聊天栏 MCP 选到内置 ComputerUse

// 用已连接（ready）的 MCP 服务器填充单选下拉；开启 MCP 时显示，关闭时隐藏
async function refreshMcpServerSelect() {
  if (!mcpServerSelect) return;
  let servers = [];
  try {
    const r = await window.api.mcpGet();
    const status = r.status || [];
    // 只列已启用且连接成功的服务器
    servers = status.filter((s) => s.status === 'ready').map((s) => s.name);
  } catch (e) { /* ignore */ }
  mcpServerSelect.innerHTML = '';
  if (!servers.length) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = '（无已连接服务器）';
    mcpServerSelect.appendChild(opt);
    mcpServerSelect.disabled = true;
    mcpSelectedServer = null;
    if (window.api.setMcpServer) window.api.setMcpServer(null);
    saveChatCfg({ mcpServer: null });
    return;
  }
  mcpServerSelect.disabled = false;
  servers.forEach((name) => {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    mcpServerSelect.appendChild(opt);
  });
  // 保留之前的选择（若仍存在），否则默认第一个
  if (mcpSelectedServer && servers.includes(mcpSelectedServer)) {
    mcpServerSelect.value = mcpSelectedServer;
  } else {
    mcpSelectedServer = servers[0];
    mcpServerSelect.value = mcpSelectedServer;
    if (window.api.setMcpServer) window.api.setMcpServer(mcpSelectedServer);
    saveChatCfg({ mcpServer: mcpSelectedServer });
  }
}

function setMcpEnabled(v, silent) {
  mcpEnabled = !!v;
  mcpToggle.classList.toggle('on', mcpEnabled);
  mcpToggle.classList.toggle('off', !mcpEnabled);
  if (mcpStateEl) mcpStateEl.textContent = mcpEnabled ? '开' : '关';
  const tip = 'MCP 外部工具：' + (mcpEnabled ? '开' + (mcpSelectedServer ? '·' + mcpSelectedServer : '') : '关');
  mcpToggle.dataset.tip = tip;
  mcpToggle.title = tip;
  if (mcpServerSelect) mcpServerSelect.classList.toggle('hidden', !mcpEnabled);
  if (window.api.setMcpEnabled) window.api.setMcpEnabled(mcpEnabled);
  if (!silent) saveChatCfg({ mcpEnabled }); // MCP 开关也是会话级配置
  if (mcpEnabled) refreshMcpServerSelect();
}
mcpToggle.addEventListener('click', () => {
  setMcpEnabled(!mcpEnabled);
  saveChatCfg({ mcpServer: mcpSelectedServer });
});
if (mcpServerSelect) {
  mcpServerSelect.addEventListener('change', () => {
    mcpSelectedServer = mcpServerSelect.value || null;
    if (window.api.setMcpServer) window.api.setMcpServer(mcpSelectedServer);
    const tip = 'MCP 外部工具：开' + (mcpSelectedServer ? '·' + mcpSelectedServer : '');
    mcpToggle.dataset.tip = tip;
    mcpToggle.title = tip;
    saveChatCfg({ mcpServer: mcpSelectedServer });
  });
}
// MCP 服务器连接状态变化时刷新下拉（只在 MCP 开启时）
if (window.api.onMcpStatusChanged) {
  window.api.onMcpStatusChanged(async () => {
    if (mcpEnabled) {
      await refreshMcpServerSelect();
      if (computerUseAutoSelect) selectComputerUseIfReady();
    }
  });
}
setMcpEnabled(false); // 默认关闭，同步给主进程

/* ================= 内置 Computer Use（电脑操控）设置 ================= */
function initComputerUseSettings() {
  const toggle = document.getElementById('computer-use-toggle');
  const permsBtn = document.getElementById('btn-computer-use-perms');
  if (!toggle) return;
  toggle.checked = !!aiState.computerUseEnabled;
  if (aiState.computerUseEnabled) {
    // 启动时已是开启状态：开启 MCP 外部工具，并自动选中内置 ComputerUse 服务器
    computerUseAutoSelect = true;
    setMcpEnabled(true);
  }
  toggle.addEventListener('change', async () => {
    const on = toggle.checked;
    aiState.computerUseEnabled = on;
    await window.api.setComputerUse(on);
    // 开启 Computer Use 即开启 MCP 外部工具，并优先选中内置 ComputerUse 服务器
    setMcpEnabled(true);
    if (on) {
      computerUseAutoSelect = true;
      selectComputerUseIfReady(); // 若已连接就绪会立即选中，否则等状态变更回调选中
    }
  });
  if (permsBtn) {
    permsBtn.addEventListener('click', () => {
      if (window.api.openComputerUsePerms) window.api.openComputerUsePerms();
    });
  }
}

/* ================= 已安装技能自动更新设置 ================= */
function initSkillAutoUpdateSettings() {
  const toggle = document.getElementById('skill-auto-update-toggle');
  if (!toggle) return;
  window.api.aiGetSkillAutoUpdate().then((enabled) => { toggle.checked = !!enabled; });
  toggle.addEventListener('change', async () => {
    await window.api.aiSetSkillAutoUpdate(toggle.checked);
  });
}

// 当内置 ComputerUse 服务器出现在下拉（已连接就绪）时，自动选中它
function selectComputerUseIfReady() {
  if (!mcpServerSelect) return;
  const opts = Array.from(mcpServerSelect.options || []).map((o) => o.value);
  if (opts.includes('ComputerUse')) {
    mcpServerSelect.value = 'ComputerUse';
    mcpSelectedServer = 'ComputerUse';
    if (window.api.setMcpServer) window.api.setMcpServer('ComputerUse');
    saveChatCfg({ mcpEnabled: true, mcpServer: 'ComputerUse' });
    const tip = 'MCP 外部工具：开·ComputerUse';
    mcpToggle.dataset.tip = tip;
    mcpToggle.title = tip;
    computerUseAutoSelect = false;
  }
}

// 模型信息显示
function updateModelInfo() {
  const p = aiState.profiles.find((x) => x.id === aiState.activeId);
  if (p && p.model) {
    modelNameEl.textContent = p.model;
    if (modelIcoImgEl) modelIcoImgEl.src = getModelLogo(p) || 'assets/ai-agent.png';
    modelInfoEl.title = `模型：${p.model}\n提供商：${p.providerName}\n点击切换模型`;
    modelInfoEl.dataset.tip = `${p.model}`;
    modelInfoEl.classList.remove('warn');
  } else {
    modelNameEl.textContent = '未配置模型';
    if (modelIcoImgEl) modelIcoImgEl.src = 'assets/ai-agent.png';
    modelInfoEl.title = '请到「AI 设置」配置并启用模型';
    modelInfoEl.dataset.tip = '未配置模型';
    modelInfoEl.classList.add('warn');
  }
  updateEffortBadge();
}

/* ===== 思考强度切换器（聊天界面，模型名旁） ===== */
const effortBadgeEl = document.getElementById('effort-badge');
const effortNameEl = document.getElementById('effort-name');
const effortMenuEl = document.getElementById('effort-menu');
const effortMenuListEl = document.getElementById('effort-menu-list');

// 只在当前模型「配置里勾了档位」时才显示；没勾 = 该模型不支持强度 → 隐藏
function updateEffortBadge() {
  const p = aiState.profiles.find((x) => x.id === aiState.activeId);
  const levels = p && Array.isArray(p.effortLevels) ? p.effortLevels : [];
  if (!p || !levels.length) { effortBadgeEl.classList.add('hidden'); return; }
  const cur = levels.includes(p.effort) ? p.effort : levels[0];
  effortNameEl.textContent = effortLabel(cur);
  effortBadgeEl.classList.remove('hidden');
  effortBadgeEl.dataset.tip = `思考强度：${effortLabel(cur)}（点击切换）`;
  effortBadgeEl.title = effortBadgeEl.dataset.tip;
}

function renderEffortMenu() {
  const p = aiState.profiles.find((x) => x.id === aiState.activeId);
  const levels = p && Array.isArray(p.effortLevels) ? p.effortLevels : [];
  const cur = levels.includes(p && p.effort) ? p.effort : levels[0];
  effortMenuListEl.innerHTML = '';
  levels.forEach((v) => {
    const item = document.createElement('div');
    item.className = 'model-item' + (v === cur ? ' active' : '');
    item.innerHTML = `<div class="model-item-text"><div class="model-item-name">${effortLabel(v)}</div></div><div class="model-item-check">${v === cur ? '✓' : ''}</div>`;
    item.addEventListener('click', async (e) => {
      e.stopPropagation();
      // 选中即写入配置持久化，下次仍是这个档
      const state = await window.api.aiSaveProfile({ ...p, effort: v });
      aiState.profiles = state.profiles;
      aiState.activeId = state.activeId;
      updateEffortBadge();
      effortMenuEl.classList.add('hidden');
    });
    effortMenuListEl.appendChild(item);
  });
}

effortBadgeEl.addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = effortMenuEl.classList.contains('hidden');
  modelMenu.classList.add('hidden');   // 与模型菜单互斥，避免两个浮层叠在一起
  modelWrap.classList.remove('open');
  if (willOpen) renderEffortMenu();
  effortMenuEl.classList.toggle('hidden', !willOpen);
});
document.addEventListener('click', () => effortMenuEl.classList.add('hidden'));

// 模型切换器（右下角弹出菜单）
const modelWrap = document.querySelector('.model-wrap');
const modelMenu = document.getElementById('model-menu');
const modelMenuList = document.getElementById('model-menu-list');

// 根据 provider 取图标样式（兜底用首字母）
function modelIconClass(provider) {
  const map = { anthropic: 'a', openai: 'o', deepseek: 'd', minimax: 'm', moonshot: 'k', zhipu: 'z', qwen: 'q', doubao: 'db' };
  return map[provider] || 'x';
}
// 图标首字母（兜底）
function modelIconChar(p) {
  const m = { anthropic: 'A', openai: 'O', deepseek: 'D', minimax: 'M', moonshot: 'K', zhipu: 'Z', qwen: 'Q', doubao: 'B' };
  return m[p.provider] || (p.providerName || '?')[0].toUpperCase();
}

// 模型 logo 自动适配：返回 assets/models/*.svg 路径，未命中返回 null（交回首字母兜底）
function getModelLogo(p) {
  if (!p) return null;
  const base = (p.baseUrl || '').toLowerCase();
  const model = (p.model || '').toLowerCase();
  const prov = (p.provider || '').toLowerCase();

  // 1) 自定义接口：按 baseUrl 关键词匹配（ollama / 硅基流动 / 百炼 / 智谱 / 火山 等）
  if (prov === 'custom' || !prov) {
    const customMap = [
      ['ollama', 'ollama'],
      ['siliconflow', 'siliconflow'],
      ['dashscope', 'dashscope'],
      ['aliyun', 'dashscope'],
      ['bailian', 'dashscope'],
      ['bigmodel', 'zhipu'],
      ['zhipuai', 'zhipu'],
      ['volcengine', 'volcengine'],
      ['ark', 'volcengine'],
      ['minimax', 'minimax'],
      ['moonshot', 'kimi'],
      ['kimi', 'kimi'],
      ['deepseek', 'deepseek'],
      ['openai', 'openai'],
      ['anthropic', 'anthropic'],
      ['google', 'google'],
      ['gemini', 'google'],
      ['meta', 'meta'],
      ['llama', 'meta'],
      ['mistral', 'mistral'],
      ['qwen', 'qwen'],
    ];
    for (const [kw, file] of customMap) {
      if (base.includes(kw)) return `assets/models/${file}.svg`;
    }
  }

  // 2) 默认 provider：按 provider id 直接映射
  const provMap = {
    anthropic: 'anthropic',
    openai: 'openai',
    deepseek: 'deepseek',
    minimax: 'minimax',
    moonshot: 'kimi',
    zhipu: 'zhipu',
    qwen: 'qwen',
    doubao: 'doubao',
  };
  if (provMap[prov]) return `assets/models/${provMap[prov]}.svg`;

  // 3) 兜底：按模型名关键词（覆盖自定义未命中 baseUrl 的情况，如自定义里填 gpt-4o）
  const modelMap = [
    ['glm', 'zhipu'],
    ['qwen', 'qwen'],
    ['deepseek', 'deepseek'],
    ['kimi', 'kimi'],
    ['moonshot', 'kimi'],
    ['claude', 'anthropic'],
    ['gpt', 'openai'],
    ['o1', 'openai'], ['o3', 'openai'], ['o4', 'openai'],
    ['llama', 'meta'],
    ['gemini', 'google'],
    ['doubao', 'doubao'],
    ['minimax', 'minimax'],
    ['abab', 'minimax'],
    ['spark', 'zhipu'],
  ];
  for (const [kw, file] of modelMap) {
    if (model.includes(kw)) return `assets/models/${file}.svg`;
  }

  return null;
}

// 渲染模型图标：命中 logo 用 <img>，未命中回退首字母圆形
function modelIconHtml(p) {
  const logo = getModelLogo(p);
  if (logo) {
    return `<img class="model-item-ico-img" src="${logo}" alt="">`;
  }
  return `<div class="model-item-ico ${modelIconClass(p.provider)}">${modelIconChar(p)}</div>`;
}

function renderModelMenu() {
  if (!aiState.profiles.length) {
    modelMenuList.innerHTML = '<div class="model-menu-empty">暂无模型配置<br><small>请到「AI 设置」添加</small></div>';
    return;
  }
  modelMenuList.innerHTML = '';
  // 按 providerName 分组（每家服务商一组）
  const groups = {};
  aiState.profiles.forEach((p) => {
    const key = p.providerName || '自定义';
    if (!groups[key]) groups[key] = [];
    groups[key].push(p);
  });
  Object.entries(groups).forEach(([name, profiles]) => {
    const g = document.createElement('div');
    g.className = 'model-group';
    if (Object.keys(groups).length > 1) {
      const label = document.createElement('div');
      label.className = 'model-group-label';
      label.textContent = name;
      g.appendChild(label);
    }
    profiles.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'model-item' + (p.id === aiState.activeId ? ' active' : '');
      const isActive = p.id === aiState.activeId;
      item.innerHTML = `
        ${modelIconHtml(p)}
        <div class="model-item-text">
          <div class="model-item-name">${p.model || '（未选模型）'}</div>
          <div class="model-item-desc">${p.providerName} · ${p.type === 'anthropic' ? 'Anthropic' : 'OpenAI'}</div>
        </div>
        <div class="model-item-check">${isActive ? '✓' : ''}</div>`;
      item.addEventListener('click', async (e) => {
        e.stopPropagation();
        await switchModel(p.id, p.model);
      });
      g.appendChild(item);
    });
    modelMenuList.appendChild(g);
  });
}

async function switchModel(profileId, model) {
  try {
    const state = await window.api.aiSetActive(profileId, model);
    aiState.profiles = state.profiles;
    aiState.activeId = state.activeId;
    updateModelInfo();
    closeModelMenu();
    saveChatCfg({ profileId: state.activeId, model: model || null }); // 模型是会话级配置
    // 在聊天区显示切换提示
    const p = aiState.profiles.find((x) => x.id === profileId);
    if (p) addBubble('system', `已切换到 ${p.providerName} 的 ${p.model || '（未选模型）'}`);
  } catch (e) {
    addBubble('system', `切换失败：${e.message}`);
  }
}

function openModelMenu() {
  renderModelMenu();
  modelMenu.classList.remove('hidden');
  modelWrap.classList.add('open');
}
function closeModelMenu() {
  modelMenu.classList.add('hidden');
  modelWrap.classList.remove('open');
}
function toggleModelMenu() {
  if (modelMenu.classList.contains('hidden')) openModelMenu();
  else closeModelMenu();
}

modelInfoEl.addEventListener('click', (e) => {
  e.stopPropagation();
  const p = aiState.profiles.find((x) => x.id === aiState.activeId);
  if (!p || !p.model) {
    // 未配置 → 跳设置
    openSettingsModal('settings-ai-config');
  } else {
    toggleModelMenu();
  }
});
// 点击其它地方关闭
document.addEventListener('click', (e) => {
  if (!modelWrap.contains(e.target)) closeModelMenu();
});

function addBubble(role, text) {
  const wrap = document.createElement('div');
  wrap.className = 'chat-msg ' + role;
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  bubble.textContent = text;
  wrap.appendChild(bubble);
  msgEl().appendChild(wrap);
  msgEl().scrollTop = msgEl().scrollHeight;
  return bubble;
}

// 在对话区追加一条「系统提示」气泡（如中断提示）
function appendSystemLine(text) {
  return addBubble('system', text);
}

// 清理没有任何文字内容的 AI 气泡（防止流式输出或历史恢复时留下空条）
function removeEmptyAssistantBubbles() {
  if (!msgEl()) return;
  msgEl().querySelectorAll('.chat-msg.assistant .chat-bubble').forEach((b) => {
    if (!b.textContent.trim()) {
      const wrap = b.closest('.chat-msg');
      if (wrap) wrap.remove();
    }
  });
}

function addToolLine(name, detail) {
  const div = document.createElement('div');
  div.className = 'chat-tool';
  const label = document.createElement('span');
  label.className = 'tool-name';
  label.textContent = '⚙ ' + name;
  div.append(label, document.createTextNode(' ' + detail));
  msgEl().appendChild(div);
  msgEl().scrollTop = msgEl().scrollHeight;
  return div;
}

function toolSummary(name, input) {
  if (!input) return '';
  const p = input.path || input.folder || (input.files && input.files[0]) || input.pattern || input.name || '';
  const extra = input.files ? `（共 ${input.files.length} 个文件）` : '';
  return (p || JSON.stringify(input).slice(0, 80)) + extra;
}

// 智能体事件（并发：每条事件都带 meta = { runId, chatId }，非当前会话的任务只落库、不渲染）
// 事件是否属于「当前正在看的会话」：没有 meta 时按旧行为放行
function isActiveRun(meta) {
  return !meta || !meta.chatId || meta.chatId === activeChatId;
}
function runIdOf(meta) { return (meta && meta.runId) || '__legacy__'; }

window.api.onAiText((t, meta) => {
  // 文本段累积（与界面解耦，切走会话后内容仍能正确落库）
  // 并发：按 runId 分开累积，避免两个会话的文本互相污染
  const s = segStateOf(runIdOf(meta));
  if (!s.open) { s.open = true; s.cur = ''; }
  // 流式下每片只是模型回复的一小段，必须直接拼接；插 \n 会让每片独占一行（气泡被压成竖条）
  s.cur += t;
  s.last = s.cur;
  // 用户已切到其他会话 / 这是别的会话的任务：写进该 run 的离屏容器（切回来即可见），不占用当前界面
  withTarget(resolveTarget(meta), () => {
    if (renderHost) {
      // 离屏（后台会话）：不走打字机（rAF 在后台不可靠），直接整片累加
      let b = getCurBubble();
      if (!b) { b = addBubble('assistant', ''); setCurBubble(b); }
      b.textContent += t;
      return;
    }
    clearThinkingHint(); // 首字到达：撤掉「思考中…」占位
    if (!currentAssistantBubble) currentAssistantBubble = addBubble('assistant', '');
    enqueueTypeText(t);  // 入队后由打字机匀速吐出，而不是整片一次刷出
  });
});

// 引导消息已被注入到正在跑的任务（下一轮生效，当前轮不中断）
window.api.onAiSteerAck((d, meta) => {
  withTarget(resolveTarget(meta), () => addEventLine('➤ 已引导到正在运行的任务：' + ((d && d.text) || '')));
});

// 模型进入深度思考（推 reasoning_content）：占位立刻切成「深度思考中…」
window.api.onAiReasoning((meta) => {
  if (!isActiveRun(meta)) return;
  const run = getChatRun(meta && meta.chatId);
  if (run) run.deep = true;
  if (!thinkingWrap || thinkingDeep) return;
  thinkingDeep = true;
  renderThinkingLabel();
});

window.api.onAiToolStart(({ name, input }, meta) => {
  segStateOf(runIdOf(meta)).open = false; // 工具调用打断当前文本段
  withTarget(resolveTarget(meta), () => {
    // 打字机队列属于「可见的那个会话」，离屏时绝不能 flush（会写串容器）
    if (!renderHost) flushTypeText(); // 先把队列里没吐完的字补上，否则下面判空会把有内容的气泡误删
    // 助手只调用工具没出文字时，把空文字气泡清掉，避免留下空条
    const b = getCurBubble();
    if (b && !b.textContent.trim()) {
      const emptyWrap = b.closest('.chat-msg');
      if (emptyWrap) emptyWrap.remove();
    }
    setCurBubble(null);
    addToolLine(name, toolSummary(name, input));
  });
});

window.api.onAiToolEnd(({ name, input, result }, meta) => {
  withTarget(resolveTarget(meta), () => {
    addToolLine(name + ' ✓', result.slice(0, 200) + (result.length > 200 ? '…' : ''));
    if (!renderHost) captureWorkItem(name, input, result); // 右侧「工作完成」列表只记当前会话的
  });
});

// ========== 右侧栏「工作完成」列表 ==========
const WORK_TYPES = {
  write_file: { type: 'file', icon: '📄' },
  edit_file: { type: 'file', icon: '✏️' },
  open_file: { type: 'openfile', icon: '📂' },
  open_url: { type: 'web', icon: '🌐' },
};
const workListEl = document.getElementById('work-list');
const workEmptyEl = document.getElementById('work-empty');
const workCountEl = document.getElementById('work-count');
const btnClearWork = document.getElementById('btn-clear-work');
let workItems = [];

function basenameOf(p) {
  if (!p) return '';
  const i = Math.max(String(p).lastIndexOf('/'), String(p).lastIndexOf('\\'));
  return i >= 0 ? p.slice(i + 1) : p;
}
function fmtHM(d) {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return h + ':' + m;
}

// 把一条「已完成」记录写进右栏「工作完成」并自动展开右栏（AI 工具与自带文件处理共用）
function addWorkItem(item) {
  if (!item) return;
  const p = item.path || null;
  const u = item.url || null;
  if (!p && !u) return;
  workItems.unshift({
    type: item.type || 'file',
    icon: item.icon || '📄',
    name: item.name || (item.type === 'web' ? u : basenameOf(p)),
    path: p,
    url: u,
    time: fmtHM(new Date()),
    fresh: true, // 本会话刚完成 → 内联显示「在线预览」；重新打开后改为「文件信息」
  });
  if (workItems.length > 200) workItems.pop();
  renderWorkList();
  saveWorkItems();
  // 自动展开右侧栏并切到「工作完成」标签，让用户立刻看到产出
  openRightSidebar();
  switchRightTab('work');
}

function captureWorkItem(name, input, result) {
  const def = WORK_TYPES[name];
  if (!def) return;
  // 跳过失败 / 用户取消的操作
  if (!result || /^(错误|用户取消|用户拒绝|工具执行出错)/.test(String(result).trim())) return;
  const inp = input || {};
  let path = null, url = null;
  if (def.type === 'web') { url = inp.url; if (!url) return; }
  else { path = inp.path; if (!path) return; }
  addWorkItem({ type: def.type, icon: def.icon, path, url });
}

function renderWorkList() {
  if (!workListEl) return;
  workListEl.innerHTML = '';
  if (!workItems.length) {
    if (workEmptyEl) workEmptyEl.classList.remove('hidden');
    updateWorkBadge();
    return;
  }
  if (workEmptyEl) workEmptyEl.classList.add('hidden');
  workItems.forEach((it, idx) => {
    const div = document.createElement('div');
    div.className = 'work-item' + (it.fresh ? ' work-fresh' : '');
    div.dataset.type = it.type;
    if (it.path) div.dataset.path = it.path;
    if (it.url) div.dataset.url = it.url;

    const ico = document.createElement('span');
    ico.className = 'work-ico';
    ico.textContent = it.icon;

    const meta = document.createElement('div');
    meta.className = 'work-meta';
    const nm = document.createElement('div');
    nm.className = 'work-name';
    nm.textContent = it.name;
    const sub = document.createElement('div');
    sub.className = 'work-sub';
    sub.textContent = it.type === 'web' ? it.url : it.path;
    meta.append(nm, sub);

    const tm = document.createElement('span');
    tm.className = 'work-time';
    tm.textContent = it.time;

    div.append(ico, meta, tm);

    // 操作区：打开（默认程序）/ 在访达显示
    const actions = document.createElement('div');
    actions.className = 'work-actions';
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'work-open-btn';
    openBtn.textContent = it.type === 'web' ? '打开网页' : '打开';
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.type === 'web' && it.url) window.open(it.url, '_blank');
      else if (it.path) window.api.openFile(it.path);
    });
    const revealBtn = document.createElement('button');
    revealBtn.type = 'button';
    revealBtn.className = 'work-reveal-btn';
    revealBtn.textContent = '在访达显示';
    revealBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (it.path) window.api.revealInFolder(it.path);
    });
    actions.append(openBtn, revealBtn);
    div.appendChild(actions);

    // 点击卡片（非按钮）→ 打开右侧「预览页面」（不是直接打开文件）
    div.addEventListener('click', () => {
      showFilePreview(it);
    });
    workListEl.appendChild(div);
  });
  updateWorkBadge();
}

// 「工作完成」预览页面：右侧栏整页变成文件预览，鼠标可上下滚动
const previewPanelEl = document.querySelector('.right-sidebar-panel[data-panel="preview"]');
const previewBodyEl = document.getElementById('preview-view-body');
const previewBackBtn = document.getElementById('btn-preview-back');
const rightSidebarBodyEl = document.getElementById('right-sidebar-body');
const rightSidebarTabsEl = document.getElementById('right-sidebar-tabs');

function showFilePreview(it) {
  if (!previewPanelEl || !previewBodyEl) return;
  // 切到预览面板 + 隐藏 tabs / 去 padding 让预览铺满
  document.querySelectorAll('.right-sidebar-panel').forEach((p) => {
    p.classList.toggle('active', p.dataset.panel === 'preview');
  });
  if (rightSidebarTabsEl) rightSidebarTabsEl.classList.add('hidden');
  if (rightSidebarBodyEl) rightSidebarBodyEl.classList.add('preview-mode');
  // 标题栏显示文件名（顺手覆盖）
  const titleEl = document.getElementById('right-sidebar-title');
  if (titleEl) titleEl.textContent = it.name || (it.type === 'web' ? it.url : basenameOf(it.path)) || '预览';
  // 清空 + 渲染（复用 renderWorkPreview，自带工具栏/缩放/打开按钮）
  previewBodyEl.innerHTML = '';
  renderWorkPreview(previewBodyEl, it);
}

function hideFilePreview() {
  // 切回 work 面板 + 恢复 tabs / padding
  document.querySelectorAll('.right-sidebar-panel').forEach((p) => {
    p.classList.toggle('active', p.dataset.panel === 'work');
  });
  if (rightSidebarTabsEl) rightSidebarTabsEl.classList.remove('hidden');
  if (rightSidebarBodyEl) rightSidebarBodyEl.classList.remove('preview-mode');
  // 标题还原（取当前激活 tab 的 data-title）
  const activeTab = rightSidebarTabsEl && rightSidebarTabsEl.querySelector('.right-sidebar-tab.active');
  const titleEl = document.getElementById('right-sidebar-title');
  if (titleEl && activeTab) titleEl.textContent = activeTab.dataset.title || '最近消息';
  if (previewBodyEl) previewBodyEl.innerHTML = '';
}

if (previewBackBtn) previewBackBtn.addEventListener('click', hideFilePreview);

// 内联「在线预览」：图片显示缩略图，文本显示片段，其它显示文件类型图标
// （当前仅在「工作完成」列表项点击 → 右侧「预览页面」调用此函数渲染）
function renderWorkPreview(container, it) {
  // 清空容器（原代码会先放占位图标再异步替换，新实现统一在 pane 内渲染）
  while (container.firstChild) container.removeChild(container.firstChild);

  // 顶部工具栏：文件名 + 缩放 + 「打开」
  const toolbar = document.createElement('div');
  toolbar.className = 'work-preview-toolbar';

  const name = document.createElement('span');
  name.className = 'work-preview-name';
  name.textContent = it.name || (it.type === 'web' ? it.url : basenameOf(it.path));
  name.title = it.path || it.url || '';
  toolbar.appendChild(name);

  const zoomSel = document.createElement('select');
  zoomSel.className = 'work-preview-zoom';
  zoomSel.title = '缩放';
  zoomSel.innerHTML =
    '<option value="auto">按宽</option>' +
    '<option value="50">50%</option>' +
    '<option value="75">75%</option>' +
    '<option value="100">100%</option>' +
    '<option value="150">150%</option>';
  zoomSel.value = 'auto';
  toolbar.appendChild(zoomSel);

  const openBtn = document.createElement('button');
  openBtn.className = 'work-preview-open';
  openBtn.type = 'button';
  openBtn.textContent = '打开';
  openBtn.title = '用默认程序打开';
  openBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const target = it.path || it.url;
    if (target && window.api.openFile) window.api.openFile(target);
  });
  toolbar.appendChild(openBtn);

  container.appendChild(toolbar);

  // 内容区
  const pane = document.createElement('div');
  pane.className = 'work-preview-pane';
  pane.dataset.zoom = 'auto';
  container.appendChild(pane);

  // 缩放控制：CSS zoom 作用于整个 pane（iframe/img/pre/html 都生效）
  zoomSel.addEventListener('change', () => {
    pane.dataset.zoom = zoomSel.value;
    pane.style.zoom = zoomSel.value === 'auto' ? '' : String(parseInt(zoomSel.value, 10) / 100);
  });

  // 外部网页：直接 iframe
  if (it.type === 'web' && it.url) {
    renderPreviewWeb(pane, it);
    return;
  }
  if (!it.path) {
    pane.textContent = '无文件路径';
    return;
  }
  if (!window.api.previewFile) {
    pane.textContent = '预览通道不可用';
    return;
  }
  window.api.previewFile(it.path).then((r) => {
    if (!r || !r.ok) {
      pane.textContent = '预览失败：' + ((r && r.error) || '未知错误');
      return;
    }
    switch (r.kind) {
      case 'pdf':       renderPreviewPdf(pane, r, it); break;
      case 'image':     renderPreviewImage(pane, r, it); break;
      case 'text':      renderPreviewText(pane, r, it); break;
      case 'html':      renderPreviewHtml(pane, r, it); break;
      case 'unsupported': renderPreviewUnsupported(pane, r, it); break;
      default:          pane.textContent = '未知预览类型';
    }
  }).catch((e) => {
    pane.textContent = '预览失败：' + (e && e.message || String(e));
  });
}

// 各 kind 渲染分支
function renderPreviewPdf(pane, r, it) {
  const iframe = document.createElement('iframe');
  iframe.className = 'preview-iframe';
  // Chromium 内置 PDF 查看器：file:// 直接渲染；fromOffice 转换出来的 PDF 也在缓存里。
  // #zoom=page-width 强制按宽度适配（默认 page-fit 会把所有页面整体缩到塞进 iframe，
  // 竖版 A4 会被压成窄条；这里 iframe 高度跟随外层，鼠标滚轮上下翻页）。
  iframe.src = 'file://' + r.path + '#zoom=page-width';
  pane.appendChild(iframe);
}

function renderPreviewImage(pane, r, it) {
  const img = document.createElement('img');
  img.className = 'preview-image';
  img.alt = it.name || '';
  img.src = r.dataUrl;
  pane.appendChild(img);
}

function renderPreviewText(pane, r, it) {
  const wrap = document.createElement('div');
  wrap.className = 'preview-text-wrap';
  // 大文本提示（避免误以为被截断）
  const header = document.createElement('div');
  header.className = 'preview-text-head';
  header.textContent = (r.lang ? r.lang : 'text') + '　·　' + (it.name || basenameOf(it.path));
  wrap.appendChild(header);
  const pre = document.createElement('pre');
  pre.className = 'preview-text';
  if (r.lang) pre.classList.add('lang-' + r.lang);
  pre.textContent = r.text;
  wrap.appendChild(pre);
  pane.appendChild(wrap);
}

function renderPreviewHtml(pane, r, it) {
  // 用 sandbox iframe 加载本地 HTML：限制脚本/表单/弹窗，保留同源以加载相对资源
  const iframe = document.createElement('iframe');
  iframe.className = 'preview-iframe';
  iframe.setAttribute('sandbox', 'allow-same-origin');
  iframe.src = 'file://' + r.path;
  pane.appendChild(iframe);
}

function renderPreviewWeb(pane, it) {
  const iframe = document.createElement('iframe');
  iframe.className = 'preview-iframe';
  iframe.src = it.url;
  pane.appendChild(iframe);
}

function renderPreviewUnsupported(pane, r, it) {
  const div = document.createElement('div');
  div.className = 'preview-unsupported';
  const reasonMap = {
    too_large: '文件太大，暂不支持预览（请点「打开」用其他程序查看）',
    no_libreoffice: '需要安装 LibreOffice 才能预览 Office 文档',
  };
  const msg = reasonMap[r.reason] || '此文件类型暂不支持内联预览';
  div.textContent = msg;
  pane.appendChild(div);
}

// 「文件信息」：大小 / 修改时间 / 路径（重新打开后展示）
function renderWorkInfo(container, it) {
  if (it.type === 'web' || !it.path) {
    container.appendChild(createAttFileIcon(null));
    return;
  }
  const iconWrap = createAttFileIcon(fileIconForName(it.name || it.path));
  container.appendChild(iconWrap);
  const info = document.createElement('div');
  info.className = 'work-info-detail';
  const pathLine = document.createElement('div');
  pathLine.className = 'work-info-path';
  pathLine.textContent = it.path;
  pathLine.title = it.path;
  info.appendChild(pathLine);
  const dot = document.createElement('div');
  dot.className = 'work-info-row';
  dot.textContent = '读取中…';
  info.appendChild(dot);
  container.appendChild(info);
  if (window.api.getFileInfo) {
    window.api.getFileInfo(it.path).then((r) => {
      if (!r || !r.ok) return;
      if (!r.exists) { dot.textContent = '⚠️ 文件已不存在（可能已移动或删除）'; dot.classList.add('missing'); return; }
      const size = formatSize(r.size);
      const dt = r.mtime ? fmtDateTime(new Date(r.mtime)) : '';
      dot.textContent = (size ? '大小 ' + size : '') + (dt ? '　·　修改 ' + dt : '');
    }).catch(() => {});
  }
}

function fmtDateTime(d) {
  if (!d || isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function saveWorkItems() {
  if (!window.api.saveWorkItems) return;
  const payload = workItems.map((it) => ({
    type: it.type, icon: it.icon, name: it.name,
    path: it.path || null, url: it.url || null, time: it.time, fresh: false,
  }));
  try { window.api.saveWorkItems(payload); } catch (_) {}
}

function updateWorkBadge() {
  if (!workCountEl) return;
  const n = workItems.length;
  workCountEl.textContent = n > 99 ? '99+' : String(n);
  workCountEl.classList.toggle('hidden', n === 0);
}

function switchRightTab(tabId) {
  const tab = rightSidebarTabs && rightSidebarTabs.querySelector('.right-sidebar-tab[data-tab="' + tabId + '"]');
  if (!tab) return;
  document.querySelectorAll('.right-sidebar-tab').forEach((t) => t.classList.toggle('active', t === tab));
  document.querySelectorAll('.right-sidebar-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tabId));
  if (rightSidebarTitle) rightSidebarTitle.textContent = tab.dataset.title || tab.textContent || '最近消息';
}

// app 启动时恢复上次的「工作完成」记录（标记为非 fresh → 显示文件信息）
function initWorkItems() {
  if (!window.api.loadWorkItems) return;
  window.api.loadWorkItems().then((saved) => {
    if (Array.isArray(saved) && saved.length) {
      workItems = saved.slice(0, 200).map((it) => ({ ...it, fresh: false }));
      renderWorkList();
    }
  }).catch(() => {});
}
initWorkItems();

if (btnClearWork) btnClearWork.addEventListener('click', () => {
  workItems = [];
  renderWorkList();
  saveWorkItems();
});

/* ---- 授权 / 提问弹条：并发下多个任务可能同时请求，按先后顺序排队展示 ---- */
// 每条弹条记住自己属于哪个 runId，回答时带回去，避免答到别的任务头上。
let promptQueue = [];    // [{ kind, payload, runId, chatId }]
let activePrompt = null; // 当前展示的那一条
function pushPrompt(p) { promptQueue.push(p); showNextPrompt(); }
function showNextPrompt() {
  if (activePrompt || !promptQueue.length) return;
  const p = promptQueue.shift();
  activePrompt = p;
  if (p.kind === 'confirm') showConfirmBar(p.payload);
  else if (p.kind === 'ask') showAskBar(p.payload);
  else if (p.kind === 'install') showInstallBar(p.payload);
}
function closeActivePrompt() { activePrompt = null; showNextPrompt(); }
function activePromptRunId() { return activePrompt ? activePrompt.runId : undefined; }

const CONFIRM_ICONS = { 'write': '✍️', 'edit': '✏️', 'batch': '🔁', 'open-file': '📂', 'open-url': '🌐', 'mcp': '🔌', 'install_dependency': '📦' };
function showConfirmBar(payload) {
  const type = payload && typeof payload === 'object' ? payload.type : null;
  const title = (payload && payload.title) || '需要授权';
  const desc = (payload && payload.desc) || (typeof payload === 'string' ? payload : '');
  confirmIcon.textContent = CONFIRM_ICONS[type] || '🔒';
  confirmTitle.textContent = title;
  confirmText.textContent = desc;
  rememberBox.checked = false;
  confirmBar.classList.remove('hidden');
}
window.api.onAiConfirm((payload, meta) => {
  pushPrompt({ kind: 'confirm', payload, runId: meta && meta.runId, chatId: meta && meta.chatId });
});

// 用户选择题（ask_user 工具）：展示问题+选项，用户点击后把选择回传给主进程
const askUserBar = document.getElementById('ask-user-bar');
const askUserQuestionEl = document.getElementById('ask-user-question');
const askUserOptionsEl = document.getElementById('ask-user-options');
const askUserCustomInput = document.getElementById('ask-user-custom');

function answerAskUser(text) {
  if (!askUserBar) return;
  askUserBar.classList.add('hidden');
  if (askUserCustomInput) askUserCustomInput.value = '';
  window.api.aiAskUserReply(text, activePromptRunId());
  closeActivePrompt();
}

function showAskBar(payload) {
  if (!askUserBar) return;
  askUserQuestionEl.textContent = (payload && payload.question) || '请选择';
  askUserOptionsEl.innerHTML = '';
  const opts = (payload && Array.isArray(payload.options)) ? payload.options : [];
  opts.forEach((o, i) => {
    const btn = document.createElement('button');
    btn.className = 'ask-option';
    const num = document.createElement('span');
    num.className = 'ask-num';
    num.textContent = (i + 1) + '.';
    const body = document.createElement('span');
    body.className = 'ask-opt-body';
    const lab = document.createElement('span');
    lab.className = 'ask-opt-label';
    lab.textContent = (o && o.label) || ('选项 ' + (i + 1));
    body.appendChild(lab);
    if (o && o.description) {
      const d = document.createElement('span');
      d.className = 'ask-opt-desc';
      d.textContent = o.description;
      body.appendChild(d);
    }
    btn.append(num, body);
    btn.addEventListener('click', () => answerAskUser((o && o.label) || ''));
    askUserOptionsEl.appendChild(btn);
  });
  askUserBar.classList.remove('hidden');
  if (chatMessagesEl) chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}
window.api.onAiAskUser((payload, meta) => {
  pushPrompt({ kind: 'ask', payload, runId: meta && meta.runId, chatId: meta && meta.chatId });
});
const btnAskSkip = document.getElementById('btn-ask-skip');
if (btnAskSkip) btnAskSkip.addEventListener('click', () => answerAskUser(null));
const btnAskCustom = document.getElementById('btn-ask-custom');
if (btnAskCustom) btnAskCustom.addEventListener('click', () => {
  const v = (askUserCustomInput.value || '').trim();
  if (v) answerAskUser(v);
});
if (askUserCustomInput) askUserCustomInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && btnAskCustom) btnAskCustom.click();
});

// Todo 任务清单
const todoPanel = document.getElementById('todo-panel');
const todoListEl = document.getElementById('todo-list');
window.api.onAiTodo((todos, meta) => {
  if (!isActiveRun(meta)) return; // 后台会话的 todo 不覆盖当前界面的清单
  lastTodos = Array.isArray(todos) ? todos.slice() : [];
  if (!todos.length) { todoPanel.classList.add('hidden'); return; }
  todoPanel.classList.remove('hidden');
  todoListEl.innerHTML = '';
  const icons = { pending: '○', in_progress: '◐', completed: '●' };
  todos.forEach((t) => {
    const li = document.createElement('li');
    const ico = document.createElement('span');
    ico.className = 't-ico t-' + t.status;
    ico.textContent = icons[t.status] || '○';
    const text = document.createElement('span');
    text.className = 't-' + t.status;
    text.textContent = t.status === 'in_progress' && t.activeForm ? t.activeForm : t.content;
    li.append(ico, text);
    todoListEl.appendChild(li);
  });
});

// 子代理 / 压缩事件
function addEventLine(text) {
  const div = document.createElement('div');
  div.className = 'chat-event';
  div.textContent = text;
  msgEl().appendChild(div);
  msgEl().scrollTop = msgEl().scrollHeight;
}
// 子代理 / 压缩事件：后台会话写进它自己的离屏容器，切回来照样能看到
const runEventLine = (meta, text) => withTarget(resolveTarget(meta), () => addEventLine(text));
window.api.onAiSubagentStart((d, meta) => { runEventLine(meta, `⟶ 启动子代理「${d.description}」（${d.type === 'explore' ? '只读探索' : '通用'}）`); });
window.api.onAiSubagentEnd((d, meta) => { runEventLine(meta, `⟵ 子代理「${d.description}」完成`); });
window.api.onAiCompact((meta) => { runEventLine(meta, '⟲ 对话过长，已自动压缩历史'); });

document.getElementById('btn-confirm-yes').addEventListener('click', () => {
  const remember = rememberBox.checked;
  confirmBar.classList.add('hidden');
  window.api.aiConfirmReply(true, remember, activePromptRunId());
  closeActivePrompt();
});
document.getElementById('btn-confirm-no').addEventListener('click', () => {
  confirmBar.classList.add('hidden');
  window.api.aiConfirmReply(false, false, activePromptRunId());
  closeActivePrompt();
});

// 技能安装授权
const installSkillBar = document.getElementById('install-skill-bar');
const installSkillText = document.getElementById('install-skill-text');
function showInstallBar(info) {
  installSkillText.textContent = `AI 助手请求安装技能「${info.name}」（${info.description}）`;
  installSkillBar.classList.remove('hidden');
}
window.api.onAiInstallSkill((info, meta) => {
  pushPrompt({ kind: 'install', payload: info, runId: meta && meta.runId, chatId: meta && meta.chatId });
});
document.getElementById('btn-install-skill-yes').addEventListener('click', () => {
  installSkillBar.classList.add('hidden');
  window.api.aiInstallSkillReply(true, activePromptRunId());
  closeActivePrompt();
});
document.getElementById('btn-install-skill-no').addEventListener('click', () => {
  installSkillBar.classList.add('hidden');
  window.api.aiInstallSkillReply(false, activePromptRunId());
  closeActivePrompt();
});

// AI 改了替换规则时，刷新替换框架界面
window.api.onRulesChanged((rules) => {
  state.rules = rules.map((r) => ({ ...r }));
  renderRules();
  window.api.syncRules(state.rules);
});

// 确保有活跃对话（发消息时自动创建）
function ensureActiveChat() {
  if (activeChatId) return;
  const chat = {
    id: genChatId(),
    title: '新对话',
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    archived: false,
    customTitle: false,
  };
  chatList.unshift(chat);
  activeChatId = chat.id;
  renderChatList();
}

/* ================= 对话框附件（拖拽文件发送） ================= */
const IMG_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'heic', 'ico'];
function attachmentKindFromName(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return IMG_EXTS.includes(ext) ? 'image' : 'file';
}

// 文件类型 → 图标资源映射（对应 app/renderer/assets/file-icons/ 下的 PNG）
const FILE_ICON_MAP = {
  doc: 'doc.png', docx: 'DOCX.png', dotx: 'word.png',
  xls: 'XLS.png', xlsx: 'XLSX.png', xlsm: 'excel.png', csv: 'excel.png',
  ppt: 'pptx.png', pptx: 'pptx.png', ppsx: 'pptx.png', pps: 'pptx.png',
  pdf: 'pdf.png',
  txt: 'txt.png', md: 'txt.png', rtf: 'txt.png', log: 'txt.png',
  jpg: 'jpg.png', jpeg: 'jpg.png',
  png: 'png.png',
  svg: 'svg.png',
};
function fileIconForName(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const icon = FILE_ICON_MAP[ext];
  return icon ? `assets/file-icons/${icon}` : null;
}
function createAttFileIcon(iconPath) {
  const el = document.createElement('div');
  el.className = 'att-fileicon' + (iconPath ? ' has-img' : '');
  if (iconPath) {
    const img = document.createElement('img');
    img.src = iconPath;
    img.alt = '';
    el.appendChild(img);
  } else {
    el.textContent = '📄';
  }
  return el;
}

function formatSize(n) {
  if (!n) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}

// 构建单个附件 chip：图标 / 缩略图 + 名称 +（可选）大小 +（可选）移除按钮
function buildAttChip(a, showThumb, showSize, onRemove) {
  const kind = a.kind || attachmentKindFromName(a.name);
  const isImage = kind === 'image';
  const iconPath = fileIconForName(a.name);
  const chip = document.createElement('div');
  chip.className = 'att-chip' + (isImage ? ' att-img' : '');

  // 图片优先显示真实缩略图；无 dataUrl 时异步读取本地文件，并用格式图标占位
  if (isImage && showThumb && a.dataUrl) {
    const img = document.createElement('img');
    img.className = 'att-thumb';
    img.src = a.dataUrl;
    img.onerror = () => { img.replaceWith(createAttFileIcon(iconPath || 'assets/file-icons/png.png')); };
    chip.appendChild(img);
  } else if (isImage && showThumb && window.api.readImageThumb) {
    const placeholder = createAttFileIcon(iconPath || 'assets/file-icons/png.png');
    chip.appendChild(placeholder);
    window.api.readImageThumb(a.path).then((dataUrl) => {
      if (!dataUrl) return;
      const img = document.createElement('img');
      img.className = 'att-thumb';
      img.src = dataUrl;
      img.onerror = () => { img.replaceWith(createAttFileIcon(iconPath || 'assets/file-icons/png.png')); };
      placeholder.replaceWith(img);
    }).catch(() => {});
  } else {
    chip.appendChild(createAttFileIcon(iconPath));
  }

  const meta = document.createElement('div');
  meta.className = 'att-meta';
  const nm = document.createElement('div');
  nm.className = 'att-name';
  nm.textContent = a.name || '';
  nm.title = a.name || '';
  meta.appendChild(nm);
  if (showSize && a.size) {
    const sz = document.createElement('div');
    sz.className = 'att-size';
    sz.textContent = formatSize(a.size);
    meta.appendChild(sz);
  }
  chip.appendChild(meta);

  if (typeof onRemove === 'function') {
    const rm = document.createElement('button');
    rm.className = 'att-remove';
    rm.type = 'button';
    rm.textContent = '×';
    rm.title = '移除附件';
    rm.addEventListener('click', () => onRemove(a.id));
    chip.appendChild(rm);
  }

  return chip;
}

// 把附件视图（缩略图 / 文件图标 + 名称）追加到容器
function appendAttachmentViews(container, attachments, showThumb) {
  if (!attachments || !attachments.length) return;
  const list = document.createElement('div');
  list.className = 'att-list';
  for (const a of attachments) {
    const chip = buildAttChip(a, showThumb, false, null);
    if (chip) list.appendChild(chip);
  }
  container.appendChild(list);
}

// 渲染用户消息气泡（含附件预览）
function addUserMessage(text, attachments) {
  const wrap = document.createElement('div');
  wrap.className = 'chat-msg user';
  const bubble = document.createElement('div');
  bubble.className = 'chat-bubble';
  if (text) bubble.textContent = text;
  wrap.appendChild(bubble);
  if (attachments && attachments.length) appendAttachmentViews(wrap, attachments, true);
  msgEl().appendChild(wrap);
  msgEl().scrollTop = msgEl().scrollHeight;
  return bubble;
}

// 把附件加入待发送列表。meta 形式：
//   · 拖入的 File 对象：{ path, name, type, size, file }（file 用于本地读缩略图）
//   · 文件框 / 粘贴图片：{ path, name, size, type/mime, dataUrl? }
function addAttachment(meta) {
  if (!meta || !meta.path) return;
  const name = meta.name || meta.path.split('/').pop();
  const kind = attachmentKindFromName(name);
  const item = {
    id: ++attachmentSeq,
    name,
    path: meta.path,
    kind,
    mime: meta.type || meta.mime || '',
    size: meta.size || 0,
    dataUrl: meta.dataUrl || null,
  };
  // 拖入的 File 对象：用 FileReader 读本地缩略图用于预览
  if (kind === 'image' && !item.dataUrl && meta.file) {
    const reader = new FileReader();
    reader.onload = () => { item.dataUrl = reader.result; renderAttachmentPreview(); };
    reader.readAsDataURL(meta.file);
  }
  pendingAttachments.push(item);
  renderAttachmentPreview();
}

// 剪贴板粘贴的图片：先落临时文件（主进程读取用），再用 dataUrl 做预览
async function addPastedImage(blob) {
  try {
    const ext = (blob.type.split('/')[1] || 'png').replace('+xml', '').replace('jpeg', 'jpg');
    const dataUrl = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.readAsDataURL(blob);
    });
    const base64 = String(dataUrl).split(',')[1] || '';
    const p = await window.api.saveTempFile(base64, ext);
    if (p) addAttachment({ path: p, name: `粘贴图片.${ext}`, type: blob.type, size: blob.size, dataUrl });
  } catch (e) { console.error('addPastedImage failed', e); }
}

function removeAttachment(id) {
  pendingAttachments = pendingAttachments.filter((a) => a.id !== id);
  renderAttachmentPreview();
}

function renderAttachmentPreview() {
  const box = document.getElementById('attachment-preview');
  if (!box) return;
  box.innerHTML = '';
  if (!pendingAttachments.length) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  for (const a of pendingAttachments) {
    const chip = buildAttChip(a, true, true, (id) => removeAttachment(id));
    if (chip) box.appendChild(chip);
  }
}

// 清洗历史：把含附件的 user content 数组压缩为「文本 + 附件元信息」，避免 base64 体积进入持久化历史
function sanitizeHistoryForAttachments(messages, currentMeta) {
  if (!Array.isArray(messages)) return messages;
  let lastIdx = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user' && Array.isArray(messages[i].content)) { lastIdx = i; break; }
  }
  return messages.map((m, i) => {
    if (m.role === 'user' && Array.isArray(m.content)) {
      let text = '';
      for (const b of m.content) if (b && b.type === 'text') text += (text ? '\n' : '') + b.text;
      const out = { role: 'user', content: text || '（图片）' };
      if (i === lastIdx && currentMeta && currentMeta.length) out.attachments = currentMeta;
      return out;
    }
    return m;
  });
}

async function sendChat() {
  const text = chatInput.value.trim();
  // 标记本次是否由麦克风语音输入发起（用后清除，避免影响后续手动发送）
  const fromVoice = voiceSendPending;
  voiceSendPending = false;
  // 允许「仅有附件、无文字」发送；文字和附件都没有则忽略
  if (!text && pendingAttachments.length === 0) return;
  const attachmentsMeta = pendingAttachments.map((a) => ({ name: a.name, path: a.path, kind: a.kind, mime: a.mime, size: a.size }));
  chatInput.value = '';
  autoGrow();

  // 斜杠命令本地处理（不附带附件）
  if (text.startsWith('/')) {
    pendingAttachments = [];
    renderAttachmentPreview();
    handleSlashCommand(text);
    return;
  }

  ensureActiveChat();
  const runChatId = activeChatId; // 本任务归属会话（结果路由用）
  // 该会话正在跑任务：新消息进队列排队，不再中断当前任务（与 WorkBuddy 一致）
  if (isChatRunning(runChatId) && enqueueMessage(runChatId, text, attachmentsMeta)) {
    pendingAttachments = [];
    renderAttachmentPreview();
    chatInput.focus();
    return;
  }
  await startChatRun(runChatId, text, attachmentsMeta, { fromVoice });
}

// 真正发起一次任务（调用前该会话必须没在跑）；任务结束后自动消费该会话队列里的下一条
async function startChatRun(runChatId, text, attachmentsMeta, opts = {}) {
  const fromVoice = !!opts.fromVoice;
  pendingAttachments = [];
  renderAttachmentPreview();

  const runId = genRunId();
  const queue = [];
  const run = { runId, queue, deep: false, offscreen: false };
  chatRuns.set(runChatId, run);
  setRunningChat(runChatId);
  resetRunSegments(runId);
  setSending();

  const visible = runChatId === activeChatId;
  if (visible) {
    addUserMessage(text, attachmentsMeta);
    chatStatusEl.innerHTML = '<span class="agent-working">智能体工作中…</span>';
  } else {
    // 后台会话（用户已切走 / 排队自动续跑）：开一个离屏容器，内容照常渲染，切回来即可见
    run.offscreen = true;
    withTarget(offHost(runId), () => addUserMessage(text, attachmentsMeta));
  }
  // 存完整消息（含 tool_calls/tool）以便下次续接；初版是简版文本
  let baseHistory;
  if (visible) {
    chatHistory.push({ role: 'user', content: text, attachments: attachmentsMeta });
    baseHistory = chatHistory.slice(0, -1);
  } else {
    // 后台会话（排队消息自动续跑时用户已切走）：用它自己落库的消息当历史，不污染当前会话
    const chat = chatList.find((c) => c.id === runChatId);
    baseHistory = chat && Array.isArray(chat.messages) ? chat.messages.slice() : [];
  }
  // 后台会话不能动 currentAssistantBubble —— 那是「当前正在看的会话」正在写的气泡
  if (visible) currentAssistantBubble = null;

  // 「继续」智能注入：如有未完成的任务，把当前 todo 列表拼成上下文
  let augmentedText = text;
  if (/^(继续|continue|next|go on)/i.test(text) && lastTodos && lastTodos.length) {
    const pending = lastTodos.filter((t) => t.status !== 'completed');
    if (pending.length) {
      const todoCtx = pending.map((t) => `- [${t.status === 'in_progress' ? '进行中' : '待办'}] ${t.activeForm || t.content}`).join('\n');
      augmentedText = `${text}\n\n（系统提示：你之前设定了以下任务，请基于此继续：\n${todoCtx}\n请从「进行中」的任务继续，按顺序处理未完成项。）`;
    }
  }

  // 传完整历史（含 tool_calls/tool）；agent loop 会正确清洗；本轮附件随附发送
  const cfg = chatCfgOf(runChatId) || defaultChatCfg();
  const r = await runAiChat(baseHistory, augmentedText, attachmentsMeta, { runId, chatId: runChatId, cfg });

  // 本实例收尾：先取回累积文本，再清实例状态
  const segFallback = lastSegTextOf(runId);
  chatRuns.delete(runChatId);
  clearRunSegments(runId);
  dropHost(runId);   // 任务结束：离屏容器不再需要，下次切回走正常历史重建（内容已落库）
  if (visible) chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId; // 运行期间用户可能切去了别的会话
  if (!r || !r.ok) {
    const errText = '出错了：' + ((r && r.error) || '未知错误');
    if (stillActive) addBubble('assistant', errText);
    pushToChat(runChatId, { role: 'assistant', content: errText });
  } else if (r.messages && r.messages.length) {
    // 完整消息回传：用整轮 messages 覆盖发起会话的历史（去掉末尾注入的 augmentedText）
    // 找到原始 user text 位置，保留其之前的全部历史 + 完整 agent 输出
    const finalMessages = r.messages;
    // 把简版的 user 消息替换为原始 text（避免被 augmentedText 污染持久化）
    for (let i = finalMessages.length - 1; i >= 0; i--) {
      if (finalMessages[i].role === 'user' && finalMessages[i].content === augmentedText) {
        finalMessages[i] = { role: 'user', content: text };
        break;
      }
    }
    // 把本轮含附件的 user 消息压缩为「文本 + 附件元信息」，避免 base64 进入持久化历史
    const cleaned = sanitizeHistoryForAttachments(finalMessages, attachmentsMeta);
    replaceChatMessages(runChatId, cleaned);
  } else {
    // 兜底：用本实例累积的 AI 文本段
    pushToChat(runChatId, { role: 'assistant', content: segFallback });
  }

  if (r && r.usage) {
    sessionUsage.input += r.usage.input;
    sessionUsage.output += r.usage.output;
    if (stillActive) chatUsageEl.textContent = `本次会话 token：输入 ${sessionUsage.input.toLocaleString()} / 输出 ${sessionUsage.output.toLocaleString()}`;
  }
  currentAssistantBubble = null;
  if (runningChatId === runChatId) runningChatId = null;
  setSending();
  if (stillActive) removeEmptyAssistantBubbles();
  saveChats();
  chatInput.focus();

  // AI 语音模式：仅当本条消息由麦克风语音输入发起、且当前选中来源的独立开关打开时才朗读回复
  if (fromVoice && isVoiceOn()) {
    const chat = chatList.find((c) => c.id === runChatId);
    let replyText = '';
    if (chat && chat.messages) {
      for (let i = chat.messages.length - 1; i >= 0; i--) {
        if (chat.messages[i].role === 'assistant') {
          replyText = typeof chat.messages[i].content === 'string' ? chat.messages[i].content : '';
          break;
        }
      }
    }
    if (!replyText && segFallback) replyText = segFallback;
    if (replyText) speakText(replyText);
  }

  // 主进程在任务收尾时交还的、没来得及被当前任务处理的引导内容：放回队列，
  // 下面会自动接着执行，避免「点了引导却只显示一句提示、什么都没发生」。
  if (r && Array.isArray(r.pendingSteers) && r.pendingSteers.length) {
    for (const t of r.pendingSteers) {
      if (t) queue.push({ id: ++queueSeq, text: t, attachments: [] });
    }
  }

  // 队列里还有消息：任务结束后自动接着跑下一条（排队消息按序执行）
  if (queue.length) {
    const next = queue.shift();
    await startChatRun(runChatId, next.text, next.attachments || [], {});
  } else {
    renderQueuedMessages();
  }
}

// 最近一次 Todo 列表（用于「继续」智能注入）
let lastTodos = [];

// 斜杠命令（local 型：本地执行，不发模型）
function handleSlashCommand(text) {
  const [cmd, ...rest] = text.slice(1).split(/\s+/);
  switch (cmd) {
    case 'clear':
      createNewChat();
      addBubble('assistant', '已新建对话。');
      break;
    case 'rules':
      if (!state.rules.length) { addBubble('assistant', '替换框架中还没有规则。'); break; }
      addBubble('assistant', '当前替换框架中的规则：\n' +
        state.rules.map((r, i) => `${i + 1}. [${r.enabled ? '启用' : '停用'}] ${r.name}：「${r.find}」→「${r.replace}」`).join('\n'));
      break;
    case 'files':
      if (!state.filteredFiles.length) { addBubble('assistant', '还没有选择文件。'); break; }
      addBubble('assistant', `当前待处理文件 ${state.filteredFiles.length} 个：\n` + state.filteredFiles.slice(0, 50).join('\n') +
        (state.filteredFiles.length > 50 ? `\n（仅显示前 50 个）` : ''));
      break;
    case 'help':
      addBubble('assistant',
        '可用命令：\n' +
        '/clear — 清空对话和用量统计\n' +
        '/rules — 查看替换框架中的规则\n' +
        '/files — 查看当前待处理文件\n' +
        '/help — 显示本帮助\n\n' +
        '直接输入自然语言即可指挥智能体，例如：\n' +
        '「扫描 ~/Documents 里的 docx」「把这个文件排版一下」「帮我写个 README」');
      break;
    default:
      addBubble('assistant', `未知命令 /${cmd}，输入 /help 查看可用命令。`);
  }
}

btnSend.addEventListener('click', () => {
  // 录音中点击发送：停止录音并触发语音识别（识别后文字入框并自动发送）
  if (isRecording) { finalizeRecording(); return; }
  // 并发：运行中点击发送 = 排队（不再中断当前任务）；停止走停止按钮 / Esc
  sendChat();
});

// 停止按钮：只停当前会话这个任务
if (btnStopRun) btnStopRun.addEventListener('click', () => abortRun(activeChatId));

// 中断当前 AI / Computer Use 在途操作（只影响当前会话的任务实例）
function abortCurrent() {
  abortRun(activeChatId);
}

// Esc 全局中断：当前会话有任务在跑时，按 Esc 停止它（不影响其他会话）
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && isChatRunning(activeChatId)) {
    e.preventDefault();
    abortRun(activeChatId);
  }
});

window.api.onComputerUseAborted(() => {
  setSending(); // sending 由「是否还有会话在跑」推导，这里只刷新界面
  appendSystemLine('Computer Use 操作已中断。');
});

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    if (isRecording) { finalizeRecording(); return; }
    // 并发：运行中回车 = 排队（不再中断当前任务）
    sendChat();
  }
});

// 对话框拖拽文件：拖到 composer 区域即加入待发送附件
(function setupComposerDrop() {
  const composer = document.querySelector('.composer');
  if (!composer) return;
  composer.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth++;
    composer.classList.add('drag-over');
  });
  composer.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  composer.addEventListener('dragleave', (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) composer.classList.remove('drag-over');
  });
  composer.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    composer.classList.remove('drag-over');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      for (const f of files) {
        // Electron 32+ 移除了 File.path，优先用 webUtils.getPathForFile 取真实路径
        const p = (window.api.getPathForFile ? window.api.getPathForFile(f) : '') || f.path || '';
        if (p) addAttachment({ path: p, name: f.name, type: f.type, size: f.size, file: f });
      }
    }
  });
})();

/* ================= 「＋」按钮：系统文件框选任意文件 / 文件夹 ================= */
if (btnAttach) {
  btnAttach.addEventListener('click', async () => {
    try {
      const files = await window.api.pickAttachments();
      if (Array.isArray(files)) for (const f of files) addAttachment(f);
    } catch (e) { console.error('pickAttachments failed', e); }
  });
}

/* ================= 剪贴板粘贴：图片直接落附件，文件亦可 ================= */
if (chatInput) {
  chatInput.addEventListener('paste', async (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    let handled = false;
    // 1) 从 Finder 复制的文件：有真实磁盘路径，优先直接作为附件
    //    （Electron 32+ 移除了 File.path，须用 webUtils.getPathForFile 取路径）
    if (cd.files && cd.files.length) {
      for (const f of cd.files) {
        const p = (window.api.getPathForFile ? window.api.getPathForFile(f) : '') || (f && f.path) || '';
        if (p) { addAttachment({ path: p, name: f.name, type: f.type, size: f.size, file: f }); handled = true; }
      }
    }
    // 2) 剪贴板直接复制的图片（截图等，无真实路径）：落临时文件后作为附件
    if (!handled && cd.items && cd.items.length) {
      for (const it of cd.items) {
        if (it.kind === 'file' && it.type && it.type.startsWith('image/')) {
          const blob = it.getAsFile();
          if (blob) { await addPastedImage(blob); handled = true; }
        }
      }
    }
    // 处理了图片/文件则阻止默认，避免把 [object File] 粘进文本框
    if (handled) e.preventDefault();
  });
}

/* ================= 文件自动化 ================= */
const auto = {
  template: null,        // { kind:'folder'|'files', folder, files:[] }
  files: [],             // 需编写文件
  rules: [],             // 编写规范 [{id,type,value,enabled}]
  presets: [],           // 已保存预设 [{name, rules:[...]}]
};
let autoRuleSeq = 0;

// 文件整理相关内置技能（自动出现在「文件自动化」技能下拉中）
const AUTO_SKILL_FILE_RELATED = [
  'file-organizer-skill', 'document-converter', 'pdf-to-office',
  'pdf-compress', 'pdf-merge-split', 'batch-rename-company', 'format-convert',
];

// 自动填充「使用技能」下拉：已安装技能 + 文件整理相关内置技能
const AUTO_SKILL_DEFAULT = 'file-organizer-skill';
async function populateAutoSkill() {
  const sel = document.getElementById('auto-skill');
  if (!sel) return;
  sel.innerHTML = '<option value="">（不指定技能，按默认流程）</option>';
  const map = new Map();
  try {
    const { builtin = [], installed = [] } = await window.api.skillsList();
    for (const b of builtin) {
      if (AUTO_SKILL_FILE_RELATED.includes(b.name)) {
        map.set(b.name, { name: b.name, desc: b.description || '', source: 'builtin' });
      }
    }
    for (const i of installed) {
      if (!map.has(i.name)) map.set(i.name, { name: i.name, desc: i.description || '', source: 'installed' });
    }
  } catch (e) { /* 拉取失败则只保留默认项 */ }
  const list = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const s of list) {
    const o = document.createElement('option');
    o.value = s.name;
    o.textContent = s.name + (s.source === 'installed' ? '（已安装）' : '（内置）');
    sel.appendChild(o);
  }
  // 默认选中 file-organizer-skill（若它出现在列表中）
  const hasDefault = [...sel.options].some((o) => o.value === AUTO_SKILL_DEFAULT);
  if (hasDefault) sel.value = AUTO_SKILL_DEFAULT;
}

function getAutoSkillName() {
  const sel = document.getElementById('auto-skill');
  return sel ? sel.value : '';
}

// 替换框架「技能选择（可选）」：默认 system-data-intelligence + 若干 Office 编写相关内置技能
const REPLACE_SKILL_OFFICE = [
  'system-data-intelligence', 'document-converter', 'format-convert',
  'polish-document', 'reformat-document', 'pdf-to-office',
];
const REPLACE_SKILL_DEFAULT = 'system-data-intelligence';
async function populateReplaceSkill() {
  const sel = document.getElementById('replace-skill');
  if (!sel) return;
  sel.innerHTML = '<option value="">（不指定技能，按默认流程）</option>';
  const map = new Map();
  try {
    const { builtin = [], installed = [] } = await window.api.skillsList();
    for (const b of builtin) {
      if (REPLACE_SKILL_OFFICE.includes(b.name)) {
        map.set(b.name, { name: b.name, desc: b.description || '', source: 'builtin' });
      }
    }
    for (const i of installed) {
      if (!map.has(i.name)) map.set(i.name, { name: i.name, desc: i.description || '', source: 'installed' });
    }
  } catch (e) { /* 拉取失败则只保留默认项 */ }
  const list = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const s of list) {
    const o = document.createElement('option');
    o.value = s.name;
    o.textContent = s.name + (s.source === 'installed' ? '（已安装）' : '（内置）');
    sel.appendChild(o);
  }
  // 默认保持第一项「（不指定技能，按默认流程）」（2026-08-13 用户指定）
}
function getReplaceSkillName() {
  const sel = document.getElementById('replace-skill');
  return sel ? sel.value : '';
}

// 在提示词前追加「先加载该技能」的指令，交给 AI 代理按技能指引执行
function withAutoSkill(prompt, skillName, taskName) {
  if (!skillName) return prompt;
  const task = taskName || '文件自动化';
  return `请先调用 skill 工具加载「${skillName}」技能，获取其详细操作指引，并严格按指引执行本「${task}」任务。\n\n` + prompt;
}


const autoTemplateInfo = document.getElementById('auto-template-info');
const autoFileListEl = document.getElementById('auto-file-list');
const autoFileEmptyEl = document.getElementById('auto-file-empty');
const autoFileCountEl = document.getElementById('auto-file-count');
const autoRuleListEl = document.getElementById('auto-rule-list');
const autoRuleEmptyEl = document.getElementById('auto-rule-empty');
const autoRuleCountEl = document.getElementById('auto-rule-count');
const autoMsgEl = document.getElementById('auto-msg');

function setAutoMsg(t) { autoMsgEl.textContent = t || ''; }

/* ---- ① 模版 ---- */
function renderAutoTemplate() {
  if (!auto.template) { autoTemplateInfo.classList.add('hidden'); autoTemplateInfo.textContent = ''; return; }
  autoTemplateInfo.classList.remove('hidden');
  if (auto.template.kind === 'folder') {
    autoTemplateInfo.textContent = '模版文件夹：' + auto.template.folder;
  } else {
    autoTemplateInfo.textContent = `模版文件（${auto.template.files.length} 个）：` + auto.template.files.join('、');
  }
}

document.getElementById('auto-pick-template-file').addEventListener('click', async () => {
  const files = await window.api.selectFiles();
  if (!files.length) return;
  auto.template = { kind: 'files', folder: null, files };
  renderAutoTemplate();
  setAutoMsg('');
});
document.getElementById('auto-pick-template-folder').addEventListener('click', async () => {
  const folder = await window.api.selectFolder();
  if (!folder) return;
  auto.template = { kind: 'folder', folder, files: [] };
  renderAutoTemplate();
  setAutoMsg('');
});
document.getElementById('auto-clear-template').addEventListener('click', () => {
  auto.template = null;
  renderAutoTemplate();
});

/* ---- ② 需编写文件 ---- */
function renderAutoFiles() {
  autoFileListEl.innerHTML = '';
  autoFileEmptyEl.style.display = auto.files.length ? 'none' : 'block';
  autoFileCountEl.textContent = auto.files.length;
  auto.files.forEach((f) => {
    const li = document.createElement('li');
    li.textContent = f;
    autoFileListEl.appendChild(li);
  });
}

document.getElementById('auto-pick-files').addEventListener('click', async () => {
  const files = await window.api.selectFiles();
  if (!files.length) return;
  for (const f of files) if (!auto.files.includes(f)) auto.files.push(f);
  renderAutoFiles();
  setAutoMsg('');
});
document.getElementById('auto-pick-folder').addEventListener('click', async () => {
  const folder = await window.api.selectFolder();
  if (!folder) return;
  setAutoMsg('正在扫描文件夹…');
  const files = await window.api.scanFolder(folder, []);
  auto.files = files;
  renderAutoFiles();
  setAutoMsg(files.length ? '' : '该文件夹下未扫描到文件');
});
document.getElementById('auto-clear-files').addEventListener('click', () => {
  auto.files = [];
  renderAutoFiles();
});

/* ---- ④ 编写规范（规则） ---- */
function renderAutoRules() {
  autoRuleListEl.innerHTML = '';
  autoRuleEmptyEl.style.display = auto.rules.length ? 'none' : 'block';
  autoRuleCountEl.textContent = auto.rules.length;
  auto.rules.forEach((rule) => {
    const li = document.createElement('li');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'rule-enabled';
    cb.checked = rule.enabled;
    cb.title = '启用/停用该规范';
    cb.addEventListener('change', () => { rule.enabled = cb.checked; });

    const tag = document.createElement('span');
    tag.className = 'auto-rule-type-tag';
    tag.textContent = rule.type;

    const val = document.createElement('span');
    val.className = 'auto-rule-value';
    val.textContent = rule.value;

    const del = document.createElement('button');
    del.className = 'rule-del';
    del.textContent = '✕';
    del.title = '删除规范';
    del.addEventListener('click', () => {
      auto.rules = auto.rules.filter((r) => r.id !== rule.id);
      renderAutoRules();
    });

    li.append(cb, tag, val, del);
    autoRuleListEl.appendChild(li);
  });
}

document.getElementById('auto-add-rule').addEventListener('click', () => {
  const type = document.getElementById('auto-rule-type').value;
  const valueInput = document.getElementById('auto-rule-value');
  const value = valueInput.value.trim();
  if (!value) { valueInput.focus(); valueInput.placeholder = '规范内容不能为空！'; return; }
  auto.rules.push({ id: ++autoRuleSeq, type, value, enabled: true });
  valueInput.value = '';
  valueInput.placeholder = '规范内容，如：技术部 / 张三 / 在文件头部加上当前日期';
  renderAutoRules();
});

/* ---- 预设：保存 / 调用 / 删除 ---- */
const autoPresetName = document.getElementById('auto-preset-name');
const autoPresetList = document.getElementById('auto-preset-list');

async function loadAutoPresets() {
  auto.presets = await window.api.automationGetPresets() || [];
  renderAutoPresetList();
}
function renderAutoPresetList() {
  autoPresetList.innerHTML = '';
  if (!auto.presets.length) {
    autoPresetList.innerHTML = '<option value="">（无预设）</option>';
    return;
  }
  auto.presets.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.name;
    opt.textContent = p.name;
    autoPresetList.appendChild(opt);
  });
}
async function persistAutoPresets() {
  await window.api.automationSavePresets(auto.presets);
  renderAutoPresetList();
}

document.getElementById('auto-save-preset').addEventListener('click', async () => {
  const name = autoPresetName.value.trim();
  if (!name) { autoPresetName.focus(); setAutoMsg('请先填写预设名称'); return; }
  const activeRules = auto.rules.map((r) => ({ type: r.type, value: r.value, enabled: r.enabled }));
  if (!activeRules.length) { setAutoMsg('当前没有可保存的编写规范'); return; }
  const idx = auto.presets.findIndex((p) => p.name === name);
  if (idx >= 0) auto.presets[idx].rules = activeRules;
  else auto.presets.push({ name, rules: activeRules });
  await persistAutoPresets();
  autoPresetName.value = '';
  autoPresetList.value = name;
  setAutoMsg('预设已保存：' + name);
});

document.getElementById('auto-load-preset').addEventListener('click', () => {
  const name = autoPresetList.value;
  const preset = auto.presets.find((p) => p.name === name);
  if (!preset) { setAutoMsg('请先选择一个预设'); return; }
  auto.rules = preset.rules.map((r) => ({ id: ++autoRuleSeq, type: r.type, value: r.value, enabled: r.enabled !== false }));
  renderAutoRules();
  setAutoMsg('已调用预设：' + name);
});

document.getElementById('auto-del-preset').addEventListener('click', async () => {
  const name = autoPresetList.value;
  if (!name) { setAutoMsg('请先选择一个预设'); return; }
  auto.presets = auto.presets.filter((p) => p.name !== name);
  await persistAutoPresets();
  setAutoMsg('已删除预设：' + name);
});

/* ---- ⑤ 保存方式 ---- */
let autoOutputDir = null;
function getAutoSaveMode() {
  return document.querySelector('input[name="auto-save-mode"]:checked').value;
}
document.querySelectorAll('input[name="auto-save-mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    document.getElementById('auto-output-row').style.opacity = getAutoSaveMode() === 'output' ? '1' : '0.45';
  });
});
document.getElementById('auto-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) { autoOutputDir = dir; document.getElementById('auto-output-dir').value = dir; }
});

/* ---- 开始编写（交给 AI 智能体） ---- */
const LAYOUT_DESC = {
  template: '按模版目录结构摆放（目标文件在输出目录中复刻模版的层级）',
  flat: '全部平铺到输出目录（不建子目录）',
  bytype: '按文件类型归类到不同子目录',
};

function buildAutomationPrompt() {
  const layout = LAYOUT_DESC[document.getElementById('auto-layout').value] || LAYOUT_DESC.template;
  const categorize = document.getElementById('auto-categorize').checked;
  const preserve = document.getElementById('auto-preserve').checked;
  const saveMode = getAutoSaveMode();
  const activeRules = auto.rules.filter((r) => r.enabled && r.value);

  let tpl;
  if (auto.template.kind === 'folder') {
    tpl = `模版文件夹：${auto.template.folder}\n（请用 list_dir / glob_files 查看其目录结构与文件，再用 read_file 阅读关键文件，理解其结构与格式。模版仅作参照，不要修改它。）`;
  } else {
    tpl = `模版文件（${auto.template.files.length} 个）：\n${auto.template.files.join('\n')}\n（请用 read_file 阅读，理解其结构与格式。模版仅作参照，不要修改它。）`;
  }

  const rulesDesc = activeRules.length
    ? activeRules.map((r, i) => `  ${i + 1}. [${r.type}] ${r.value}`).join('\n')
    : '  （未额外添加，主要参照模版结构）';

  const saveDesc = saveMode === 'output'
    ? `输出到目录 ${autoOutputDir}（不要改动原文件），保存地址：${autoOutputDir}`
    : '覆盖原文件（直接改写，不传 output_dir）';

  return (
    `请执行「文件自动化」任务：参照【模版】的目录结构，把【需编写文件】按模版位置摆放并编写内容后保存到输出目录。\n\n` +
    `【匹配规则】\n` +
    `- 按关键字把需编写文件匹配到模版对应位置（不是精确文件名匹配，是按文件名中的关键字智能对应）\n` +
    `- 需编写文件匹配到的 → 放到模版对应位置\n` +
    `- 需编写文件中模版没有的 → 不同步到输出目录\n` +
    `- 模版文件本身不要复制到输出目录\n\n` +
    `【模版】（仅作参照，不要修改模版文件本身）\n${tpl}\n\n` +
    `【需编写文件】（共 ${auto.files.length} 个，这些才是要处理和保存的文件）\n${auto.files.slice(0, 400).join('\n')}${auto.files.length > 400 ? '\n（仅列出前 400 个）' : ''}\n\n` +
    `【规范】\n` +
    `- 文件夹摆放格式：${layout}\n` +
    `- 文件归类：${categorize ? '自动按模版文件的目录结构归类文件' : '不启用，按原相对位置'}\n` +
    `- 编写规范：\n${rulesDesc}\n\n` +
    `【内容要求】\n` +
    (preserve
      ? `- 保留每个文件自身的内容与原本内容：不要清空或整段覆盖丢失；在保留原有内容的基础上，按模版结构、格式与上述规范进行调整、补全与归类。\n`
      : `- 可按模版与规范重写内容（用户已允许不保留原内容）。\n`) +
    `\n【保存】\n- ${saveDesc}\n` +
    `- 输出目录中只保存需编写文件，不要把模版文件复制过去，不要放入模版中没有的多余文件。\n\n` +
    `请先查看模版与目标文件、理解模版结构，再逐个处理目标文件。写文件/修改文件前会向我请求授权，你正常调用 write_file / edit_file / batch_replace 等工具即可。完成后简要汇报：处理了几个文件、分别输出到哪里。`
  );
}

document.getElementById('auto-start').addEventListener('click', async () => {
  setAutoMsg('');
  if (sending) { setAutoMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  if (!auto.template) { setAutoMsg('请先选择模版文件或模版文件夹'); return; }
  if (!auto.files.length) { setAutoMsg('请先选择需编写文件'); return; }
  if (getAutoSaveMode() === 'output' && !autoOutputDir) { setAutoMsg('请先选择输出文件夹'); return; }
  if (!(aiState.profiles.length && aiState.activeId)) { setAutoMsg('请先在「AI 设置」中配置并启用一个模型'); return; }

  const prompt = withAutoSkill(buildAutomationPrompt(), getAutoSkillName());
  switchPanel('ai');
  setSending(true);
  const runChatId = beginFeatureChat(); // 功能任务开独立会话
  setRunningChat(runChatId);
  resetRunSegments();
  addBubble('user', `【文件自动化】按模版 + 规范处理 ${auto.files.length} 个文件`);
  pushToChat(runChatId, { role: 'user', content: prompt });
  currentAssistantBubble = null;
  chatStatusEl.textContent = 'AI 正在按模版与规范编写文件…';

  const r = await runAiChat(chatHistory.slice(0, -1), prompt);

  chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId;
  if (!r.ok) {
    if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
    pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
  } else {
    pushToChat(runChatId, { role: 'assistant', content: lastSegText });
    if (r.usage) {
      sessionUsage.input += r.usage.input;
      sessionUsage.output += r.usage.output;
      if (stillActive) chatUsageEl.textContent = `本次会话 token：输入 ${sessionUsage.input.toLocaleString()} / 输出 ${sessionUsage.output.toLocaleString()}`;
    }
  }
  currentAssistantBubble = null;
  runningChatId = null;
  setSending(false);
  saveChats();
});

/* ---- 本地「转换」：不经过 AI，按模版结构原样归类复制（绝不改动文件内容） ---- */
document.getElementById('auto-convert').addEventListener('click', async () => {
  setAutoMsg('');
  if (!auto.files.length) { setAutoMsg('请先选择需编写文件'); return; }
  const layout = document.getElementById('auto-layout').value; // template / flat / bytype
  if (layout === 'template' && (!auto.template || auto.template.kind !== 'folder')) {
    setAutoMsg('「按模版目录结构摆放」需要先选择模版文件夹；或改用平铺/按类型归类');
    return;
  }
  // 转换不改动原文件，必须输出到指定目录
  let outDir = autoOutputDir;
  if (!outDir) {
    outDir = await window.api.selectOutputDir();
    if (!outDir) { setAutoMsg('请先选择输出文件夹'); return; }
    autoOutputDir = outDir;
    document.getElementById('auto-output-dir').value = outDir;
    document.querySelector('input[name="auto-save-mode"][value="output"]').checked = true;
  }

  const btn = document.getElementById('auto-convert');
  btn.disabled = true; btn.textContent = '转换中…';
  showModuleProgress('automation');
  const { results, summary } = await window.api.automationConvert(
    auto.template ? auto.template.kind : null,
    auto.template ? auto.template.folder : null,
    auto.files, outDir, layout
  );
  hideModuleProgress('automation');
  btn.disabled = false; btn.textContent = '⇄ 转换';

  const card = document.getElementById('auto-result-card');
  card.classList.remove('hidden');
  let sumText = `${summary.matched} 个需编写文件按模版结构归类复制到 ${outDir}（模版文件不包含在内）。`;
  if (summary.skipped) sumText += ` ${summary.skipped} 个文件模版无对应位置，已跳过。`;
  document.getElementById('auto-result-summary').textContent = sumText;
  const list = document.getElementById('auto-result-list');
  list.innerHTML = '';
  results.forEach((r) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = 'st-' + (r.status === 'skip' ? 'skip' : r.status);
    const labels = { done: '✔', error: '✖', skip: '⊘' };
    tag.textContent = (labels[r.status] || '') + ' ';
    li.append(tag, document.createTextNode(r.file + '　' + r.message));
    list.appendChild(li);
  });
  setAutoMsg('');
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ---- AI 协助转换：先本地转换，再由 AI 核对文件完整性 ---- */
document.getElementById('auto-ai-convert').addEventListener('click', async () => {
  setAutoMsg('');
  if (sending) { setAutoMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  if (!auto.files.length) { setAutoMsg('请先选择需编写文件'); return; }
  const layout = document.getElementById('auto-layout').value;
  if (layout === 'template' && (!auto.template || auto.template.kind !== 'folder')) {
    setAutoMsg('「AI 协助转换」需要先选择模版文件夹'); return;
  }
  if (!(aiState.profiles.length && aiState.activeId)) { setAutoMsg('请先在「AI 设置」中配置并启用一个模型'); return; }

  // 输出目录
  let outDir = autoOutputDir;
  if (!outDir) {
    outDir = await window.api.selectOutputDir();
    if (!outDir) { setAutoMsg('请先选择输出文件夹'); return; }
    autoOutputDir = outDir;
    document.getElementById('auto-output-dir').value = outDir;
    document.querySelector('input[name="auto-save-mode"][value="output"]').checked = true;
  }

  // 第一步：本地转换（关键字匹配，只放需编写文件，模版文件不复制）
  const btn = document.getElementById('auto-ai-convert');
  btn.disabled = true; btn.textContent = '转换中…';
  const { results: convResults, summary } = await window.api.automationConvert(
    auto.template ? auto.template.kind : null,
    auto.template ? auto.template.folder : null,
    auto.files, outDir, layout
  );

  // 第二步：取模版与输出目录的文件清单对照
  btn.textContent = 'AI 核对中…';
  const chk = await window.api.automationCheck(
    auto.template && auto.template.kind === 'folder' ? auto.template.folder : null,
    outDir
  );
  btn.disabled = false; btn.textContent = '🤖 AI 协助转换';

  // 收集匹配/跳过的文件清单
  const matchedFiles = convResults
    .filter(r => r.matchType === 'matched')
    .map(r => `  ${r.templateRel} ← ${r.file}`);
  const skippedFiles = convResults
    .filter(r => r.status === 'skip')
    .map(r => `  ${r.file}`);

  const activeRules = auto.rules.filter((r) => r.enabled && r.value);
  const rulesDesc = activeRules.length
    ? activeRules.map((r, i) => `  ${i + 1}. [${r.type}] ${r.value}`).join('\n')
    : '  （未额外添加，主要参照模版结构）';

  // 第三步：交给 AI 核对文件摆放是否正确
  const prompt = withAutoSkill([
    '【文件自动化 · AI 协助转换 · 完整性核对】',
    `已按关键字把需编写文件匹配到模版对应位置并复制到输出目录（模版文件未复制）。请核对文件摆放是否正确。`,
    ``,
    `模版文件夹：${auto.template.folder}`,
    `输出目录：${outDir}`,
    `编写规范：`,
    rulesDesc,
    ``,
    `== 已匹配的需编写文件（${matchedFiles.length}）==`,
    matchedFiles.length ? matchedFiles.join('\n') : '（无）',
    ``,
    `== 跳过的需编写文件（模版无对应位置，${skippedFiles.length}）==`,
    skippedFiles.length ? skippedFiles.join('\n') : '（无）',
    ``,
    `== 模版文件清单（${chk.templateFiles.length}）==`,
    chk.templateFiles.length ? chk.templateFiles.join('\n') : '（无）',
    ``,
    `== 输出目录文件清单（${chk.outputFiles.length}）==`,
    chk.outputFiles.length ? chk.outputFiles.join('\n') : '（无）',
    ``,
    '请输出一份简洁的核对报告：',
    '1. 需编写文件是否都按模版结构正确摆放（关键字匹配是否合理）；',
    '2. 有无需编写文件被遗漏未放入输出目录；',
    '3. 跳过的文件是否确实在模版中无对应位置；',
    '4. 总体结论：完整 / 基本完整 / 有问题，并给出下一步建议。',
    '（本任务只做核对与报告，不要修改、移动或删除任何文件。）',
  ].join('\n'), getAutoSkillName());

  switchPanel('ai');
  setSending(true);
  const runChatId = beginFeatureChat(); // 功能任务开独立会话
  setRunningChat(runChatId);
  resetRunSegments();
  addBubble('user', `【AI 协助转换】${summary.matched} 个匹配 + ${summary.skipped} 个跳过`);
  pushToChat(runChatId, { role: 'user', content: prompt });
  currentAssistantBubble = null;
  chatStatusEl.textContent = 'AI 正在核对文件摆放完整性…';

  const r = await runAiChat(chatHistory.slice(0, -1), prompt);

  chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId;
  if (!r.ok) {
    if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
    pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
  } else {
    pushToChat(runChatId, { role: 'assistant', content: lastSegText });
    if (r.usage) {
      sessionUsage.input += r.usage.input;
      sessionUsage.output += r.usage.output;
      if (stillActive) chatUsageEl.textContent = `本次会话 token：输入 ${sessionUsage.input.toLocaleString()} / 输出 ${sessionUsage.output.toLocaleString()}`;
    }
  }
  currentAssistantBubble = null;
  runningChatId = null;
  setSending(false);
  saveChats();
});

/* ================= PPT 写手（入口页 + 新编写/修改 子面板） ================= */
// 入口页切换
const pptEntryEl = document.getElementById('ppt-entry');
const pptNewPanelEl = document.getElementById('ppt-new-panel');
const pptEditPanelEl = document.getElementById('ppt-edit-panel');

function showPptView(view) {
  pptEntryEl.classList.toggle('hidden', view !== 'entry');
  pptNewPanelEl.classList.toggle('hidden', view !== 'new');
  pptEditPanelEl.classList.toggle('hidden', view !== 'edit');
}
document.getElementById('ppt-entry-new').addEventListener('click', () => showPptView('new'));
document.getElementById('ppt-entry-edit').addEventListener('click', () => showPptView('edit'));
document.getElementById('ppt-new-back').addEventListener('click', () => showPptView('entry'));
document.getElementById('ppt-edit-back').addEventListener('click', () => showPptView('entry'));

// 新编写 PPT 子面板
const pptNew = { template: null, outputDir: null };
const pptNewTemplateInfo = document.getElementById('ppt-new-template-info');
const pptNewOutputDirEl = document.getElementById('ppt-new-output-dir');
const pptNewMsgEl = document.getElementById('ppt-new-msg');
function setPptNewMsg(t) { pptNewMsgEl.textContent = t || ''; }

document.getElementById('ppt-new-pick-template').addEventListener('click', async () => {
  const files = await window.api.selectFiles(['ppt', 'pptx']);
  if (files && files.length) {
    pptNew.template = files[0];
    pptNewTemplateInfo.textContent = `模版 PPT：${pptNew.template}`;
    pptNewTemplateInfo.classList.remove('hidden');
    setPptNewMsg('');
  }
});
document.getElementById('ppt-new-clear-template').addEventListener('click', () => {
  pptNew.template = null;
  pptNewTemplateInfo.classList.add('hidden');
});
document.getElementById('ppt-new-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) { pptNew.outputDir = dir; pptNewOutputDirEl.value = dir; setPptNewMsg(''); }
});

// 开始编写 → 跳转 AI 助手
document.getElementById('ppt-new-start').addEventListener('click', async () => {
  if (!pptNew.template) { setPptNewMsg('请先选择模版 PPT'); return; }
  if (!pptNew.outputDir) { setPptNewMsg('请选择保存地址'); return; }
  if (!(aiState.profiles.length && aiState.activeId)) { setPptNewMsg('请先在「AI 设置」中配置并启用一个模型'); return; }

  const lines = [];
  lines.push('【新编写 PPT】请帮我从零编写一份新的 PPT（.pptx）。');
  lines.push('');
  lines.push(`模版文件（风格参照，不要修改它）：${pptNew.template}`);
  lines.push(`保存地址：${pptNew.outputDir}`);
  lines.push('');
  lines.push('要求：');
  lines.push('1. 先读取模版 PPT 的排版风格（版式、配色、字体、占位文字风格），作为新 PPT 的风格基准。');
  lines.push('2. 我会告诉你 PPT 的主题、页数、章节内容等，请按模版风格编写每一页。');
  lines.push('3. 编写完成后保存到指定目录，文件名按主题命名。');
  lines.push('');
  lines.push('请先告诉我：你想编写什么主题的 PPT？大概需要多少页？包含哪些章节或内容要点？');

  const prompt = withPptSkill(lines.join('\n'), getPptNewSkillName());
  const runChatId = beginFeatureChat(); // 独立会话（内部已切到 AI 面板）
  addBubble('user', '【新编写 PPT】选择模版，AI 按模版风格从零编写新 PPT');
  pushToChat(runChatId, { role: 'user', content: '【新编写 PPT】选择模版，AI 按模版风格从零编写新 PPT' });
  addBubble('assistant', prompt);
  pushToChat(runChatId, { role: 'assistant', content: prompt });
  currentAssistantBubble = null;
  setSending(false);
  saveChats();
});

/* ================= 修改 PPT（现有功能） ================= */
const ppt = { template: null, files: [], rules: [] };
let pptRuleSeq = 0;
let pptOutputDir = null;
const pptTemplateInfo = document.getElementById('ppt-template-info');
const pptFileListEl = document.getElementById('ppt-file-list');
const pptFileEmptyEl = document.getElementById('ppt-file-empty');
const pptFileCountEl = document.getElementById('ppt-file-count');
const pptRuleListEl = document.getElementById('ppt-rule-list');
const pptRuleEmptyEl = document.getElementById('ppt-rule-empty');
const pptRuleCountEl = document.getElementById('ppt-rule-count');
const pptMsgEl = document.getElementById('ppt-msg');
function setPptMsg(t) { pptMsgEl.textContent = t || ''; }

const PPT_EXTS = ['ppt', 'pptx'];

/* ---- ① 模版文件 ---- */
function renderPptTemplate() {
  if (!ppt.template) { pptTemplateInfo.classList.add('hidden'); pptTemplateInfo.textContent = ''; return; }
  pptTemplateInfo.classList.remove('hidden');
  pptTemplateInfo.textContent = '模版 PPT：' + ppt.template;
}
document.getElementById('ppt-pick-template').addEventListener('click', async () => {
  const files = await window.api.selectFiles(PPT_EXTS);
  if (!files.length) return;
  ppt.template = files[0];
  renderPptTemplate();
  setPptMsg('');
});
document.getElementById('ppt-clear-template').addEventListener('click', () => {
  ppt.template = null;
  renderPptTemplate();
});

/* ---- ② 需编写文件 ---- */
function renderPptFiles() {
  pptFileListEl.innerHTML = '';
  pptFileEmptyEl.style.display = ppt.files.length ? 'none' : 'block';
  pptFileCountEl.textContent = ppt.files.length;
  ppt.files.forEach((f) => {
    const li = document.createElement('li');
    li.textContent = f;
    pptFileListEl.appendChild(li);
  });
}
document.getElementById('ppt-pick-files').addEventListener('click', async () => {
  const files = await window.api.selectFiles(PPT_EXTS);
  if (!files.length) return;
  for (const f of files) if (!ppt.files.includes(f)) ppt.files.push(f);
  renderPptFiles();
  setPptMsg('');
});
document.getElementById('ppt-clear-files').addEventListener('click', () => {
  ppt.files = [];
  renderPptFiles();
});

/* ---- ③ 保存方式 ---- */
function getPptSaveMode() {
  return document.querySelector('input[name="ppt-save-mode"]:checked').value;
}
document.querySelectorAll('input[name="ppt-save-mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    document.getElementById('ppt-output-row').style.opacity = getPptSaveMode() === 'output' ? '1' : '0.45';
  });
});
document.getElementById('ppt-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) { pptOutputDir = dir; document.getElementById('ppt-output-dir').value = dir; }
});

/* ---- ④ 编写规范 ---- */
function renderPptRules() {
  pptRuleListEl.innerHTML = '';
  pptRuleEmptyEl.style.display = ppt.rules.length ? 'none' : 'block';
  pptRuleCountEl.textContent = ppt.rules.length;
  ppt.rules.forEach((rule) => {
    const li = document.createElement('li');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'rule-enabled';
    cb.checked = rule.enabled;
    cb.title = '启用/停用该规范';
    cb.addEventListener('change', () => { rule.enabled = cb.checked; });

    const tag = document.createElement('span');
    tag.className = 'auto-rule-type-tag';
    tag.textContent = rule.type;

    const val = document.createElement('span');
    val.className = 'auto-rule-value';
    val.textContent = rule.value;

    const del = document.createElement('button');
    del.className = 'rule-del';
    del.textContent = '✕';
    del.title = '删除规范';
    del.addEventListener('click', () => {
      ppt.rules = ppt.rules.filter((r) => r.id !== rule.id);
      renderPptRules();
    });

    li.append(cb, tag, val, del);
    pptRuleListEl.appendChild(li);
  });
}
document.getElementById('ppt-add-rule').addEventListener('click', () => {
  const type = document.getElementById('ppt-rule-type').value;
  const valueInput = document.getElementById('ppt-rule-value');
  const value = valueInput.value.trim();
  if (!value) { valueInput.focus(); valueInput.placeholder = '规范内容不能为空！'; return; }
  ppt.rules.push({ id: ++pptRuleSeq, type, value, enabled: true });
  valueInput.value = '';
  valueInput.placeholder = '规范内容，如：公司名改为「某某科技」/ 第3页替换为模版第5页版式';
  renderPptRules();
});

/* ---- 构建 PPT 编写 prompt（让 AI 先详细询问） ---- */
function buildPptPrompt() {
  const useLayout = document.getElementById('ppt-use-layout').checked;
  const fillMissing = document.getElementById('ppt-fill-missing').checked;
  const saveMode = getPptSaveMode();
  const activeRules = ppt.rules.filter((r) => r.enabled && r.value);

  const lines = [];
  lines.push('【PPT 写手】依据模版与编写规范，帮我编写 PPT（.ppt / .pptx）。');
  lines.push('');
  if (ppt.template) {
    lines.push(`模版 PPT（参照，勿修改）：${ppt.template}`);
  }
  lines.push(`需编写 PPT（${ppt.files.length} 个）：`);
  ppt.files.forEach((f) => lines.push('  - ' + f));
  lines.push('');
  lines.push(`保存方式：${saveMode === 'overwrite' ? '覆盖原文件（直接改写）' : '输出到指定目录' + (pptOutputDir ? '：' + pptOutputDir : '（尚未选择，请先询问我输出目录）')}`);
  lines.push('');
  if (useLayout || fillMissing) {
    lines.push('依据模版的要求：');
    if (useLayout) lines.push('  · 添加模版文件的主要排版和文字——版式、字体、配色、占位文字风格对齐模版。');
    if (fillMissing) lines.push('  · 缺失内容和页面依据模版文件补全——模版有而需编写文件缺失的页面/内容，按模版补齐。');
    lines.push('');
  }
  if (activeRules.length) {
    lines.push(`编写规范（${activeRules.length} 条）：`);
    activeRules.forEach((r) => lines.push(`  · [${r.type}] ${r.value}`));
    lines.push('');
  }
  lines.push('⚠️ 重要——请先不要直接动手改文件。在开始之前，请先在聊天里详细询问我以下几点，等我确认后再执行：');
  lines.push('  1. 这次 PPT 主要想修改/编写了哪些内容？（主题、要表达的重点）');
  lines.push('  2. 修改的方向？（如：更简洁 / 更商务 / 补充数据 / 重做某几页）');
  lines.push('  3. 期望的风格？（配色、版式、字体感觉，是否严格沿用模版）');
  lines.push('  4. 有没有必须保留或必须替换的页面、公司名、logo 等？');
  lines.push('等我回答确认后，再用 read_file 读取模版与需编写文件，依据模版排版与上述规范编写，最后按保存方式保存。涉及写文件前请先向我请求授权。');
  return lines.join('\n');
}

/* ---- AI 助手编辑保存 ---- */
document.getElementById('ppt-ai-save').addEventListener('click', async () => {
  setPptMsg('');
  if (sending) { setPptMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  if (!ppt.files.length) { setPptMsg('请先选择需编写的 PPT 文件'); return; }
  if (getPptSaveMode() === 'output' && !pptOutputDir) { setPptMsg('请先选择输出文件夹'); return; }
  if (!(aiState.profiles.length && aiState.activeId)) { setPptMsg('请先在「AI 设置」中配置并启用一个模型'); return; }

  const prompt = withPptSkill(buildPptPrompt(), getPptEditSkillName());
  switchPanel('ai');
  setSending(true);
  const runChatId = beginFeatureChat(); // 功能任务开独立会话
  setRunningChat(runChatId);
  resetRunSegments();
  addBubble('user', `【PPT 写手】依据模版编写 ${ppt.files.length} 个 PPT 文件`);
  pushToChat(runChatId, { role: 'user', content: prompt });
  currentAssistantBubble = null;
  chatStatusEl.textContent = 'AI 正在了解你的 PPT 修改需求…';

  const r = await runAiChat(chatHistory.slice(0, -1), prompt);

  chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId;
  if (!r.ok) {
    if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
    pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
  } else {
    pushToChat(runChatId, { role: 'assistant', content: lastSegText });
    if (r.usage) {
      sessionUsage.input += r.usage.input;
      sessionUsage.output += r.usage.output;
      if (stillActive) chatUsageEl.textContent = `本次会话 token：输入 ${sessionUsage.input.toLocaleString()} / 输出 ${sessionUsage.output.toLocaleString()}`;
    }
  }
  currentAssistantBubble = null;
  runningChatId = null;
  setSending(false);
  saveChats();
});

/* ---- 手动保存（不经过 AI，字节级复制） ---- */
document.getElementById('ppt-manual-save').addEventListener('click', async () => {
  setPptMsg('');
  if (!ppt.files.length) { setPptMsg('请先选择需编写的 PPT 文件'); return; }
  const saveMode = getPptSaveMode();
  let outDir = pptOutputDir;
  if (saveMode === 'output' && !outDir) {
    outDir = await window.api.selectOutputDir();
    if (!outDir) { setPptMsg('请先选择输出文件夹'); return; }
    pptOutputDir = outDir;
    document.getElementById('ppt-output-dir').value = outDir;
  }

  const btn = document.getElementById('ppt-manual-save');
  btn.disabled = true; btn.textContent = '保存中…';
  showModuleProgress('ppt');
  const { results, summary } = await window.api.pptSave(ppt.files, saveMode, outDir);
  hideModuleProgress('ppt');
  btn.disabled = false; btn.textContent = '💾 手动保存';

  const card = document.getElementById('ppt-result-card');
  card.classList.remove('hidden');
  document.getElementById('ppt-result-summary').textContent = saveMode === 'overwrite'
    ? `共 ${summary.total} 个文件，已就覆盖保存处理 ${summary.done} 个（原文件已备份到各自 .backup 目录）。`
    : `共 ${summary.total} 个文件，已原样保存 ${summary.done} 个到 ${outDir}（内容未做任何改动）。`;
  const list = document.getElementById('ppt-result-list');
  list.innerHTML = '';
  results.forEach((r) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = 'st-' + r.status;
    tag.textContent = ({ done: '✔', error: '✖' }[r.status] || '') + ' ';
    li.append(tag, document.createTextNode(r.file + '　' + r.message));
    list.appendChild(li);
  });
  setPptMsg('');
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ================= 文件名修改（批量重命名） ================= */
const rn = { files: [], rules: [], outputDir: null };
let rnRuleSeq = 0;
const rnFileListEl = document.getElementById('rename-file-list');
const rnFileEmptyEl = document.getElementById('rename-file-empty');
const rnFileCountEl = document.getElementById('rename-file-count');
const rnRuleListEl = document.getElementById('rename-rule-list');
const rnRuleEmptyEl = document.getElementById('rename-rule-empty');
const rnRuleCountEl = document.getElementById('rename-rule-count');
const rnMsgEl = document.getElementById('rename-msg');
function setRnMsg(t) { rnMsgEl.textContent = t || ''; }

function renderRnFiles() {
  rnFileListEl.innerHTML = '';
  rnFileEmptyEl.style.display = rn.files.length ? 'none' : 'block';
  rnFileCountEl.textContent = rn.files.length;
  rn.files.forEach((f) => { const li = document.createElement('li'); li.textContent = f; rnFileListEl.appendChild(li); });
}
document.getElementById('rename-pick-files').addEventListener('click', async () => {
  const files = await window.api.selectFiles();
  if (!files.length) return;
  for (const f of files) if (!rn.files.includes(f)) rn.files.push(f);
  renderRnFiles(); setRnMsg('');
});
document.getElementById('rename-pick-folder').addEventListener('click', async () => {
  const folder = await window.api.selectFolder();
  if (!folder) return;
  setRnMsg('正在扫描文件夹…');
  rn.files = await window.api.scanFolder(folder, []);
  renderRnFiles(); setRnMsg(rn.files.length ? '' : '该文件夹下未扫描到文件');
});
document.getElementById('rename-clear-files').addEventListener('click', () => { rn.files = []; renderRnFiles(); });

function renderRnRules() {
  rnRuleListEl.innerHTML = '';
  rnRuleEmptyEl.style.display = rn.rules.length ? 'none' : 'block';
  rnRuleCountEl.textContent = rn.rules.length;
  rn.rules.forEach((rule) => {
    const li = document.createElement('li');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = 'rule-enabled'; cb.checked = rule.enabled; cb.title = '启用/停用该规则';
    cb.addEventListener('change', () => { rule.enabled = cb.checked; });
    const body = document.createElement('div');
    body.className = 'rule-body';
    const title = document.createElement('div'); title.className = 'rule-title'; title.textContent = rule.name;
    const detail = document.createElement('div'); detail.className = 'rule-detail';
    const findSpan = document.createElement('span'); findSpan.textContent = truncate(rule.find, 30);
    const arrow = document.createElement('span'); arrow.className = 'arrow'; arrow.textContent = '→';
    const repSpan = document.createElement('span'); repSpan.textContent = truncate(rule.replace || '（删除）', 30);
    detail.append(findSpan, arrow, repSpan); body.append(title, detail);
    const del = document.createElement('button');
    del.className = 'rule-del'; del.textContent = '✕'; del.title = '删除规则';
    del.addEventListener('click', () => { rn.rules = rn.rules.filter((r) => r.id !== rule.id); renderRnRules(); });
    li.append(cb, body, del);
    rnRuleListEl.appendChild(li);
  });
}
document.getElementById('rename-add-rule').addEventListener('click', () => {
  const find = document.getElementById('rename-rule-find').value;
  if (!find) { document.getElementById('rename-rule-find').focus(); return; }
  const name = document.getElementById('rename-rule-name').value.trim() || `规则 ${rn.rules.length + 1}`;
  rn.rules.push({ id: ++rnRuleSeq, name, find, replace: document.getElementById('rename-rule-replace').value, enabled: true });
  document.getElementById('rename-rule-name').value = '';
  document.getElementById('rename-rule-find').value = '';
  document.getElementById('rename-rule-replace').value = '';
  renderRnRules();
});

/* ---------- 重命名规则的导出 / 导入（.xlsx / .csv） ---------- */
const rnRuleIoMsgEl = document.getElementById('rename-rule-io-msg');
const rnRuleExportWrap = document.getElementById('rn-rule-export-wrap');
const rnRuleExportMenu = document.getElementById('rn-rule-export-menu');

let rnRuleIoMsgTimer = null;
function showRnRuleIoMsg(text, kind) {
  if (!rnRuleIoMsgEl) return;
  rnRuleIoMsgEl.textContent = text;
  rnRuleIoMsgEl.className = 'rule-io-msg show ' + (kind === 'err' ? 'err' : 'ok');
  clearTimeout(rnRuleIoMsgTimer);
  rnRuleIoMsgTimer = setTimeout(() => { rnRuleIoMsgEl.className = 'rule-io-msg'; }, 8000);
}

function closeRnRuleExportMenu() {
  if (rnRuleExportWrap) rnRuleExportWrap.classList.remove('open');
}

if (rnRuleExportWrap) {
  document.getElementById('btn-rn-rule-export').addEventListener('click', (e) => {
    e.stopPropagation();
    rnRuleExportWrap.classList.toggle('open');
  });
  document.addEventListener('click', closeRnRuleExportMenu);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRnRuleExportMenu(); });
  rnRuleExportMenu.addEventListener('click', (e) => e.stopPropagation());

  rnRuleExportMenu.querySelectorAll('button[data-format]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const format = btn.dataset.format;
      closeRnRuleExportMenu();
      try {
        const res = await window.api.rulesExport(
          rn.rules.map((r) => ({ name: r.name, find: r.find, replace: r.replace, enabled: r.enabled })),
          format,
          '重命名规则'
        );
        if (!res || res.canceled) return;
        if (!res.ok) { showRnRuleIoMsg('导出失败：' + (res.error || '未知错误'), 'err'); return; }
        showRnRuleIoMsg(
          res.count
            ? `已导出 ${res.count} 条规则到 ${res.filePath}`
            : `当前没有规则，已导出一份空白模板到 ${res.filePath}（填好后可再导入）`,
          'ok'
        );
        try { window.api.revealInFolder(res.filePath); } catch (_) { /* 忽略 */ }
        try { addWorkItem({ type: 'file', icon: '📄', path: res.filePath }); } catch (_) { /* 忽略 */ }
      } catch (err) {
        showRnRuleIoMsg('导出失败：' + (err.message || err), 'err');
      }
    });
  });
}

const btnRnRuleImport = document.getElementById('btn-rn-rule-import');
if (btnRnRuleImport) {
  btnRnRuleImport.addEventListener('click', async () => {
    try {
      const res = await window.api.rulesImport('重命名规则');
      if (!res || res.canceled) return;
      if (!res.ok) { showRnRuleIoMsg('导入失败：' + (res.error || '未知错误'), 'err'); return; }

      const incoming = res.rules || [];
      if (!incoming.length) {
        showRnRuleIoMsg('这个文件里没有解析到有效规则（「查找内容」列不能为空）。', 'err');
        return;
      }

      let replaceAll = false;
      if (rn.rules.length) {
        replaceAll = window.confirm(
          `表格里读到 ${incoming.length} 条规则，当前已有 ${rn.rules.length} 条。\n\n` +
          '点「确定」＝ 清空现有规则后导入\n' +
          '点「取消」＝ 保留现有规则，把新规则追加在后面'
        );
      }
      if (replaceAll) rn.rules = [];

      incoming.forEach((r) => {
        rn.rules.push({
          id: ++rnRuleSeq,
          name: r.name || `规则 ${rn.rules.length + 1}`,
          find: r.find,
          replace: r.replace || '',
          enabled: r.enabled !== false,
        });
      });

      renderRnRules();
      const parts = [`已${replaceAll ? '替换' : '追加'}导入 ${incoming.length} 条规则`];
      if (res.skipped) parts.push(`跳过 ${res.skipped} 行空白/无效数据`);
      showRnRuleIoMsg(parts.join('，') + '。', 'ok');
    } catch (err) {
      showRnRuleIoMsg('导入失败：' + (err.message || err), 'err');
    }
  });
}

function getRnSaveMode() { return document.querySelector('input[name="rename-save-mode"]:checked').value; }
document.querySelectorAll('input[name="rename-save-mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    document.getElementById('rename-output-row').style.opacity = getRnSaveMode() === 'copy' ? '1' : '0.45';
  });
});
document.getElementById('rename-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) { rn.outputDir = dir; document.getElementById('rename-output-dir').value = dir; }
});

document.getElementById('rename-start').addEventListener('click', async () => {
  setRnMsg('');
  const activeRules = rn.rules.filter((r) => r.enabled && r.find);
  if (!rn.files.length) { setRnMsg('请先选择要重命名的文件'); return; }
  if (!activeRules.length) { setRnMsg('请至少添加并启用一条规则'); return; }
  const saveMode = getRnSaveMode();
  if (saveMode === 'copy' && !rn.outputDir) { setRnMsg('请先选择输出文件夹'); return; }
  const btn = document.getElementById('rename-start');
  btn.disabled = true; btn.textContent = '处理中…';
  showModuleProgress('rename');
  const { results, summary } = await window.api.renameFiles(rn.files, activeRules, saveMode, rn.outputDir);
  hideModuleProgress('rename');
  btn.disabled = false; btn.textContent = '▶ 开始重命名';
  const card = document.getElementById('rename-result-card');
  card.classList.remove('hidden');
  document.getElementById('rename-result-summary').textContent = `共 ${summary.total} 个文件，成功重命名 ${summary.done} 个。`;
  const list = document.getElementById('rename-result-list');
  list.innerHTML = '';
  results.forEach((r) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = 'st-' + r.status;
    tag.textContent = ({ done: '✔', nochange: '—', error: '✖' }[r.status] || '') + ' ';
    li.append(tag, document.createTextNode(r.file + '　' + r.message));
    list.appendChild(li);
  });
  // 完成的文件自动进右栏「工作完成」
  results.forEach((r) => { if (r && r.status === 'done' && r.file) addWorkItem({ type: 'file', icon: '📄', path: r.file }); });
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ================= 文件格式转换 ================= */
const cv = { files: [], outputDir: null, sourceFolder: null };
const cvFileListEl = document.getElementById('conv-file-list');
const cvFileEmptyEl = document.getElementById('conv-file-empty');
const cvFileCountEl = document.getElementById('conv-file-count');
const cvMsgEl = document.getElementById('conv-msg');
const cvSrcSel = document.getElementById('conv-src');
const cvDstSel = document.getElementById('conv-dst');
function setCvMsg(t) { cvMsgEl.textContent = t || ''; }

// 源格式（含自动识别）与目标格式
const CV_SRC_FORMATS = [
  { v: 'auto', t: '按文件自动识别' },
  { v: 'pdf', t: 'PDF（.pdf）' },
  { v: 'docx', t: 'Word（.docx）' }, { v: 'doc', t: 'Word 97（.doc）' },
  { v: 'rtf', t: '富文本（.rtf）' }, { v: 'odt', t: 'OpenDocument（.odt）' },
  { v: 'html', t: '网页（.html）' }, { v: 'txt', t: '纯文本（.txt）' },
  { v: 'md', t: 'Markdown（.md）' }, { v: 'json', t: 'JSON（.json）' }, { v: 'csv', t: 'CSV（.csv）' },
];
const CV_DST_FORMATS = [
  { v: 'pdf', t: 'PDF（.pdf）' },
  { v: 'docx', t: 'Word（.docx）' }, { v: 'doc', t: 'Word 97（.doc）' },
  { v: 'rtf', t: '富文本（.rtf）' }, { v: 'odt', t: 'OpenDocument（.odt）' },
  { v: 'html', t: '网页（.html）' }, { v: 'txt', t: '纯文本（.txt）' },
  { v: 'md', t: 'Markdown（.md）' }, { v: 'csv', t: 'CSV（.csv）' }, { v: 'json', t: 'JSON（.json）' },
];
const CONV_SKILLS = [
  { v: 'document-converter', t: 'document-converter（文档格式转换·默认）' },
  { v: 'pdf-to-office', t: 'pdf-to-office（PDF ⇄ Office/图片/文本）' },
  { v: 'pdf-compress', t: 'pdf-compress（PDF 压缩）' },
  { v: 'pdf-merge-split', t: 'pdf-merge-split（PDF 合并/拆分/提取）' },
  { v: 'local', t: '本地引擎（快速，不依赖 AI）' },
];
function populateConvFormats() {
  CV_SRC_FORMATS.forEach((f) => { const o = document.createElement('option'); o.value = f.v; o.textContent = f.t; cvSrcSel.appendChild(o); });
  CV_DST_FORMATS.forEach((f) => { const o = document.createElement('option'); o.value = f.v; o.textContent = f.t; cvDstSel.appendChild(o); });
  cvDstSel.value = 'txt';
  const cvSkillSel = document.getElementById('conv-skill');
  if (cvSkillSel) {
    CONV_SKILLS.forEach((s) => { const o = document.createElement('option'); o.value = s.v; o.textContent = s.t; cvSkillSel.appendChild(o); });
    cvSkillSel.value = 'local';
  }
}

// PDF 引擎信息（启动时拉一次缓存）
let pdfEnginesInfo = { byExt: {}, available: { libreoffice: false, pages: false, numbers: false } };
async function loadPdfEngineInfo() {
  try { pdfEnginesInfo = await window.api.pdfEngineInfo() || pdfEnginesInfo; }
  catch (e) { console.warn('pdfEngineInfo failed', e); }
  updateEngineTip();
}
function updateEngineTip() {
  const tipEl = document.getElementById('conv-engine-tip');
  if (!tipEl) return;
  if (cvDstSel.value !== 'pdf') { tipEl.style.display = 'none'; tipEl.textContent = ''; return; }
  const src = cvSrcSel.value;
  const byExt = pdfEnginesInfo.byExt || {};
  if (src && src !== 'auto') {
    const label = byExt[src] || 'textutil+HTML';
    tipEl.className = 'wizard-tip engine-' + label.toLowerCase().replace(/[+ ]/g, '-');
    tipEl.textContent = `→ PDF 将用 ${label} 引擎渲染（高保真保留字体/表格）`;
  } else {
    // auto：汇总最常见的几个
    const parts = [];
    for (const ext of ['docx', 'xlsx', 'pptx']) {
      const l = byExt[ext]; if (l && !parts.includes(l)) parts.push(l);
    }
    const label = parts.length ? parts.join(' / ') : 'textutil+HTML';
    tipEl.className = 'wizard-tip engine-' + parts[0]?.toLowerCase().replace(/[+ ]/g, '-') || 'engine-textutil-html';
    tipEl.textContent = `→ PDF 引擎：${label}（按源格式自动选最佳）`;
  }
  tipEl.style.display = '';
}
cvDstSel.addEventListener('change', updateEngineTip);
cvSrcSel.addEventListener('change', updateEngineTip);

function renderCvFiles() {
  cvFileListEl.innerHTML = '';
  cvFileEmptyEl.style.display = cv.files.length ? 'none' : 'block';
  cvFileCountEl.textContent = cv.files.length;
  cv.files.forEach((f) => { const li = document.createElement('li'); li.textContent = f; cvFileListEl.appendChild(li); });
}
document.getElementById('conv-pick-files').addEventListener('click', async () => {
  const files = await window.api.selectFiles(['pdf', 'docx', 'doc', 'rtf', 'odt', 'html', 'txt', 'md', 'json', 'csv']);
  if (!files.length) return;
  cv.sourceFolder = null;
  for (const f of files) if (!cv.files.includes(f)) cv.files.push(f);
  renderCvFiles(); setCvMsg('');
});
document.getElementById('conv-pick-folder').addEventListener('click', async () => {
  const folder = await window.api.selectFolder();
  if (!folder) return;
  setCvMsg('正在扫描文件夹…');
  cv.sourceFolder = folder;
  cv.files = await window.api.scanFolder(folder, []);
  renderCvFiles(); setCvMsg(cv.files.length ? '' : '该文件夹下未扫描到文件');
});
document.getElementById('conv-clear-files').addEventListener('click', () => { cv.files = []; cv.sourceFolder = null; renderCvFiles(); });

function getCvSaveMode() { return document.querySelector('input[name="conv-save-mode"]:checked').value; }
document.querySelectorAll('input[name="conv-save-mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    document.getElementById('conv-output-row').style.opacity = getCvSaveMode() === 'output' ? '1' : '0.45';
  });
});
document.getElementById('conv-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) { cv.outputDir = dir; document.getElementById('conv-output-dir').value = dir; }
});

document.getElementById('conv-start').addEventListener('click', async () => {
  setCvMsg('');
  if (!cv.files.length) { setCvMsg('请先选择要转换的文件'); return; }
  const cvSkillSel = document.getElementById('conv-skill');
  const skill = cvSkillSel ? (cvSkillSel.value || 'local') : 'local';
  if (skill && skill !== 'local') { await aiConvertWithSkill(skill); return; }
  const saveMode = getCvSaveMode();
  if (saveMode === 'output' && !cv.outputDir) { setCvMsg('请先选择输出文件夹'); return; }
  const btn = document.getElementById('conv-start');
  btn.disabled = true; btn.textContent = '转换中…';
  showModuleProgress('convert');
  const keepStructure = document.getElementById('conv-keep-structure').checked;
  const { results, summary } = await window.api.convertFiles(
    cv.files, cvSrcSel.value, cvDstSel.value, saveMode, cv.outputDir, cv.sourceFolder, keepStructure
  );
  hideModuleProgress('convert');
  btn.disabled = false; btn.textContent = '▶ 开始转换';
  const card = document.getElementById('conv-result-card');
  card.classList.remove('hidden');
  document.getElementById('conv-result-summary').textContent = `共 ${summary.total} 个文件，成功转换 ${summary.done} 个。`;
  const list = document.getElementById('conv-result-list');
  list.innerHTML = '';
  results.forEach((r) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = 'st-' + r.status;
    tag.textContent = ({ done: '✔', error: '✖' }[r.status] || '') + ' ';
    li.append(tag, document.createTextNode(r.file + '　' + r.message));
    list.appendChild(li);
  });
  // 完成的文件自动进右栏「工作完成」
  results.forEach((r) => { if (r && r.status === 'done' && r.file) addWorkItem({ type: 'file', icon: '📄', path: r.file }); });
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ---- 技能驱动转换：用选定技能经 AI 代理执行转换 ---- */
async function aiConvertWithSkill(skillName) {
  setCvMsg('');
  if (sending) { setCvMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  if (!cv.files.length) { setCvMsg('请先选择要转换的文件'); return; }
  const saveMode = getCvSaveMode();
  if (saveMode === 'output' && !cv.outputDir) { setCvMsg('请先选择输出文件夹'); return; }
  if (!(aiState.profiles.length && aiState.activeId)) { setCvMsg('请先在「AI 设置」中配置并启用一个模型'); return; }
  const keepStructure = document.getElementById('conv-keep-structure').checked;
  const srcDesc = cvSrcSel.value === 'auto' ? '按每个文件实际格式' : cvSrcSel.value;
  const dstDesc = cvDstSel.value;
  const saveDesc = saveMode === 'output'
    ? `转换后输出到目录 ${cv.outputDir}${keepStructure && cv.sourceFolder ? `，并按源文件夹 ${cv.sourceFolder} 的子目录结构复刻层级` : ''}（不要改动原文件）`
    : '转换后保存到源文件所在文件夹（新扩展名，不覆盖原文件）';
  const fileList = cv.files.slice(0, 300).join('\n');
  const prompt =
    `请使用「${skillName}」技能完成本次文件格式转换：把以下 ${cv.files.length} 个文件从「${srcDesc}」转换成「${dstDesc}」格式。\n` +
    `第一步：调用 skill 工具加载「${skillName}」技能，获取其详细操作指引，并严格按指引执行。\n\n` +
    `要求：\n` +
    `1. 逐个读取/处理每个源文件，转换成目标格式，保持原有结构与样式、内容一致。\n` +
    `2. ${saveDesc}。\n` +
    `3. 写文件/修改文件前会向我请求授权，你正常调用 write_file / edit_file / run_command 即可。\n\n` +
    `文件列表：\n${fileList}\n\n` +
    `全部转换完成后，简要汇报处理了几个文件、分别输出到哪里、是否遇到无法转换的文件。`;
  switchPanel('ai');
  setSending(true);
  const runChatId = beginFeatureChat(); // 功能任务开独立会话
  setRunningChat(runChatId);
  resetRunSegments();
  addBubble('user', `【AI 格式转换 · ${skillName}】${cv.files.length} 个文件 ${srcDesc} → ${dstDesc}`);
  pushToChat(runChatId, { role: 'user', content: prompt });
  currentAssistantBubble = null;
  chatStatusEl.textContent = 'AI 正在转换文件…';
  const r = await runAiChat(chatHistory.slice(0, -1), prompt);
  chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId;
  if (!r.ok) {
    if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
    pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
  } else {
    pushToChat(runChatId, { role: 'assistant', content: lastSegText });
  }
  currentAssistantBubble = null;
  runningChatId = null;
  setSending(false);
  saveChats();
}

/* ---- AI 助手转换 ---- */
document.getElementById('conv-ai-start').addEventListener('click', async () => {
  setCvMsg('');
  if (sending) { setCvMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  if (!cv.files.length) { setCvMsg('请先选择要转换的文件'); return; }
  const saveMode = getCvSaveMode();
  if (saveMode === 'output' && !cv.outputDir) { setCvMsg('请先选择输出文件夹'); return; }
  if (!(aiState.profiles.length && aiState.activeId)) { setCvMsg('请先在「AI 设置」中配置并启用一个模型'); return; }
  const keepStructure = document.getElementById('conv-keep-structure').checked;
  const srcDesc = cvSrcSel.value === 'auto' ? '按每个文件实际格式' : cvSrcSel.value;
  const dstDesc = cvDstSel.value;
  const saveDesc = saveMode === 'output'
    ? `转换后输出到目录 ${cv.outputDir}${keepStructure && cv.sourceFolder ? `，并按源文件夹 ${cv.sourceFolder} 的子目录结构复刻层级` : ''}（不要改动原文件）`
    : '转换后保存到源文件所在文件夹（新扩展名，不覆盖原文件）';
  const fileList = cv.files.slice(0, 300).join('\n');
  const prompt =
    `请执行批量格式转换：把以下 ${cv.files.length} 个文件从「${srcDesc}」转换成「${dstDesc}」格式。\n\n` +
    `要求：\n` +
    `1. 逐个用 read_file 读取每个源文件内容，理解后转换成目标格式（保持原有结构与样式，内容一致）。\n` +
    `2. ${saveDesc}。\n` +
    `3. 写文件/修改文件前会向我请求授权，你正常调用 write_file / edit_file 即可。\n\n` +
    `文件列表：\n${fileList}\n\n` +
    `全部转换完成后，简要汇报处理了几个文件、分别输出到哪里。`;
  switchPanel('ai');
  setSending(true);
  const runChatId = beginFeatureChat(); // 功能任务开独立会话
  setRunningChat(runChatId);
  resetRunSegments();
  addBubble('user', `【AI 格式转换】${cv.files.length} 个文件 ${srcDesc} → ${dstDesc}`);
  pushToChat(runChatId, { role: 'user', content: prompt });
  currentAssistantBubble = null;
  chatStatusEl.textContent = 'AI 正在转换文件…';
  const r = await runAiChat(chatHistory.slice(0, -1), prompt);
  chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId;
  if (!r.ok) {
    if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
    pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
  } else {
    pushToChat(runChatId, { role: 'assistant', content: lastSegText });
  }
  currentAssistantBubble = null;
  runningChatId = null;
  setSending(false);
  saveChats();
});

/* ================= PDF 去水印 ================= */
const wm = { files: [], outputDir: null, candidates: [] };
const wmFileListEl = document.getElementById('wm-file-list');
const wmFileEmptyEl = document.getElementById('wm-file-empty');
const wmFileCountEl = document.getElementById('wm-file-count');
const wmCandListEl = document.getElementById('wm-cand-list');
const wmCandEmptyEl = document.getElementById('wm-cand-empty');
const wmCandCountEl = document.getElementById('wm-cand-count');
const wmMsgEl = document.getElementById('wm-msg');
function setWmMsg(t) { wmMsgEl.textContent = t || ''; }

const WM_KEYWORDS = ['水印', '机密', '保密', '秘密', '内部资料', '内部', '严禁', '禁止', '仅供', '仅限', '草案', '试阅', '样品', '样本', '请勿', '不得', '翻印', '版权', 'draft', 'confidential', 'secret', 'sample', 'watermark', 'internal', 'private', 'do not copy'];

// PDF 去水印：自动列出与「PDF 去水印」相关技能（内置+已安装），默认 pdf-watermark-remover
const WM_SKILL_KEYWORDS = ['watermark', '水印', 'wm-remove', 'wmremove', 'pdf-wm'];
async function populateWmSkill() {
  const sel = document.getElementById('wm-skill');
  if (!sel) return;
  sel.innerHTML = '<option value="">（不指定技能，按默认流程）</option>';
  const map = new Map();
  try {
    const { builtin = [], installed = [] } = await window.api.skillsList();
    const match = (s) => WM_SKILL_KEYWORDS.some((k) => (s.name + ' ' + (s.description || '')).toLowerCase().includes(k));
    for (const b of builtin) if (match(b)) map.set(b.name, { name: b.name, source: 'builtin' });
    for (const i of installed) if (match(i)) map.set(i.name, { name: i.name, source: 'installed' });
  } catch (e) { /* 拉取失败则只保留默认项 */ }
  const list = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const s of list) {
    const o = document.createElement('option');
    o.value = s.name;
    o.textContent = s.name + (s.source === 'installed' ? '（已安装）' : '（内置）');
    sel.appendChild(o);
  }
  if (map.has('pdf-watermark-remover')) sel.value = 'pdf-watermark-remover';
}
function getWmSkillName() {
  const sel = document.getElementById('wm-skill');
  return sel ? sel.value : '';
}
function withWmSkill(prompt, skillName) {
  if (!skillName) return prompt;
  return `请先调用 skill 工具加载「${skillName}」技能，获取其详细操作指引，并严格按指引执行本「PDF 去水印」任务。\n\n` + prompt;
}

// PPT 写手：新编写 / 修改 两个子面板共用的「PPT 相关技能」下拉
const PPT_SKILL_KEYWORDS = ['ppt', 'pptx', 'kimi', 'presentation', '演示', '幻灯片', 'open-kimi'];
async function populatePptSkill() {
  const sels = ['ppt-new-skill', 'ppt-edit-skill'].map((id) => document.getElementById(id)).filter(Boolean);
  if (!sels.length) return;
  const map = new Map();
  try {
    const { builtin = [], installed = [] } = await window.api.skillsList();
    const match = (s) => PPT_SKILL_KEYWORDS.some((k) => (s.name + ' ' + (s.description || '')).toLowerCase().includes(k));
    for (const b of builtin) if (match(b)) map.set(b.name, { name: b.name, source: 'builtin' });
    for (const i of installed) if (match(i)) map.set(i.name, { name: i.name, source: 'installed' });
  } catch (e) { /* 拉取失败则只保留默认项 */ }
  for (const sel of sels) {
    sel.innerHTML = '<option value="">（不指定技能，按默认流程）</option>';
    const list = [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
    for (const s of list) {
      const o = document.createElement('option');
      o.value = s.name;
      o.textContent = s.name + (s.source === 'installed' ? '（已安装）' : '（内置）');
      sel.appendChild(o);
    }
    if (map.has('open-kimi-ppt')) sel.value = 'open-kimi-ppt';
  }
}
function getPptNewSkillName() {
  const sel = document.getElementById('ppt-new-skill');
  return sel ? sel.value : '';
}
function getPptEditSkillName() {
  const sel = document.getElementById('ppt-edit-skill');
  return sel ? sel.value : '';
}
function withPptSkill(prompt, skillName) {
  if (!skillName) return prompt;
  return `请先调用 skill 工具加载「${skillName}」技能，获取其详细操作指引，并严格按指引执行本 PPT 任务。\n\n` + prompt;
}

function renderWmFiles() {
  wmFileListEl.innerHTML = '';
  wmFileEmptyEl.style.display = wm.files.length ? 'none' : 'block';
  wmFileCountEl.textContent = wm.files.length;
  wm.files.forEach((f) => { const li = document.createElement('li'); li.textContent = f; wmFileListEl.appendChild(li); });
}
document.getElementById('wm-pick-files').addEventListener('click', async () => {
  const files = await window.api.selectFiles(['pdf']); // 只允许选 PDF
  if (!files.length) return;
  const pdfs = files.filter((f) => extOf(f) === 'pdf');
  if (!pdfs.length) { setWmMsg('所选文件中没有 PDF'); return; }
  for (const f of pdfs) if (!wm.files.includes(f)) wm.files.push(f);
  renderWmFiles(); setWmMsg(pdfs.length < files.length ? '已过滤掉非 PDF 文件' : '');
});
document.getElementById('wm-pick-folder').addEventListener('click', async () => {
  const folder = await window.api.selectFolder();
  if (!folder) return;
  setWmMsg('正在扫描文件夹…');
  const files = await window.api.scanFolder(folder, ['pdf']);
  wm.files = files;
  renderWmFiles(); setWmMsg(files.length ? '' : '该文件夹下未找到 PDF');
});
document.getElementById('wm-clear-files').addEventListener('click', () => { wm.files = []; renderWmFiles(); });

function renderWmCandidates() {
  wmCandListEl.innerHTML = '';
  wmCandEmptyEl.style.display = wm.candidates.length ? 'none' : 'block';
  wmCandCountEl.textContent = wm.candidates.length;
  wm.candidates.forEach((c) => {
    const li = document.createElement('li');
    if (c.marked) li.className = 'marked';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = c.marked; cb.title = '勾选=删除该水印';
    cb.addEventListener('change', () => { c.marked = cb.checked; li.className = c.marked ? 'marked' : ''; });
    const txt = document.createElement('span');
    txt.className = 'wm-cand-text'; txt.textContent = c.text;
    const badge = document.createElement('span');
    badge.className = 'wm-cand-count-badge'; badge.textContent = `${c.count} 处`;
    li.append(cb, txt, badge);
    wmCandListEl.appendChild(li);
  });
}

document.getElementById('wm-analyze').addEventListener('click', async () => {
  if (!wm.files.length) { setWmMsg('请先选择 PDF 文件'); return; }
  setWmMsg('正在分析水印…');
  try {
    const r = await window.api.pdfAnalyzeWatermark(wm.files);
    wm.candidates = (r.candidates || []).map((c) => ({ ...c, marked: false }));
    renderWmCandidates();
    if (r.errors && r.errors.length) setWmMsg(`已分析，${r.errors.length} 个文件无法解析（图片/加密型水印暂不支持）`);
    else if (!wm.candidates.length) setWmMsg('未检测到文字内容（图片水印或加密 PDF 可能无法识别）');
    else setWmMsg(`共发现 ${wm.candidates.length} 个候选文字，请勾选要删除的项`);
  } catch (e) {
    console.error('分析水印失败', e);
    setWmMsg('分析失败：' + (e && e.message ? e.message : e));
  }
});

// AI 分析：启发式预勾选 + 交给 AI 给出判断
document.getElementById('wm-ai-analyze').addEventListener('click', async () => {
  if (!wm.files.length) { setWmMsg('请先选择 PDF 文件'); return; }
  if (sending) { setWmMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  setWmMsg('正在分析水印…');
  try {
    if (!wm.candidates.length) {
      const r = await window.api.pdfAnalyzeWatermark(wm.files);
      wm.candidates = (r.candidates || []).map((c) => ({ ...c, marked: false }));
    }
    // 启发式：命中水印关键词 或 多处出现 → 预勾选
    wm.candidates.forEach((c) => {
      const low = c.text.toLowerCase();
      c.marked = WM_KEYWORDS.some((k) => low.includes(k.toLowerCase())) || c.count >= 2;
    });
    renderWmCandidates();

    // 未配置 / 未启用 AI 模型：本地预勾选已完成，明确告知而不是静默跳过
    if (!(aiState.profiles.length && aiState.activeId)) {
      setWmMsg('已按关键词/频次预勾选（未配置 AI 模型，仅做本地分析；可在「AI 设置」配置并启用模型后获得 AI 判断）。请在下方调整勾选。');
      return;
    }
    setWmMsg('已按关键词/频次预勾选，正在请 AI 给出判断…');

    // 交给 AI 给意见（切到 AI 面板展示）
    const list = wm.candidates.slice(0, 40).map((c) => `- "${c.text}"（出现 ${c.count} 处）`).join('\n');
    const prompt = `我从 PDF 中提取到以下文本片段，请判断哪些最可能是需要删除的“水印”文字（如机密/内部/样品/draft 等标记），哪些可能是正文应保留。请只输出一个“应删除”的清单（每行一条原文），没有就说“无”。\n\n${list}`;
    switchPanel('ai');
    setSending(true);
    const runChatId = beginFeatureChat(); // 功能任务开独立会话
    setRunningChat(runChatId);
    resetRunSegments();
    addBubble('user', '【PDF去水印】请帮我判断哪些是水印');
    pushToChat(runChatId, { role: 'user', content: prompt });
    currentAssistantBubble = null;
    chatStatusEl.textContent = 'AI 正在分析水印…';
    const r2 = await runAiChat(chatHistory.slice(0, -1), prompt);
    chatStatusEl.textContent = '';
    const stillActive = runChatId === activeChatId;
    if (!r2.ok) {
      if (stillActive) addBubble('assistant', '出错了：' + (r2.error || '未知错误'));
      pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r2.error || '未知错误') });
    } else {
      pushToChat(runChatId, { role: 'assistant', content: lastSegText });
    }
    currentAssistantBubble = null;
    runningChatId = null;
    setSending(false);
    saveChats();
  } catch (e) {
    console.error('AI 分析水印失败', e);
    setWmMsg('AI 分析失败：' + (e && e.message ? e.message : e));
  }
});

document.getElementById('wm-pick-output').addEventListener('click', async () => {
  const dir = await window.api.selectOutputDir();
  if (dir) { wm.outputDir = dir; document.getElementById('wm-output-dir').value = dir; }
});

document.getElementById('wm-start').addEventListener('click', async () => {
  setWmMsg('');
  if (!wm.files.length) { setWmMsg('请先选择 PDF 文件'); return; }
  const marks = wm.candidates.filter((c) => c.marked).map((c) => c.text);
  if (!marks.length) { setWmMsg('请先勾选要删除的水印项'); return; }
  if (!wm.outputDir) { setWmMsg('请先选择输出文件夹'); return; }
  const btn = document.getElementById('wm-start');
  btn.disabled = true; btn.textContent = '处理中…';
  showModuleProgress('pdfwm');
  const { results, summary } = await window.api.pdfRemoveWatermark(wm.files, marks, wm.outputDir);
  hideModuleProgress('pdfwm');
  btn.disabled = false; btn.textContent = '▶ 去除水印';
  const card = document.getElementById('wm-result-card');
  card.classList.remove('hidden');
  document.getElementById('wm-result-summary').textContent = `共 ${summary.total} 个 PDF，成功处理 ${summary.done} 个。`;
  const list = document.getElementById('wm-result-list');
  list.innerHTML = '';
  results.forEach((r) => {
    const li = document.createElement('li');
    const tag = document.createElement('span');
    tag.className = 'st-' + r.status;
    tag.textContent = ({ done: '✔', error: '✖' }[r.status] || '') + ' ';
    li.append(tag, document.createTextNode(r.file + '　' + r.message));
    list.appendChild(li);
  });
  // 完成的 PDF 自动进右栏「工作完成」
  results.forEach((r) => { if (r && r.status === 'done' && r.file) addWorkItem({ type: 'file', icon: '📄', path: r.file }); });
  card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});

/* ---- AI 去水印：加载所选技能，由 AI 代理按技能指引移除 PDF 水印 ---- */
document.getElementById('wm-ai-remove').addEventListener('click', async () => {
  setWmMsg('');
  if (sending) { setWmMsg('AI 正在执行其他任务，请等它完成后再试'); return; }
  if (!wm.files.length) { setWmMsg('请先选择 PDF 文件'); return; }
  if (!wm.outputDir) { setWmMsg('请先选择输出文件夹'); return; }
  if (!(aiState.profiles.length && aiState.activeId)) { setWmMsg('请先在「AI 设置」中配置并启用一个模型'); return; }
  const marks = wm.candidates.filter((c) => c.marked);
  const markList = marks.length ? marks.map((c) => `- ${c.text}`).join('\n') : '';
  const fileList = wm.files.slice(0, 300).join('\n');
  const skillName = getWmSkillName();
  const prompt = [
    '【PDF 去水印 · AI 处理】',
    `请对以下 ${wm.files.length} 个 PDF 执行去水印处理，结果输出到目录：${wm.outputDir}（不改动原文件）。`,
    '',
    '== 待处理 PDF ==',
    fileList,
    '',
    marks.length
      ? `== 用户已勾选要删除的水印文字（务必删除这些）==\n${markList}`
      : '== 水印清单 ==\n未预先分析，请先用 pdftotext / pypdf 扫描每页文本，识别疑似水印（如 机密/内部/样品/draft/confidential 等标记、多次重复出现的文字），列出候选请用户确认后再删除。',
    '',
    '要求：删除上述水印文字后重新生成 PDF；完成后简要汇报每个文件处理了哪些水印、输出到哪里。',
  ].join('\n');
  const full = withWmSkill(prompt, skillName);
  switchPanel('ai');
  setSending(true);
  const runChatId = beginFeatureChat(); // 功能任务开独立会话
  setRunningChat(runChatId);
  resetRunSegments();
  addBubble('user', `【AI 去水印】${wm.files.length} 个 PDF → ${wm.outputDir}${skillName ? ' · ' + skillName : ''}`);
  pushToChat(runChatId, { role: 'user', content: full });
  currentAssistantBubble = null;
  chatStatusEl.textContent = 'AI 正在去水印…';
  const r = await runAiChat(chatHistory.slice(0, -1), full);
  chatStatusEl.textContent = '';
  const stillActive = runChatId === activeChatId;
  if (!r.ok) {
    if (stillActive) addBubble('assistant', '出错了：' + (r.error || '未知错误'));
    pushToChat(runChatId, { role: 'assistant', content: '出错了：' + (r.error || '未知错误') });
  } else {
    pushToChat(runChatId, { role: 'assistant', content: lastSegText });
    if (r.usage) {
      sessionUsage.input += r.usage.input;
      sessionUsage.output += r.usage.output;
      if (stillActive) chatUsageEl.textContent = `本次会话 token：输入 ${sessionUsage.input.toLocaleString()} / 输出 ${sessionUsage.output.toLocaleString()}`;
    }
  }
  currentAssistantBubble = null;
  runningChatId = null;
  setSending(false);
  saveChats();
});

/* ================= 智能体技能管理 ================= */
const SKILL_BADGES = [
  [/format|convert|转换/i, '⤨'], [/image|img|图/i, '🖼️'], [/terminal|command|命令/i, '⌨️'],
  [/pdf/i, '📄'], [/excel|xlsx|sheet/i, '📊'], [/word|docx/i, '📝'],
  [/batch|批量/i, '📦'], [/polish|润色/i, '✨'], [/reformat|排版/i, '📐'],
  [/summarize|概览/i, '🔎'], [/rename|更名/i, '✎'], [/agent|代理/i, '🤖'],
];
function skillBadge(name) {
  for (const [re, icon] of SKILL_BADGES) if (re.test(name)) return icon;
  return '🧩';
}

const skillListEl = document.getElementById('skill-list');
const skillSelfListEl = document.getElementById('skill-self-list');
const skillCountEl = document.getElementById('skill-count');

function makeSkillItem({ badge, name, desc, tag, tagClass, actions }) {
  const li = document.createElement('li');
  li.className = 'skill-item';
  const b = document.createElement('div'); b.className = 'skill-badge'; b.textContent = badge;
  const info = document.createElement('div'); info.className = 'skill-info';
  const n = document.createElement('div'); n.className = 'skill-name'; n.textContent = name;
  const d = document.createElement('div'); d.className = 'skill-desc'; d.textContent = desc; d.title = desc;
  info.append(n, d);
  li.append(b, info);
  if (tag) {
    const t = document.createElement('span'); t.className = 'skill-tag' + (tagClass ? ' ' + tagClass : ''); t.textContent = tag;
    li.appendChild(t);
  }
  if (actions && actions.length) {
    const act = document.createElement('div'); act.className = 'skill-actions';
    actions.forEach((a) => act.appendChild(a));
    li.appendChild(act);
  }
  return li;
}

/* ---- 自建技能：编辑弹窗 ---- */
const skillEditModal = document.getElementById('skill-edit-modal');
let editingSkillDir = null;
async function openSkillEditor(dir) {
  const r = await window.api.skillsRead(dir);
  if (!r || !r.ok) { alert('读取技能失败：' + ((r && r.error) || '未知错误')); return; }
  editingSkillDir = dir;
  document.getElementById('se-name').value = r.name || '';
  document.getElementById('se-desc').value = r.description || '';
  document.getElementById('se-triggers').value = r.triggers || '';
  document.getElementById('se-content').value = r.content || '';
  document.getElementById('se-status').textContent = '';
  skillEditModal.classList.remove('hidden');
}
document.getElementById('btn-se-cancel').addEventListener('click', () => {
  skillEditModal.classList.add('hidden'); editingSkillDir = null;
});
document.getElementById('btn-se-save').addEventListener('click', async () => {
  const name = document.getElementById('se-name').value.trim();
  const description = document.getElementById('se-desc').value.trim();
  const triggers = document.getElementById('se-triggers').value.trim();
  const content = document.getElementById('se-content').value;
  const status = document.getElementById('se-status');
  if (!name) { status.textContent = '技能名不能为空'; return; }
  if (!content.trim()) { status.textContent = '技能内容不能为空'; return; }
  const res = await window.api.skillsSaveSelf({ name, description, triggers, content, dir: editingSkillDir || undefined });
  if (!res || !res.ok) { status.textContent = '保存失败：' + ((res && res.error) || '未知错误'); return; }
  skillEditModal.classList.add('hidden'); editingSkillDir = null;
  renderSkills();
});

async function renderSkills() {
  const { builtin, installed } = await window.api.skillsList();
  const selfBuilt = installed.filter((s) => s.source === 'self-built');
  const extInstalled = installed.filter((s) => s.source !== 'self-built');
  skillListEl.innerHTML = '';
  if (skillSelfListEl) skillSelfListEl.innerHTML = '';
  skillCountEl.textContent = builtin.length + installed.length;
  const mkDel = (name) => {
    const btn = document.createElement('button');
    btn.className = 'btn small ghost'; btn.textContent = '删除';
    btn.addEventListener('click', async () => { await window.api.skillsDelete(name); renderSkills(); });
    return btn;
  };
  const mkEdit = (dir) => {
    const btn = document.createElement('button');
    btn.className = 'btn small'; btn.textContent = '编辑';
    btn.addEventListener('click', () => openSkillEditor(dir));
    return btn;
  };
  builtin.forEach((s) => skillListEl.appendChild(makeSkillItem({
    badge: skillBadge(s.name), name: s.name, desc: s.description, tag: s.source === 'preset' ? '预置' : '内置',
  })));
  extInstalled.forEach((s) => skillListEl.appendChild(makeSkillItem({
    badge: skillBadge(s.name), name: s.name, desc: s.description, tag: '已安装', tagClass: 'ext', actions: [mkDel(s.dir || s.name)],
  })));
  if (skillSelfListEl) {
    selfBuilt.forEach((s) => skillSelfListEl.appendChild(makeSkillItem({
      badge: skillBadge(s.name), name: s.name, desc: s.description + (s.triggers ? `（触发词：${s.triggers}）` : ''), tag: '自建', tagClass: 'self', actions: [mkEdit(s.dir || s.name), mkDel(s.dir || s.name)],
    })));
    if (!selfBuilt.length) skillSelfListEl.innerHTML = '<p class="empty">暂无自建技能。AI 在任务中总结出可复用的工作流并经你确认后，会自动保存在这里。</p>';
  }
  if (!builtin.length && !extInstalled.length) {
    skillListEl.innerHTML = '<p class="empty">暂无技能</p>';
  }
}

// 当前正在安装的按钮（用于接收进度推送）
let currentSkillInstallBtn = null;
let currentSkillInstallName = null;
window.api.onSkillInstallProgress((info) => {
  if (!currentSkillInstallBtn || currentSkillInstallName !== info.name) return;
  const mb = (info.bytes / 1024 / 1024).toFixed(1);
  currentSkillInstallBtn.textContent = info.retry ? '重试中…' : `下载中 ${mb}MB…`;
});

// 主进程自动更新技能完成后，刷新「已安装技能」列表
window.api.onSkillsUpdated ? window.api.onSkillsUpdated(() => { renderSkills(); }) : null;

/* ---- 推荐技能（一键安装） ---- */
const skillRecommendedListEl = document.getElementById('skill-recommended-list');
async function renderRecommendedSkills() {
  const items = await window.api.skillsListRecommended();
  skillRecommendedListEl.innerHTML = '';
  items.forEach((s) => {
    const actions = [];
    if (s.installed) {
      actions.push(Object.assign(document.createElement('span'), { className: 'skill-tag ext', textContent: '已安装' }));
    } else {
      const btn = document.createElement('button');
      btn.className = 'btn small primary'; btn.textContent = '一键安装';
      btn.addEventListener('click', async () => {
        btn.disabled = true; btn.textContent = '安装中…（CLI 首次约 1~2 分钟）';
        currentSkillInstallBtn = btn;
        currentSkillInstallName = s.name;
        try {
          const res = await window.api.skillsInstallRecommended(s.name);
          if (res.ok) {
            btn.textContent = '✓ 已安装';
            if (res.note) {
              btn.title = res.note;
              if (res.note.startsWith('技能已写入')) alert('⚠️ ' + res.note);
            }
            renderSkills();
            renderRecommendedSkills();
          } else {
            btn.disabled = false; btn.textContent = '一键安装';
            alert('安装失败：' + res.error);
          }
        } catch (e) {
          btn.disabled = false; btn.textContent = '一键安装';
          alert('安装异常：' + e.message);
        } finally {
          currentSkillInstallBtn = null;
          currentSkillInstallName = null;
        }
      });
      actions.push(btn);
    }
    // 「一键配置」：确保带 CLI 的技能开箱可用（自动装 CLI + PATH + doctor 权限检查）
    if (s.hasCheck) {
      const runBtn = document.createElement('button');
      runBtn.className = 'btn small ghost'; runBtn.textContent = '一键配置';
      runBtn.addEventListener('click', async () => {
        runBtn.disabled = true; runBtn.textContent = '配置中…';
        try {
          const res = await window.api.skillsRunConfig(s.name);
          alert((res.ok ? '✅ 配置完成\n\n' : '⚠️ 配置未完成\n\n') + (res.output || ''));
          runBtn.textContent = '一键配置';
        } catch (e) {
          alert('配置异常：' + e.message);
          runBtn.textContent = '一键配置';
        } finally {
          runBtn.disabled = false;
        }
      });
      actions.push(runBtn);
    }
    // 「删除 CLI」：彻底卸载带 CLI 技能的程序（仅 CLI 已安装时显示）
    if (s.hasCheck && s.cliInstalled) {
      const delBtn = document.createElement('button');
      delBtn.className = 'btn small ghost'; delBtn.textContent = '删除 CLI';
      delBtn.addEventListener('click', async () => {
        if (!confirm('确认彻底卸载 macos-harness CLI（uv tool 记录 + ~/.local/bin 链接 + tools 目录）？技能文件不受影响。')) return;
        delBtn.disabled = true; delBtn.textContent = '卸载中…';
        try {
          const res = await window.api.skillsUninstallCli(s.name);
          alert(res.ok ? res.output : ('卸载失败：' + res.output));
          renderRecommendedSkills();
        } catch (e) {
          alert('卸载异常：' + e.message);
          delBtn.textContent = '删除 CLI';
        } finally {
          delBtn.disabled = false;
        }
      });
      actions.push(delBtn);
    }
    skillRecommendedListEl.appendChild(makeSkillItem({
      badge: skillBadge(s.name), name: s.name, desc: s.description,
      tag: s.installed ? null : (s.repo ? 'GitHub' : s.category), tagClass: 'cat', actions,
    }));
  });
  if (!items.length) {
    skillRecommendedListEl.innerHTML = '<p class="empty">暂无推荐技能</p>';
  }
}

/* ---- 在线查找 ---- */
const skillSearchListEl = document.getElementById('skill-search-list');
const skillSearchStatusEl = document.getElementById('skill-search-status');
document.getElementById('skill-search-btn').addEventListener('click', async () => {
  const kw = document.getElementById('skill-search-input').value.trim();
  if (!kw) { skillSearchStatusEl.textContent = '请先输入技能类别关键词'; return; }
  skillSearchStatusEl.textContent = '正在 GitHub 上搜索…';
  skillSearchListEl.innerHTML = '';
  const r = await window.api.skillsSearchGithub(kw);
  if (!r.ok) { skillSearchStatusEl.textContent = '搜索失败：' + r.error; return; }
  skillSearchStatusEl.textContent = r.items.length ? `找到 ${r.items.length} 个相关仓库` : '未找到相关仓库，换个关键词试试';
  r.items.forEach((it) => {
    const btn = document.createElement('button');
    btn.className = 'btn small primary'; btn.textContent = '下载并安装';
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = '准备下载…';
      currentSkillInstallBtn = btn;
      currentSkillInstallName = it.fullName;
      try {
        const res = await window.api.skillsInstallGithub(it.fullName, it.defaultBranch);
        if (res.ok) {
          btn.textContent = '✓ 已安装';
          skillSearchStatusEl.textContent = `已安装技能：${res.installed.join('、')}`;
          renderSkills();
        } else {
          btn.disabled = false; btn.textContent = '下载并安装';
          skillSearchStatusEl.textContent = '安装失败：' + res.error;
        }
      } catch (e) {
        btn.disabled = false; btn.textContent = '下载并安装';
        skillSearchStatusEl.textContent = '安装异常：' + e.message;
      } finally {
        currentSkillInstallBtn = null;
        currentSkillInstallName = null;
      }
    });
    skillSearchListEl.appendChild(makeSkillItem({
      badge: skillBadge(it.fullName + ' ' + it.description),
      name: it.fullName, desc: `${it.description || '(无描述)'} · ★${it.stars}`,
      actions: [btn],
    }));
  });
});
document.getElementById('skill-search-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('skill-search-btn').click();
});

/* ---- 本地源码包技能 ---- */
let skillLocalDir = null;
document.getElementById('skill-pick-dir').addEventListener('click', async () => {
  const dir = await window.api.selectFolder();
  if (!dir) return;
  skillLocalDir = dir;
  document.getElementById('skill-local-dir').value = dir;
});
document.getElementById('skill-scan-local').addEventListener('click', async () => {
  const dir = skillLocalDir || document.getElementById('skill-local-dir').value.trim();
  if (!dir) { document.getElementById('skill-local-dir').placeholder = '请先选择源码包目录'; return; }
  skillLocalDir = dir;
  const listEl = document.getElementById('skill-local-list');
  listEl.innerHTML = '<p class="empty">正在扫描…</p>';
  const items = await window.api.skillsScanLocal(skillLocalDir);
  listEl.innerHTML = '';
  if (!items.length) { listEl.innerHTML = '<p class="empty">未在该目录下找到技能定义（需要含 src/skills/bundled 的 Claude Code 源码包）</p>'; return; }
  items.forEach((it) => {
    let btn = null;
    if (!it.installed) {
      btn = document.createElement('button');
      btn.className = 'btn small primary'; btn.textContent = '移植安装';
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const md = `---\nname: ${it.name}\ndescription: ${it.description.replace(/\n/g, ' ')}\n---\n# ${it.name}\n\n${it.description}\n\n${it.excerpt ? `## 参考指引（源自 Claude Code 内置技能）\n${it.excerpt}\n` : ''}\n请结合本应用可用工具（read_file/write_file/edit_file/glob_files/grep_files/list_dir/convert_file/view_image/run_command 等）完成该类任务。`;
        await window.api.skillsInstallMd(it.name, md);
        btn.textContent = '✓ 已安装';
        renderSkills();
        it.installed = true;
      });
    }
    document.getElementById('skill-local-list').appendChild(makeSkillItem({
      badge: skillBadge(it.name), name: it.name, desc: it.description,
      tag: it.installed ? '已安装' : null, tagClass: 'ext', actions: btn ? [btn] : [],
    }));
  });
});

/* ================= 初始化 ================= */
initExts();
initAiSettings();
initTheme(); // 外观主题（浅色/深色）—— 必须在面板渲染前，避免颜色闪烁
initAccent(); // 风格颜色（强调色）
initAppVersion(); // 左下角版本号动态同步
initUpdater(); // 自动更新（检查/下载/安装）
renderSkills();
renderRecommendedSkills();
renderRules();
renderFiles();
renderAutoFiles();
renderAutoRules();
loadPdfEngineInfo(); // PDF 引擎信息（拉取后填充格式转换面板的提示条）
loadAutoPresets();
renderRnFiles();
renderRnRules();
populateConvFormats();
populateAutoSkill();
populateReplaceSkill();
populateWmSkill();
populatePptSkill();
renderCvFiles();
renderWmFiles();
renderWmCandidates();
renderChangelog();
showUpgradeToast();

// 升级成功提示条：升级后首次启动时显示一次，关闭或自动隐藏后不再重复显示
async function showUpgradeToast() {
  let flag = null;
  try { flag = await window.api.getUpgradeFlag(); } catch (e) { return; }
  if (!flag || !flag.upgraded || !flag.to) return;
  const shownKey = 'aicopilot-upgrade-shown-' + flag.to;
  try { if (localStorage.getItem(shownKey) === '1') return; } catch (e) { /* ignore */ }
  const el = document.getElementById('upgrade-toast');
  if (!el) return;
  const fromTxt = flag.from ? '（原 v' + flag.from + '）' : '';
  el.innerHTML =
    '<span class="ut-ico">✓</span>' +
    '<span class="ut-text">已升级到 <b>v' + flag.to + '</b>' + fromTxt + '</span>' +
    '<button class="ut-close" id="upgrade-toast-close" title="关闭">×</button>';
  el.classList.remove('hidden');
  const dismiss = () => {
    try { localStorage.setItem(shownKey, '1'); } catch (e) { /* ignore */ }
    el.classList.add('hidden');
  };
  const close = (e) => {
    if (e) { e.stopPropagation(); e.preventDefault(); }
    dismiss();
  };
  const btn = document.getElementById('upgrade-toast-close');
  if (btn) {
    btn.addEventListener('click', close);
  }
  setTimeout(dismiss, 10000);
}

// 加载对话历史

// 渲染「更新日志」卡片：读取本机 CHANGELOG.md，展示近期版本（倒序）
async function renderChangelog() {
  const box = document.getElementById('changelog-list');
  if (!box) return;
  let md = '';
  try { md = await window.api.getChangelog() || ''; } catch (e) { md = ''; }
  if (!md.trim()) { box.innerHTML = '<p class="hint">暂无更新日志。</p>'; return; }
  // 按版本标题（## vX.Y.Z）切分
  const lines = md.split('\n');
  const versions = [];
  let cur = null;
  for (const line of lines) {
    const m = line.match(/^##\s+(v[\d.]+)\s*[—-]\s*(\S+)?/);
    if (m) {
      if (cur) versions.push(cur);
      cur = { version: m[1], date: m[2] || '', notes: [] };
    } else if (cur && line.trim().startsWith('-')) {
      cur.notes.push(line.trim().replace(/^-\s*/, ''));
    }
  }
  if (cur) versions.push(cur);
  const recent = versions.slice(0, 6);
  if (!recent.length) { box.innerHTML = '<p class="hint">暂无更新日志。</p>'; return; }
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  box.innerHTML = recent.map((v) => {
    const items = v.notes.map((n) => `<li>${esc(n)}</li>`).join('');
    return `<div class="changelog-item">
      <div class="changelog-head"><span class="changelog-ver">${esc(v.version)}</span>${v.date ? `<span class="changelog-date">${esc(v.date)}</span>` : ''}</div>
      <ul class="changelog-notes">${items}</ul>
    </div>`;
  }).join('');
}
function toggleSidebar() {
  if (sidebarEl) sidebarEl.classList.toggle('collapsed');
}

function toggleSearch() {
  if (!topbarEl || !inputHistorySearch) return;
  const open = topbarEl.classList.toggle('search-open');
  if (open) {
    inputHistorySearch.focus();
  } else {
    inputHistorySearch.value = '';
    renderChatList('');
  }
}

function openRightSidebar() {
  if (rightSidebar) rightSidebar.classList.add('open');
}

function closeRightSidebar() {
  if (rightSidebar) rightSidebar.classList.remove('open');
}

function toggleRightSidebar() {
  if (rightSidebar) rightSidebar.classList.toggle('open');
}

if (btnToggleSidebar) btnToggleSidebar.addEventListener('click', toggleSidebar);
if (btnToggleSearch) btnToggleSearch.addEventListener('click', toggleSearch);
if (btnToggleRightbar) btnToggleRightbar.addEventListener('click', toggleRightSidebar);
if (btnCloseRightbar) btnCloseRightbar.addEventListener('click', closeRightSidebar);
if (inputHistorySearch) inputHistorySearch.addEventListener('input', (e) => renderChatList(e.target.value));

if (rightSidebarTabs) {
  rightSidebarTabs.addEventListener('click', (e) => {
    const tab = e.target.closest('.right-sidebar-tab');
    if (!tab) return;
    const tabId = tab.dataset.tab;
    document.querySelectorAll('.right-sidebar-tab').forEach((t) => t.classList.toggle('active', t === tab));
    document.querySelectorAll('.right-sidebar-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === tabId));
    if (rightSidebarTitle) rightSidebarTitle.textContent = tab.dataset.title || tab.textContent.trim() || '最近消息';
  });
}

// 点击「+ 新建」直接新建对话
if (btnNewChat) {
  btnNewChat.addEventListener('click', () => {
    createNewChat();
  });
}
loadChats();
// 规则状态同步给主进程（供智能体使用）
window.api.syncRules(state.rules);

/* ================= Freefall 独立模块（默认关闭、不安装） ================= */
/* 只调用 AI Copilot 已配置的模型；与 AI 助手 / 自动化 / MCP 完全分开。 */
(function () {
  const $ = (id) => document.getElementById(id);
  const el = {
    badge: $('ff-state-badge'), detail: $('ff-state-detail'), enabled: $('ff-enabled'),
    planner: $('ff-planner'), decider: $('ff-decider'), sttLang: $('ff-stt-lang'),
    installDir: $('ff-install-dir'), appPath: $('ff-app-path'), bin: $('ff-bin'),
    chinese: $('ff-chinese'), msg: $('ff-msg'), log: $('ff-log'),
    installBtn: $('ff-install-btn'), launchBtn: $('ff-launch-btn'),
    stopBtn: $('ff-stop-btn'), refreshBtn: $('ff-refresh-btn'),
  };
  if (!el.planner || !window.api.ffGet) return;
  let cur = null;
  let busy = false;

  function log(line) {
    const t = String(line == null ? '' : line);
    if (!t) return;
    const lines = (el.log.textContent || '').split('\n').filter(Boolean);
    lines.push(t);
    el.log.textContent = lines.slice(-160).join('\n');
    el.log.scrollTop = el.log.scrollHeight;
  }
  function msg(text, bad) {
    el.msg.textContent = text || '';
    el.msg.style.color = bad ? 'var(--danger)' : 'var(--text-dim)';
    if (text) log((bad ? '✗ ' : '• ') + text);
  }
  function collect() {
    return {
      enabled: !!el.enabled.checked,
      plannerId: el.planner.value || '',
      deciderId: el.decider.value || '__local__',
      sttLanguage: el.sttLang.value || 'zh',
      installDir: el.installDir.value.trim() || '~/Developer/freefall',
      appPath: el.appPath.value.trim(),
      bin: el.bin.value.trim(),
    };
  }
  function opt(value, label, selected) {
    const o = document.createElement('option');
    o.value = value; o.textContent = label;
    if (selected) o.selected = true;
    return o;
  }
  function fillModels(models, cfg) {
    const list = models || [];
    el.planner.innerHTML = '';
    el.decider.innerHTML = '';
    if (!list.length) {
      el.planner.appendChild(opt('', '（请先在「AI 设置 → AI配置」添加模型）', true));
      el.decider.appendChild(opt('__local__', '离线启发式（不调用模型）', true));
      return;
    }
    const active = list.find((m) => m.active);
    const pid = cfg.plannerId || (active ? active.id : list[0].id);
    list.forEach((m) => el.planner.appendChild(opt(m.id, `${m.name} · ${m.model || '未选模型'}`, m.id === pid)));
    el.decider.appendChild(opt('__local__', '离线启发式（不调用模型）', false));
    el.decider.appendChild(opt('__same__', '跟随规划模型', false));
    list.forEach((m) => el.decider.appendChild(opt(m.id, `${m.name} · ${m.model || '未选模型'}`, false)));
    el.decider.value = cfg.deciderId || '__local__';
  }
  function render(st) {
    cur = st;
    const cfg = st.config || {};
    el.enabled.checked = !!cfg.enabled;
    el.installDir.value = cfg.installDir || '~/Developer/freefall';
    el.appPath.value = cfg.appPath || '';
    el.bin.value = cfg.bin || '';
    el.sttLang.value = cfg.sttLanguage || 'zh';
    fillModels(st.models, cfg);
    const installed = !!st.installed;
    const running = !!st.running;
    el.badge.textContent = running ? '运行中' : (installed ? (cfg.enabled ? '已开启' : '已安装 · 已关闭') : '未安装');
    el.badge.className = 'ff-badge' + (running ? ' on' : (installed ? '' : ' off'));
    const picked = (st.models || []).find((m) => m.id === (cfg.plannerId || (st.models || []).find((x) => x.active)?.id));
    const bits = [];
    bits.push(installed ? `已安装：${st.paths.appPath}` : '尚未安装（点「安装 Freefall」开始）');
    if (picked) bits.push(`当前模型：${picked.name} · ${picked.model}`);
    if (st.brain && st.brain.socket) bits.push('brain 已在运行');
    if (st.readiness && Array.isArray(st.readiness.problems) && st.readiness.problems.length) {
      bits.push('待处理权限/设置：' + st.readiness.problems.join('、'));
    }
    el.detail.textContent = bits.join('　|　');
    el.installBtn.disabled = !!(busy || st.installRunning);
    el.launchBtn.disabled = !!busy;
  }
  async function load() {
    try {
      const st = await window.api.ffGet();
      if (st && st.ok !== false) render(st);
      else msg((st && st.error) || '读取状态失败', true);
    } catch (e) { msg('读取状态失败：' + (e && e.message ? e.message : String(e)), true); }
  }
  async function save() {
    try { return await window.api.ffSave(collect()); }
    catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
  }
  async function doInstall() {
    if (busy) return;
    busy = true; el.installBtn.disabled = true;
    const cfg = collect();
    msg('开始安装：克隆源码 → 应用中文文案 → make app 编译（首次可能几分钟，别关窗口）');
    try {
      const s = await save();
      if (!s.ok) throw new Error(s.error || '保存配置失败');
      const r = await window.api.ffInstall({ ...cfg, chinese: !!el.chinese.checked });
      msg(r.ok ? `✅ 安装完成：${r.appPath || ''}` : (r.error || '安装失败'), !r.ok);
    } catch (e) { msg('安装出错：' + (e && e.message ? e.message : String(e)), true); }
    finally { busy = false; await load(); }
  }
  async function doLaunch(restart) {
    if (busy) return;
    busy = true;
    const cfg = collect();
    try {
      const s = await save();
      if (!s.ok) throw new Error(s.error || '保存配置失败');
      const r = await window.api.ffLaunch({ ...cfg, restart: !!restart });
      if (!r.ok) {
        if (r.alreadyRunning) msg(r.error + '（或点「关闭」后再开启）', false);
        else msg(r.error || '开启失败', true);
        return;
      }
      el.enabled.checked = true;
      await window.api.ffSave(collect());
      msg(`✅ 已开启：模型 ${r.modelName}，provider ${r.provider}，decider ${r.decider}`);
    } catch (e) { msg('开启出错：' + (e && e.message ? e.message : String(e)), true); }
    finally { busy = false; await load(); }
  }
  async function doStop() {
    try {
      const r = await window.api.ffStop();
      el.enabled.checked = false;
      await window.api.ffSave(collect());
      msg(r.ok ? '已关闭 Freefall' : (r.error || '未由本模块启动，请在 Freefall 菜单栏自行退出'), !r.ok);
    } catch (e) { msg('关闭出错：' + (e && e.message ? e.message : String(e)), true); }
    await load();
  }

  el.installBtn.addEventListener('click', doInstall);
  el.launchBtn.addEventListener('click', () => doLaunch(false));
  el.stopBtn.addEventListener('click', doStop);
  el.refreshBtn.addEventListener('click', () => { msg(''); load(); });
  el.enabled.addEventListener('change', () => { if (el.enabled.checked) doLaunch(false); else doStop(); });
  $('ff-pick-dir').addEventListener('click', async () => {
    const r = await window.api.ffPickPath('dir');
    if (r && r.ok) el.installDir.value = r.path;
  });
  $('ff-pick-app').addEventListener('click', async () => {
    const r = await window.api.ffPickPath('app');
    if (r && r.ok) el.appPath.value = r.path;
  });
  try { window.api.onFfProgress((d) => { if (d && d.line) log(d.line); }); } catch (e) { /* ignore */ }
  load();
})();
