/* Sky Fantasy 悬浮胶囊交互
 * 点麦克风 → 录音（MediaRecorder + 静音检测）→ 复用 AI Copilot 现有语音识别
 * → 文字交给主进程 aibot-runner（当前激活模型 + ComputerUse 执行屏幕操作）。
 * 无任何配置界面：模型、语音、电脑操作权限全部跟随 AI Copilot 现有设置。
 */
const api = window.aibot;
const statusEl = document.getElementById('status');
const mainBtn = document.getElementById('main-btn');
const closeBtn = document.getElementById('close-btn');
const buddyEl = document.getElementById('buddy');
const waveEl = document.getElementById('wave');

let isRecording = false;
let isBusy = false;
let mediaRecorder = null;
let micStream = null;
let audioChunks = [];
let recordContext = null;
let recordAnalyser = null;
let silenceTimer = null;
let silenceFrames = 0;
let waveRAF = null;

function setStatus(text, kind) {
  statusEl.textContent = String(text || '').slice(0, 120);
  statusEl.className = 'aibot-status' + (kind ? ' ' + kind : '');
}

function setBusy(on) {
  isBusy = !!on;
  mainBtn.classList.toggle('busy', isBusy);
  buddyEl.classList.toggle('busy', isBusy);
}

api.onState((s) => {
  if (!s) return;
  const st = s.status || 'idle';
  if (st === 'thinking' || st === 'acting') setBusy(true);
  else if (st === 'done' || st === 'error' || st === 'idle') setBusy(false);
  // say 是中途的一句话，不改变执行态
  if (st === 'done') setStatus(s.text || '完成', 'done');
  else if (st === 'error') setStatus(s.text || '出错了', 'error');
  else if (st !== 'idle') setStatus(s.text || (st === 'thinking' ? '正在思考…' : '正在操作…'));
});

// 启动时只把当前模型名放进提示，不构成配置
api.status().then((s) => {
  if (s && s.modelName) mainBtn.title = `点击说话（当前模型：${s.modelName}）`;
}).catch(() => {});

/* ---------------- 录音 ---------------- */

function supportedMime() {
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  for (const t of types) { if (MediaRecorder.isTypeSupported(t)) return t; }
  return '';
}

function drawWave() {
  if (!isRecording || !recordAnalyser) return;
  const ctx = waveEl.getContext('2d');
  const W = waveEl.width, H = waveEl.height;
  const data = new Uint8Array(recordAnalyser.frequencyBinCount);
  recordAnalyser.getByteFrequencyData(data);
  ctx.clearRect(0, 0, W, H);
  const bars = 12, gap = 2, bw = (W - (bars - 1) * gap) / bars;
  const step = Math.max(1, Math.floor(data.length / bars));
  for (let i = 0; i < bars; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += data[i * step + j] || 0;
    const h = Math.max(2, (sum / step / 255) * H * 0.9);
    ctx.fillStyle = 'rgba(47, 111, 237, 0.8)';
    ctx.fillRect(i * (bw + gap), (H - h) / 2, bw, h);
  }
  waveRAF = requestAnimationFrame(drawWave);
}

function resetRecordingUI() {
  isRecording = false;
  mainBtn.classList.remove('listening');
  buddyEl.classList.remove('listening');
  waveEl.classList.remove('on');
  if (waveRAF) { cancelAnimationFrame(waveRAF); waveRAF = null; }
  if (silenceTimer) { clearTimeout(silenceTimer); silenceTimer = null; }
  silenceFrames = 0;
  if (micStream) { micStream.getTracks().forEach((t) => t.stop()); micStream = null; }
  if (recordContext && recordContext.state !== 'closed') { recordContext.close().catch(() => {}); recordContext = null; }
  recordAnalyser = null;
}

function checkSilence() {
  if (!isRecording || !recordAnalyser) return;
  const data = new Uint8Array(recordAnalyser.frequencyBinCount);
  recordAnalyser.getByteFrequencyData(data);
  const avg = data.reduce((a, b) => a + b, 0) / data.length;
  if (avg < 10) {
    silenceFrames++;
    if (silenceFrames >= 15) { finalizeRecording(); return; }
  } else silenceFrames = 0;
  silenceTimer = setTimeout(checkSilence, 100);
}

