# 拾声

在网页上朗读中文或英文，可调语速、暂停、继续和停止。浏览器语音可直接使用。配置 OpenAI 或 ElevenLabs 后，还可生成并下载 MP3。页面支持跟随系统、浅色和深色。

## 本地启动

使用 Node.js 22.13 或以上版本。

```sh
npm install
npm start
```

打开 [拾声](http://127.0.0.1:4173)。粘贴文字并点击「开始朗读」，也可使用 `⌘/Ctrl + Enter`。展开「引擎设置」即可切换引擎、声音和语速。浏览器语音的音色取决于设备。

## 网站访问密码

在本机 `.env` 设置 `VOICE_PASSWORD` 并重启服务。登录后，浏览器会保留有效期为 90 天的登录 Cookie。修改密码并重启会让旧会话失效。设置了 `VOICE_PUBLIC_ORIGIN` 的站点需要配置密码才能通过公开域名访问。

程序调用语音接口时，可以使用 HTTP Basic 验证，用户名为 `voice`，密码为 `VOICE_PASSWORD`。例如在终端为该变量赋值后，可以给下面的 `curl` 命令加上 `-u "voice:$VOICE_PASSWORD"`。

## 配置云端引擎

本机的 `.env` 文件只供服务端读取，已加入 Git 忽略清单。若文件不存在，复制 `.env.example` 为 `.env`。填入下方任意一项后重启服务，页面会启用对应引擎。

| 引擎 | 本机配置 | 默认模型 |
| --- | --- | --- |
| OpenAI | `OPENAI_API_KEY` | `gpt-4o-mini-tts` |
| ElevenLabs | `ELEVENLABS_API_KEY` | `eleven_v4` |

- OpenAI Key 在 [API 平台](https://platform.openai.com/api-keys) 创建。API 项目需要 [可用额度](https://platform.openai.com/settings/organization/billing/overview)。[语音合成文档](https://developers.openai.com/api/docs/guides/text-to-speech)
- ElevenLabs Key 在 [ElevenLabs 控制台](https://elevenlabs.io/app/developers/api-keys) 创建，需要 Text to Speech 权限。默认音色为 George。也可在 `.env` 中配置有权使用的 `ELEVENLABS_VOICE_ID`，随后在网页选择「项目默认音色」。[ElevenLabs 快速入门](https://elevenlabs.io/docs/eleven-api/quickstart)

OpenAI 直连超时时，可在 `.env` 设置 `OPENAI_PROXY_URL=http://127.0.0.1:7890`，将地址替换为本机已启用的 HTTP 或 HTTPS 代理，再重启服务。该配置只用于 OpenAI 请求。

### 通过 OpenAI 兼容网关生成语音

如果网关提供兼容 OpenAI Speech API 的语音接口，在服务器的 `.env` 配置下列变量并重启。

```dotenv
OPENAI_BASE_URL=https://api.example.com/v1
OPENAI_API_KEY=网关签发的Key
OPENAI_TTS_MODEL=gpt-4o-mini-tts
```

将地址和模型换成网关实际提供的值。Base URL 会补上 `/audio/speech`。如果网关提供了其他语音路径，填写完整的 `OPENAI_TTS_URL`。可通过 `OPENAI_TTS_VOICE` 指定默认音色。网关地址优先于 `OPENAI_TTS_TUNNEL_URL`。

拾声向语音接口发送 OpenAI Speech API 格式的 JSON，包括 `model`、`input`、`voice`、`speed` 和 `response_format: "mp3"`。网关需要支持该请求并返回音频。如果只能访问聊天或模型列表，需要在网关侧确认可用的语音路由。[OpenAI Speech API](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create)

使用云端引擎时，文本会发送给所选服务。页面标注生成的语音由 AI 合成。

使用 ElevenLabs 朗读含汉字的文本时，网页和接口会自动使用 `ELEVENLABS_MANDARIN_VOICE_ID`。请选择支持 Eleven v4、标注为标准普通话（Standard Mandarin）的音色。语言由 ElevenLabs 根据文本识别，适用于中英混排文本。[语言与口音](https://elevenlabs.io/docs/help-center/product/core-capabilities/text-to-speech/how-do-i-select-the-language-and-accent)

## 服务器通过 EasyTier 使用 Mac mini 的 OpenAI 语音

在 Mac mini 上保持拾声运行在 `127.0.0.1:4173`，由 Mac 上的 `.env` 提供 OpenAI 密钥。服务器加入同一个 EasyTier 网络后，先确认能登录 Mac，再在**服务器**上建立隧道。首次连接时请核对 Mac 的 SSH 主机指纹。

```sh
ssh -N -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 \
  -L 127.0.0.1:14173:127.0.0.1:4173 mac-user@mac-easytier.example.com
```

在**服务器**上的拾声 `.env` 设置：

```dotenv
OPENAI_TTS_TUNNEL_URL=http://127.0.0.1:14173/api/speech
VOICE_PUBLIC_ORIGIN=https://voice.example.com
```

将 `VOICE_PUBLIC_ORIGIN` 改成实际访问网站的 HTTPS 来源，并在服务器配置 `VOICE_PASSWORD`。反向代理应保留访问域名的 `Host`，并转发到服务器本机的拾声端口（默认 `127.0.0.1:4173`）。如果 Mac 上启用了访问密码且与服务器的密码不同，在服务器的 `.env` 额外设置 `OPENAI_TTS_TUNNEL_PASSWORD` 为 Mac 的访问密码。

设置隧道地址后，服务器版只把文字、音色和语速发送给 Mac 上的拾声，OpenAI 密钥留在 Mac。隧道断开时网页会报告连接失败。长期运行时，在服务器上把 SSH 命令交由进程管理器保持连接。

## 传入文字

打开 [带文字的示例链接](http://127.0.0.1:4173/?text=%E4%BD%A0%E5%A5%BD%EF%BC%8C%E6%AC%A2%E8%BF%8E%E4%BD%BF%E7%94%A8%E6%8B%BE%E5%A3%B0) 后点击播放。通过代码构造链接时，用 `encodeURIComponent(text)` 编码。可用 `engine=elevenlabs`、`engine=openai` 或 `engine=browser` 预选引擎。文本上限为 2,000 个 UTF-16 代码单元。

配置任意云端引擎后，程序也可直接获取 MP3。

```sh
curl --fail-with-body http://127.0.0.1:4173/api/speech \
  -H 'Content-Type: application/json' \
  -d '{"text":"你好，欢迎使用拾声。","engine":"elevenlabs","speed":1}' \
  --output speech.mp3
```

- `engine` 可选 `openai` 或 `elevenlabs`，省略时使用 `openai`。
- OpenAI 支持 `marin`、`cedar`、`coral`、`nova`，默认 `marin`。取值范围为 `0.5–1.5`。
- ElevenLabs 中，含汉字的文本使用配置的标准普通话音色。其他文本支持 `george` 和 `default`，其中 `default` 使用配置的项目音色，留空时使用 George。语速范围为 `0.7–1.2`。语速偏离 `1.0×` 时，服务用 FFmpeg 对生成的 MP3 做保音高变速。
- `speed` 默认 `1`。成功响应为 `audio/mpeg`，错误为带 `error` 字段的 JSON。调用方播放音频时应告知听众语音由 AI 生成。
