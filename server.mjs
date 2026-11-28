import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ProxyAgent, request as requestUpstream } from 'undici';
import { createPasswordAccess } from './auth.mjs';

const port = Number(process.env.PORT || 4173);
const openaiKey = process.env.OPENAI_API_KEY?.trim();
const openaiProxyUrl = process.env.OPENAI_PROXY_URL?.trim();
const openaiBaseUrl = process.env.OPENAI_BASE_URL?.trim();
const openaiTtsUrl = process.env.OPENAI_TTS_URL?.trim();
const openaiGatewayConfigured = Boolean(openaiTtsUrl || openaiBaseUrl);
const openaiTunnelUrl = openaiGatewayConfigured ? '' : process.env.OPENAI_TTS_TUNNEL_URL?.trim();
const openaiModel = process.env.OPENAI_TTS_MODEL?.trim() || 'gpt-4o-mini-tts';
const publicOrigin = process.env.VOICE_PUBLIC_ORIGIN?.trim();
const voicePassword = process.env.VOICE_PASSWORD?.trim();
const tunnelPassword = process.env.OPENAI_TTS_TUNNEL_PASSWORD?.trim() || voicePassword;
const passwordAccess = voicePassword ? createPasswordAccess(voicePassword) : null;
const elevenlabsKey = process.env.ELEVENLABS_API_KEY?.trim();
const elevenlabsCustomVoice = process.env.ELEVENLABS_VOICE_ID?.trim();
const elevenlabsMandarinVoice = process.env.ELEVENLABS_MANDARIN_VOICE_ID?.trim();
const george = 'JBFqnCBsd6RMkjVDRZzb';

function openaiSpeechUrl() {
  const value = openaiTtsUrl || openaiBaseUrl;
  if (!value) return 'https://api.openai.com/v1/audio/speech';
  try {
    const address = new URL(value);
    if (!['https:', 'http:'].includes(address.protocol) || address.username || address.password || address.hash) {
      return null;
    }
    if (!openaiTtsUrl) {
      if (address.search) return null;
      const basePath = address.pathname.replace(/\/+$/, '');
      if (!basePath.endsWith('/audio/speech')) {
        address.pathname = (basePath || '/v1') + '/audio/speech';
      } else {
        address.pathname = basePath;
      }
    }
    return address.href;
  } catch {
    return null;
  }
}

const openaiEndpoint = openaiSpeechUrl();
const publicAddress = publicOrigin ? new URL(publicOrigin) : null;
if (publicAddress && (publicAddress.protocol !== 'https:' || publicOrigin !== publicAddress.origin)) {
  throw new Error('VOICE_PUBLIC_ORIGIN 必须是完整的 HTTPS 来源（不含路径或末尾斜杠）。');
}

const tunnelAddress = openaiTunnelUrl ? new URL(openaiTunnelUrl) : null;
if (tunnelAddress && (
  tunnelAddress.protocol !== 'http:' || tunnelAddress.hostname !== '127.0.0.1' ||
  !tunnelAddress.port || Number(tunnelAddress.port) === port ||
  tunnelAddress.pathname !== '/api/speech' ||
  tunnelAddress.username || tunnelAddress.password || tunnelAddress.search || tunnelAddress.hash
)) {
  throw new Error('OPENAI_TTS_TUNNEL_URL 必须指向另一个本机端口上的 /api/speech。');
}

let openaiProxy;
if (!tunnelAddress && openaiProxyUrl) {
  try {
    const address = new URL(openaiProxyUrl);
    if (['http:', 'https:'].includes(address.protocol)) openaiProxy = new ProxyAgent(address.href);
  } catch {
    // The OpenAI endpoint reports invalid configuration without exposing the proxy address.
  }
}

const legacyOpenaiVoices = ['alloy', 'echo', 'fable', 'onyx', 'nova', 'shimmer'];
const miniTts = /^gpt-4o-mini-tts(?:-|$)/.test(openaiModel);
const supportedOpenaiVoices = tunnelAddress || miniTts
  ? ['marin', 'cedar', 'coral', 'nova']
  : legacyOpenaiVoices;
const openaiDefaultVoice = (tunnelAddress ? '' : process.env.OPENAI_TTS_VOICE?.trim()) || supportedOpenaiVoices[0];