function setupSilenceDetection(stream) {
  try {
    recordContext = new AudioContext();
    const src = recordContext.createMediaStreamSource(stream);
    recordAnalyser = recordContext.createAnalyser();
    recordAnalyser.fftSize = 256;
    src.connect(recordAnalyser);
    silenceTimer = setTimeout(checkSilence, 100);
  } catch (e) { /* 静音检测失败不影响录音 */ }
}

function stopRecording() {
  if (isRecording && mediaRecorder && mediaRecorder.state !== 'inactive') mediaRecorder.stop();
}

async function startRecording() {
  if (isRecording) { stopRecording(); return; }
  if (!window.MediaRecorder) { setStatus('不支持录音', 'error'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    micStream = stream;
    audioChunks = [];
    const mime = supportedMime();
    mediaRecorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
    mediaRecorder.onstop = () => {
      resetRecordingUI();
      if (!audioChunks.length) { setStatus('未录到声音，再试一次'); return; }
      const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
      handleVoice(blob);
    };
    mediaRecorder.onerror = () => { resetRecordingUI(); setStatus('录音出错', 'error'); };
    mediaRecorder.start(200);
    isRecording = true;
    mainBtn.classList.add('listening');
    buddyEl.classList.add('listening');
    waveEl.classList.add('on');
    setStatus('正在聆听…');
    setupSilenceDetection(stream);
    drawWave();
  } catch (e) {
    const name = (e && e.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      setStatus('请允许 AI Copilot 使用麦克风', 'error');
    } else if (name === 'NotFoundError') {
      setStatus('未找到麦克风', 'error');
    } else setStatus('无法录音：' + ((e && e.message) || e), 'error');
  }
}

/* ---------------- 语音识别 → 交给主进程执行 ---------------- */

// 零配置：优先用现有 STT 配置；在线配置不完整时自动落到 macOS 本地离线听写
function sttConfigOf(cfg) {
  const c = cfg || {};
  if (c.sttProvider === 'local') return c;
  const onlineReady = c.sttEnabled && (
    c.sttProvider === 'minimax'
      ? !!c.minimaxKey
      : (!!c.sttKey && !!c.sttBaseUrl && !!c.sttModel)
  );
  if (onlineReady) return c;
  return Object.assign({}, c, { sttProvider: 'local', sttEnabled: true, sttLang: c.sttLang || 'zh-CN' });
}

async function handleVoice(blob) {
  setStatus('正在转写…');
  try {
    const base64 = await blobToWavBase16(blob, 16000);
    const cfg = await api.voiceConfigGet();
    const r = await api.voiceSTT({ audioBase64: base64, mime: 'audio/wav', config: sttConfigOf(cfg) });
    if (!r || !r.ok) throw new Error((r && r.error) || '语音识别失败');
    const text = String(r.text || '').trim();
    if (!text) { setStatus('没听清，再试一次'); return; }
    setStatus('已听到：' + text);
    setBusy(true);
    const result = await api.run(text);
    if (result && result.error && !result.stopped) setStatus(result.error, 'error');
    else if (result && result.ok && !isBusy) setStatus(result.text || '完成', 'done');
  } catch (e) {
    setBusy(false);
    setStatus('失败：' + ((e && e.message) || e), 'error');
  }
}

/* ---------------- 音频转 16kHz WAV（与主界面语音链路相同） ---------------- */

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
    try { srcCtx.close(); } catch (e) { /* ignore */ }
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
  const w32 = (v) => { view.setUint32(pos, v, true); pos += 4; };
  const w16 = (v) => { view.setUint16(pos, v, true); pos += 2; };
  w32(0x46464952); w32(length - 8); w32(0x45564157); w32(0x20746d66);
  w32(16); w16(1); w16(numOfChan); w32(buffer.sampleRate);
  w32(buffer.sampleRate * numOfChan * 2); w16(numOfChan * 2); w16(16);
  w32(0x61746164); w32(length - pos - 4);
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numOfChan; c++) {
      let sample = Math.max(-1, Math.min(1, channels[c][i]));
      sample = sample < 0 ? sample * 0x8000 : sample * 0x7FFF;
      view.setInt16(pos, sample | 0, true);
      pos += 2;
    }
  }
  const bytes = new Uint8Array(arr);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/* ---------------- 按钮 ---------------- */

mainBtn.addEventListener('click', () => {
  if (isRecording) { stopRecording(); return; }
  if (isBusy) {
    api.stop().catch(() => {});
    setBusy(false);
    setStatus('已停止');
    return;
  }
  startRecording();
});

closeBtn.addEventListener('click', () => { api.close().catch(() => {}); });
