const $ = (id) => document.getElementById(id);
const form = $('reader');
const text = $('text');
const engine = $('engine');
const voice = $('voice');
const speed = $('speed');
const play = $('play');
const stop = $('stop');
const audio = $('audio');
const download = $('download');
const synth = window.speechSynthesis;
const browserLanguages = [['auto', '自动识别'], ['zh-CN', '普通话'], ['en-US', '英语']];
const openaiVoices = [['marin', 'Marin'], ['cedar', 'Cedar'], ['coral', 'Coral'], ['nova', 'Nova']];
const busy = new Set(['loading', 'starting', 'playing', 'paused']);
const cloudEngines = { openai: 'OpenAI', elevenlabs: 'ElevenLabs' };
const query = new URLSearchParams(window.location.search);
const incoming = query.get('text');
const enginePreference = 'voice-engine';

let run;
let configuration = {};
let checkingConfiguration = true;
let textRevision = 0;

function setStatus(state, title, detail = '') {
  if (run) run.state = state;
  document.body.dataset.playing = String(state === 'playing');
  document.body.dataset.error = String(state === 'error');
  $('status').textContent = title;
  const statusDetail = $('status-detail');
  statusDetail.textContent = detail;
  statusDetail.hidden = !detail;
  $('play-label').textContent = ({
    loading: '生成中…', starting: '正在启动…', playing: '暂停', paused: '继续朗读',
    ready: '播放音频', done: '再次朗读',
  })[state] || '开始朗读';
  play.disabled = !text.value.trim() || state === 'loading' || state === 'starting';
  stop.hidden = !busy.has(state);
}

function formatMode() {
  if (usesMandarinVoice()) return 'ElevenLabs · 标准普通话 · AI 生成';
  return engine.value === 'browser' ? '' : 'AI 生成语音 · 可下载 MP3';
}

function reset(title = '准备就绪') {
  const previous = run;
  run = undefined;
  if (previous?.controller) previous.controller.abort();
  if (previous?.engine === 'browser') synth?.cancel();
  if (previous?.url) {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    URL.revokeObjectURL(previous.url);
    download.removeAttribute('href');
    download.hidden = true;
  }
  setStatus('idle', title, formatMode());
}

function updateText() {
  $('count').textContent = text.value.length.toLocaleString('zh-CN');
  refreshVoiceChoices();
  refreshNote();
  reset();
}

function limitText(value) {
  return value.slice(0, text.maxLength).replace(/[\uD800-\uDBFF]$/, '');
}

async function pasteClipboard(automatic = false) {
  if (automatic && (textRevision || text.value)) return;
  const revision = automatic ? textRevision : ++textRevision;
  let content;
  try {
    content = await navigator.clipboard?.readText();
  } catch {
    // The browser may require an explicit paste gesture or permission.
  }

  if (revision !== textRevision) return;
  if (!content?.trim()) {
    if (!automatic) {
      text.focus();
      if (!run) {
        const message = content === undefined ? '请在文本框中手动粘贴。' : '剪贴板里没有文字。';
        setStatus('idle', '等待输入', message);
      }
    }
    return;
  }

  text.value = limitText(content);
  updateText();
  if (!automatic) text.focus();
}

function usesMandarinVoice() {
  return engine.value === 'elevenlabs' && /\p{Script=Han}/u.test(text.value);
}

function refreshNote() {
  const note = $('engine-note');
  const unavailable = Object.entries(cloudEngines)
    .filter(([name]) => !configuration[name + 'Available'])
    .map(([, label]) => label);
  if (engine.value === 'elevenlabs') {
    note.textContent = usesMandarinVoice() && !configuration.elevenlabsMandarinAvailable
      ? '请在服务端配置标准普通话音色。'
      : '文字将发送给 ElevenLabs 生成语音。';
  } else if (engine.value !== 'browser') {
    note.textContent = '这段文字将发送给 ' + cloudEngines[engine.value] + ' 生成语音。';
  } else if (checkingConfiguration) {
    note.textContent = '正在检查云端引擎配置…';
  } else {
    note.textContent = unavailable.length ? '配置 API Key 后可启用 ' + unavailable.join('、') + '。' : '';
  }
  note.hidden = !note.textContent;
}