const providers = new Map([
  ['openai', {
    name: 'OpenAI',
    key: openaiKey,
    available: Boolean(tunnelAddress || openaiKey),
    keyName: 'OPENAI_API_KEY',
    defaultVoice: openaiDefaultVoice,
    voices: new Set([openaiDefaultVoice, ...supportedOpenaiVoices]),
    speedRange: [0.5, 1.5],
    dispatcher: openaiProxy,
    request(key, text, voice, speed) {
      if (tunnelAddress) {
        const authorization = { Host: '127.0.0.1:4173' };
        if (tunnelPassword) {
          authorization.Authorization = 'Basic ' + Buffer.from('voice:' + tunnelPassword).toString('base64');
        }
        return {
          url: tunnelAddress.href,
          authorization,
          payload: { engine: 'openai', text, voice, speed },
        };
      }
      if (openaiProxyUrl && !openaiProxy) {
        return { configurationError: 'OPENAI_PROXY_URL 必须是有效的 HTTP 或 HTTPS 代理地址。' };
      }
      if (!openaiEndpoint) {
        return { configurationError: '请检查 OPENAI_TTS_URL 或 OPENAI_BASE_URL 是否为有效的接口地址。' };
      }
      return {
        url: openaiEndpoint,
        authorization: { Authorization: 'Bearer ' + key },
        payload: { model: openaiModel, input: text, voice, speed, response_format: 'mp3' },
      };
    },
  }],
  ['elevenlabs', {
    name: 'ElevenLabs',
    key: elevenlabsKey,
    available: Boolean(elevenlabsKey),
    keyName: 'ELEVENLABS_API_KEY',
    defaultVoice: 'default',
    voices: new Set(['default', 'george']),
    speedRange: [0.7, 1.2],
    request(key, text, voice, speed) {
      const useMandarinVoice = /\p{Script=Han}/u.test(text);
      const selectedVoice = voice === 'default' ? elevenlabsCustomVoice || george : george;
      const voiceId = useMandarinVoice ? elevenlabsMandarinVoice : selectedVoice;
      if (!voiceId) return { configurationError: '请配置 ELEVENLABS_MANDARIN_VOICE_ID 并重启服务。' };
      const payload = { model_id: 'eleven_v4', text };
      if (useMandarinVoice) {
        payload.voice_settings = { stability: 0.68, similarity_boost: 0.8, clone_strength: 0.5 };
      }
      return {
        url: 'https://api.elevenlabs.io/v1/text-to-speech/' + encodeURIComponent(voiceId) + '/stream?output_format=mp3_44100_128',
        authorization: { 'xi-api-key': key },
        payload,
        outputSpeed: speed,
      };
    },
  }],
]);
const maxTextLength = 2000;
const maxBodyLength = 32 * 1024;
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/theme.js', ['theme.js', 'text/javascript; charset=utf-8']],
  ['/favicon.ico', ['favicon.ico', 'image/x-icon']],
  ['/favicon-16.png', ['favicon-16.png', 'image/png']],
  ['/favicon-32.png', ['favicon-32.png', 'image/png']],
  ['/logo.png', ['logo.png', 'image/png']],
  ['/character-lineup.webp', ['character-lineup.webp', 'image/webp']],
]);
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
const audioHeaders = {
  ...headers,
  'Content-Type': 'audio/mpeg',
  'Content-Disposition': 'inline; filename="speech.mp3"',
  'X-Audio-Source': 'AI-generated',
};

