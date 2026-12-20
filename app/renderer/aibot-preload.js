// Sky Fantasy 悬浮胶囊专用 preload：只暴露本模块需要的几个通道
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('aibot', {
  // 直接复用 AI Copilot 现有语音功能，不再单独配置
  voiceConfigGet: () => ipcRenderer.invoke('ai-voice-config-get'),
  voiceSTT: (payload) => ipcRenderer.invoke('ai-voice-stt', payload),
  status: () => ipcRenderer.invoke('aibot-status'),
  run: (text) => ipcRenderer.invoke('aibot-run', text),
  stop: () => ipcRenderer.invoke('aibot-stop'),
  close: () => ipcRenderer.invoke('aibot-close'),
  onState: (cb) => ipcRenderer.on('aibot-state', (_e, s) => cb(s)),
});