function refreshVoiceChoices() {
  const useMandarin = usesMandarinVoice();
  const mode = useMandarin ? 'mandarin' : engine.value;
  if (voice.dataset.mode === mode) return;
  voice.dataset.mode = mode;
  voice.disabled = useMandarin;
  const elevenlabsVoices = [['george', 'George']];
  if (configuration.elevenlabsCustomVoice) elevenlabsVoices.unshift(['default', '项目默认音色']);
  const choices = {
    browser: browserLanguages,
    openai: configuration.openaiVoices?.map(name => [name, name[0].toUpperCase() + name.slice(1)]) || openaiVoices,
    elevenlabs: elevenlabsVoices,
    mandarin: [['default', '标准普通话 · Eleven v4']],
  };
  $('voice-label').textContent = engine.value === 'browser' ? '朗读语言' : '声音';
  voice.replaceChildren(...choices[mode].map(([value, label]) => new Option(label, value)));
}

function updateEngine() {
  const isElevenLabs = engine.value === 'elevenlabs';
  $('settings-caption').textContent = engine.selectedOptions[0].textContent;
  refreshVoiceChoices();
  const rate = Number(speed.value);
  speed.min = isElevenLabs ? '0.7' : '0.5';
  speed.max = isElevenLabs ? '1.2' : '1.5';
  speed.value = String(rate);
  updateSpeed();
  refreshNote();
  reset();
}

function updateSpeed() {
  $('speed-value').textContent = Number(speed.value).toFixed(1) + '×';
}

function splitForSpeech(input, language) {
  const sentences = new Intl.Segmenter(language, { granularity: 'sentence' }).segment(input);
  const chunks = [];
  for (const { segment } of sentences) {
    const words = segment.match(/\S+\s*|\s+/gu) || [];
    let chunk = '';
    for (const word of words) {
      if (chunk && chunk.length + word.length > 140) {
        chunks.push(chunk.trim());
        chunk = '';
      }
      if (word.length > 140) {
        const graphemes = new Intl.Segmenter(language).segment(word);
        for (const { segment: grapheme } of graphemes) {
          if (chunk && chunk.length + grapheme.length > 140) {
            chunks.push(chunk.trim());
            chunk = '';
          }
          chunk += grapheme;
        }
      } else {
        chunk += word;
      }
    }
    if (chunk.trim()) chunks.push(chunk.trim());
  }
  return chunks.filter(Boolean);
}

function startBrowser(current, input) {
  if (!synth || !window.SpeechSynthesisUtterance) {
    setStatus('error', '此浏览器无法朗读', '请使用支持语音合成的浏览器，或选择云端引擎。');
    return;
  }

  const language = voice.value === 'auto'
    ? (/\p{Script=Han}/u.test(input) ? 'zh-CN' : 'en-US')
    : voice.value;
  const languagePrefix = language.split('-')[0];
  const voices = synth.getVoices();
  const locale = (item) => item.lang.replaceAll('_', '-').toLowerCase();
  const match = (item) => locale(item).split('-')[0] === languagePrefix;
  const selected = voices.find((item) => locale(item) === language.toLowerCase() && item.localService)
    || voices.find((item) => locale(item) === language.toLowerCase())
    || voices.find(match);
  const chunks = splitForSpeech(input, language);
  const rate = Number(speed.value);

  function speak(index) {
    if (run !== current) return;
    if (index === chunks.length) {
      setStatus('done', '朗读完成', formatMode());
      return;
    }
    const utterance = new SpeechSynthesisUtterance(chunks[index]);
    current.utterance = utterance;
    utterance.lang = language;
    utterance.rate = rate;
    if (selected) utterance.voice = selected;
    utterance.onstart = () => {
      if (run === current) setStatus('playing', '正在朗读', formatMode());
    };
    utterance.onend = () => speak(index + 1);
    utterance.onerror = () => {
      if (run === current) setStatus('error', '浏览器朗读失败', '请检查设备的语音设置，或选择云端引擎。');
    };
    synth.speak(utterance);
  }

  synth.resume();
  speak(0);
}