function json(response, status, data) {
  response.writeHead(status, { ...headers, 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function fail(response, status, message) {
  json(response, status, { error: message });
}

function matchesLocalOrigin(request) {
  if (!request.headers.origin) return true;
  if (publicAddress && request.headers.host?.toLowerCase() === publicAddress.host) {
    return request.headers.origin === publicAddress.origin;
  }
  return request.headers.origin === 'http://' + request.headers.host;
}

function adjustMp3Speed(mp3, speed, signal) {
  return new Promise((resolve, reject) => {
    const encoder = execFile('ffmpeg', [
      '-v', 'error', '-i', 'pipe:0', '-af', 'atempo=' + speed,
      '-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3', 'pipe:1',
    ], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, signal }, (error, output) => {
      if (error) reject(error);
      else resolve(output);
    });
    encoder.stdin.on('error', () => {}); // The process callback reports early exits and closed pipes.
    encoder.stdin.end(mp3);
  });
}

async function readBody(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBodyLength) {
      request.resume();
      return null;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}

async function renderLogin(request, response, status = 200, error = '') {
  const source = await readFile(new URL('./public/login.html', import.meta.url), 'utf8');
  const html = error ? source.replace('<!-- login-error -->', '<p class="login-error" role="alert">' + error + '</p>') : source;
  response.writeHead(status, {
    ...headers,
    'Content-Type': 'text/html; charset=utf-8',
    'Referrer-Policy': 'same-origin',
  });
  response.end(request.method === 'HEAD' ? undefined : html);
}

async function login(request, response, search, secure) {
  if (!matchesLocalOrigin(request)) return fail(response, 403, '请从本站登录。');
  if (!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    return fail(response, 415, '请使用网页上的登录表单。');
  }
  const body = await readBody(request);
  if (body === null) return fail(response, 413, '请求内容过大。');

  const result = passwordAccess.checkPassword(new URLSearchParams(body).get('password'));
  if (result === 'limited') {
    response.setHeader('Retry-After', '60');
    return renderLogin(request, response, 429, '登录尝试过多，请稍后重试。');
  }
  if (result !== 'valid') return renderLogin(request, response, 401, '密码不正确。');

  response.writeHead(303, {
    ...headers,
    Location: '/' + search,
    'Set-Cookie': passwordAccess.sessionCookie(secure),
  });
  response.end();
}

async function speech(request, response) {
  if (!matchesLocalOrigin(request)) return fail(response, 403, '请从本站调用语音接口。');
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    return fail(response, 415, '请发送 application/json 请求。');
  }
  const body = await readBody(request);
  if (body === null) return fail(response, 413, '请求内容过大。');
  let data;
  try {
    data = JSON.parse(body);
  } catch {
    return fail(response, 400, '请发送有效的 JSON 请求。');
  }

  const { text, engine = 'openai', speed = 1 } = data ?? {};
  if (typeof text !== 'string' || !text.trim()) {
    return fail(response, 400, 'text 必须是非空文字。');
  }
  if (text.length > maxTextLength) return fail(response, 400, 'text 最多可包含 2,000 个字符。');
  const provider = providers.get(engine);
  if (!provider) return fail(response, 400, 'engine 可选 openai 或 elevenlabs。');
  const { voice = provider.defaultVoice } = data;
  if (!provider.voices.has(voice)) return fail(response, 400, 'voice 可选 ' + [...provider.voices].join('、') + '。');
  const [minSpeed, maxSpeed] = provider.speedRange;
  if (!Number.isFinite(speed) || speed < minSpeed || speed > maxSpeed) {
    return fail(response, 400, 'speed 必须是 ' + minSpeed + ' 至 ' + maxSpeed + ' 之间的数字。');
  }
  if (!provider.available) return fail(response, 503, '请配置 ' + provider.keyName + ' 并重启服务。');

  const disconnected = new AbortController();
  response.once('close', () => disconnected.abort());
  const timeout = AbortSignal.timeout(60_000);
  const signal = AbortSignal.any([disconnected.signal, timeout]);
  try {
    const { url, authorization, payload, outputSpeed = 1, configurationError } = provider.request(provider.key, text.trim(), voice, speed);
    if (configurationError) return fail(response, 503, configurationError);
    const options = {
      method: 'POST',
      headers: {
        ...authorization,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    };
    const viaTunnel = engine === 'openai' && tunnelAddress;
    let result;
    if (viaTunnel) {
      // Use the HTTP client so the Mac receives the original local Host header.
      const upstream = await requestUpstream(url, options);
      result = new Response(Readable.toWeb(upstream.body), {
        status: upstream.statusCode,
        headers: { 'Content-Type': upstream.headers['content-type'] || '' },
      });
    } else {
      result = await fetch(url, { ...options, dispatcher: provider.dispatcher, redirect: 'error' });
    }

    if (!result.ok) {
      const error = await result.json().catch(() => null);
      if (viaTunnel) {
        if (result.status === 429) return fail(response, 429, 'Mac mini 语音服务额度不足或请求过于频繁。');
        if (result.status === 504) return fail(response, 504, 'Mac mini 语音服务响应超时。');
        return fail(response, 502, 'Mac mini 语音服务返回错误，请检查 Mac 上的拾声。');
      }
      const reason = error?.error?.code || error?.detail?.status;
      if (['insufficient_quota', 'credit_balance_exhausted', 'quota_exceeded'].includes(reason)) {
        return fail(response, 429, provider.name + ' 的可用额度不足。');
      }
      if (reason === 'unsupported_country_region_territory') {
        return fail(response, 403, provider.name + ' API 在当前网络出口不可用。');
      }
      if (result.status === 401 || result.status === 403) {
        return fail(response, 502, '请检查 ' + provider.name + ' API Key 和项目权限。');
      }
      if (result.status === 429) {
        return fail(response, 429, provider.name + ' 请求过于频繁，请稍后重试。');
      }
      if (engine === 'openai' && openaiGatewayConfigured && result.status === 404) {
        return fail(response, 422, '网关找不到该语音接口或模型，请检查 TTS 路径和模型 ID。');
      }
      if ([400, 404, 422].includes(result.status)) {
        return fail(response, 422, provider.name + ' 无法生成语音，请检查音色、模型权限或文本长度。');
      }
      return fail(response, 502, provider.name + ' 语音服务暂时不可用。');
    }

    if (!result.body || !result.headers.get('content-type')?.startsWith('audio/')) {
      await result.body?.cancel();
      return fail(response, 502, provider.name + ' 未返回有效的音频。');
    }

    if (outputSpeed !== 1) {
      const input = Buffer.from(await result.arrayBuffer());
      const output = await adjustMp3Speed(input, outputSpeed, signal);
      response.writeHead(200, { ...audioHeaders, 'Content-Length': output.length });
      return response.end(output);
    }

    response.writeHead(200, audioHeaders);
    await pipeline(Readable.fromWeb(result.body), response);
  } catch (error) {
    if (disconnected.signal.aborted || response.destroyed) return;
    if (response.headersSent) return response.destroy();
    if (timeout.aborted) return fail(response, 504, provider.name + ' 响应超时，请重试。');
    if (engine === 'openai' && tunnelAddress) return fail(response, 502, '无法连接 Mac mini 语音服务，请检查 EasyTier 和 SSH 隧道。');
    if (error.code === 'ENOENT') return fail(response, 503, '调整 ElevenLabs 语速需要安装 FFmpeg。');
    if (provider.dispatcher) return fail(response, 502, '通过代理连接 OpenAI 失败。请检查本机代理是否正在运行。');
    fail(response, 502, '连接 ' + provider.name + ' 语音服务失败。');
  }
}

const server = createServer(async (request, response) => {
  try {
    const boundPort = server.address().port;
    const host = request.headers.host?.toLowerCase();
    if (!host || (host !== '127.0.0.1:' + boundPort && host !== 'localhost:' + boundPort && host !== publicAddress?.host)) {
      return fail(response, 403, '请使用配置的站点地址访问。');
    }
    const secure = host === publicAddress?.host;
    if (secure && !passwordAccess) return fail(response, 503, '请配置 VOICE_PASSWORD 并重启服务。');
    const { pathname, search } = new URL(request.url, 'http://127.0.0.1');
    if (passwordAccess && pathname === '/') {
      if (request.method === 'POST') return await login(request, response, search, secure);
      if (['GET', 'HEAD'].includes(request.method) && !passwordAccess.hasSession(request.headers.cookie)) {
        return await renderLogin(request, response);
      }
    }
    if (passwordAccess && ['/api/config', '/api/speech'].includes(pathname)
        && !passwordAccess.hasSession(request.headers.cookie)) {
      const result = passwordAccess.checkApiCredentials(request.headers.authorization);
      if (result === 'limited') {
        response.setHeader('Retry-After', '60');
        return fail(response, 429, '登录尝试过多，请稍后重试。');
      }
      if (result !== 'valid') return fail(response, 401, '请登录拾声后再使用语音接口。');
    }
    if (pathname === '/api/config' && request.method === 'GET') {
      return json(response, 200, {
        openaiAvailable: providers.get('openai').available,
        openaiVoices: Array.from(providers.get('openai').voices),
        elevenlabsAvailable: Boolean(elevenlabsKey),
        elevenlabsCustomVoice: Boolean(elevenlabsCustomVoice),
        elevenlabsMandarinAvailable: Boolean(elevenlabsMandarinVoice),
      });
    }
    if (pathname === '/api/speech') {
      if (request.method === 'POST') return await speech(request, response);
      response.setHeader('Allow', 'POST');
      return fail(response, 405, '请使用 POST 调用语音接口。');
    }
    const file = files.get(pathname);
    if (file && ['GET', 'HEAD'].includes(request.method)) {
      const [filename, contentType] = file;
      const bytes = await readFile(new URL('./public/' + filename, import.meta.url));
      response.writeHead(200, { ...headers, 'Content-Type': contentType });
      return response.end(request.method === 'HEAD' ? undefined : bytes);
    }
    fail(response, 404, '页面不存在。');
  } catch {
    if (!response.destroyed && !response.headersSent) fail(response, 500, '服务暂时不可用。');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log('拾声 http://127.0.0.1:' + server.address().port);
});