async function playAudio(current) {
  if (audio.ended) audio.currentTime = 0;
  try {
    await audio.play();
    if (run === current) setStatus('playing', '正在朗读', formatMode());
  } catch (error) {
    if (run !== current) return;
    if (error.name === 'NotAllowedError') {
      setStatus('ready', '音频已生成', '点击播放按钮收听。AI 生成语音。');
      return;
    }
    setStatus('error', '音频播放失败', '可下载 MP3 后播放，或重试。');
  }
}

async function startCloudSpeech(current, input) {
  const controller = new AbortController();
  current.controller = controller;
  setStatus('loading', '正在生成语音', formatMode());
  try {
    const response = await fetch('/api/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: current.engine, text: input, voice: voice.value, speed: Number(speed.value) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || '请求失败，请稍后重试。');
    }
    const blob = await response.blob();
    if (run !== current) return;
    current.url = URL.createObjectURL(blob);
    audio.src = current.url;
    download.href = current.url;
    download.hidden = false;
    await playAudio(current);
  } catch (error) {
    if (run === current) setStatus('error', '生成语音失败', error.message);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = text.value.trim();
  if (!input || play.disabled) return;

  if (run?.state === 'playing') {
    if (run.engine === 'browser') synth.pause();
    else audio.pause();
    setStatus('paused', '已暂停', formatMode());
  } else if (run?.url) {
    void playAudio(run);
  } else if (run?.state === 'paused') {
    synth.resume();
    setStatus('playing', '正在朗读', formatMode());
  } else {
    run = { engine: engine.value };
    if (run.engine === 'browser') {
      setStatus('starting', '正在启动朗读', formatMode());
      startBrowser(run, input);
    } else {
      void startCloudSpeech(run, input);
    }
  }
});

audio.addEventListener('ended', () => {
  if (run?.url) setStatus('done', '朗读完成', formatMode());
});
stop.addEventListener('click', () => reset('已停止'));
text.addEventListener('input', () => {
  textRevision++;
  updateText();
});
engine.addEventListener('change', () => {
  try {
    localStorage.setItem(enginePreference, engine.value);
  } catch {
    // Engine selection still works in this tab when browser storage is unavailable.
  }
  updateEngine();
});
voice.addEventListener('change', () => reset());
speed.addEventListener('input', () => {
  updateSpeed();
  reset();
});
$('clear').addEventListener('click', () => {
  textRevision++;
  text.value = '';
  updateText();
  text.focus();
});
text.addEventListener('dblclick', (event) => {
  if (event.button === 0 && !text.value) void pasteClipboard();
});
document.addEventListener('keydown', (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
    event.preventDefault();
    if (!event.repeat && !play.disabled) form.requestSubmit();
  }
});
window.addEventListener('pagehide', () => reset());

if (incoming !== null) text.value = limitText(incoming);
updateEngine();
updateText();

if (incoming === null) {
  if (document.hasFocus()) {
    void pasteClipboard(true);
  } else {
    window.addEventListener('focus', () => void pasteClipboard(true), { once: true });
  }
}

try {
  const config = await fetch('/api/config', { signal: AbortSignal.timeout(5000) });
  if (config.ok) configuration = await config.json();
} catch {
  configuration = {};
} finally {
  checkingConfiguration = false;
  for (const name of Object.keys(cloudEngines)) {
    $(name + '-option').disabled = !configuration[name + 'Available'];
  }
  let preferredEngine = query.get('engine');
  if (preferredEngine === null) {
    try {
      preferredEngine = localStorage.getItem(enginePreference);
    } catch {
      // The configured default remains available.
    }
  }
  if (!run && engine.value !== preferredEngine
      && Array.from(engine.options).some(option => !option.disabled && option.value === preferredEngine)) {
    engine.value = preferredEngine;
    updateEngine();
  } else {
    refreshNote();
  }
}
