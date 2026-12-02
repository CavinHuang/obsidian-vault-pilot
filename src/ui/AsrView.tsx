import { uiAction } from "../utils/uiAction";
import { ItemView, MarkdownView, normalizePath, Notice, WorkspaceLeaf } from "obsidian";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot, Root } from "react-dom/client";
import type VaultPilotPlugin from "../main";
import { WHISPER_PROVIDER_PRESETS } from "../settings/defaults";
import { AsrHistoryItem, WhisperPresetId } from "../settings/types";
import { formatDate, formatTime } from "../utils/dates";
import { ensureFolderExists, getUniqueFilePath, sanitizeFileName } from "../utils/paths";
import { Icon } from "./components/Icon";

export const VIEW_TYPE_ASR = "vault-pilot-asr";

const BAR_COUNT = 24;
const IDLE_BARS = Array.from({ length: BAR_COUNT }, () => 14);

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function countTranscriptWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fa5]/g) ?? []).length;
  const en = (text.match(/[a-zA-Z0-9_]+/g) ?? []).length;
  return cjk + en;
}

function hasWebSpeechSupport(): boolean {
  return Boolean(
    (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition
  );
}

function findTargetMarkdownView(plugin: VaultPilotPlugin): MarkdownView | null {
  const active = plugin.app.workspace.getActiveViewOfType(MarkdownView);
  if (active) return active;
  const activeFile = plugin.app.workspace.getActiveFile();
  const leaves = plugin.app.workspace.getLeavesOfType("markdown");
  if (activeFile) {
    const matched = leaves.find(
      (leaf) => leaf.view instanceof MarkdownView && leaf.view.file?.path === activeFile.path
    );
    if (matched?.view instanceof MarkdownView) return matched.view;
  }
  for (const leaf of leaves) {
    if (leaf.view instanceof MarkdownView) return leaf.view;
  }
  return null;
}

export interface AsrDeckProps {
  plugin: VaultPilotPlugin;
  variant: "view" | "floating";
  onCloseFloating?: () => void;
  onStartDrag?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export const AsrStudioDeck: React.FC<AsrDeckProps> = ({
  plugin,
  variant,
  onCloseFloating,
  onStartDrag,
}) => {
  const webSpeechAvailable = useMemo(() => hasWebSpeechSupport(), []);

  const [engine, setEngine] = useState<"web-speech" | "whisper-api">(
    plugin.settings.asr.engine
  );
  const [whisperPreset, setWhisperPreset] = useState<WhisperPresetId>(
    plugin.settings.asr.whisperPreset || "openai"
  );
  const [lang, setLang] = useState(plugin.settings.asr.language || "zh-CN");
  const [showConfig, setShowConfig] = useState(false);
  const [showHistory, setShowHistory] = useState(variant === "view");
  const [collapsed, setCollapsed] = useState(false);

  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [polishing, setPolishing] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [bars, setBars] = useState<number[]>(IDLE_BARS);
  const [isDragOver, setIsDragOver] = useState(false);

  const [transcript, setTranscript] = useState("");
  const [rawBackup, setRawBackup] = useState<string | null>(null);
  const [interim, setInterim] = useState("");
  const [history, setHistory] = useState<AsrHistoryItem[]>(() =>
    (plugin.settings.asr.recentHistory ?? []).slice(0, 10)
  );

  const recognitionRef = useRef<any>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const elapsedRef = useRef<number>(0);
  const pausedByUserRef = useRef<boolean>(false);
  const mountedRef = useRef(false);
  const startingRef = useRef(false);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const transcriptRef = useRef(transcript);
  useEffect(() => { transcriptRef.current = transcript; }, [transcript]);

  useEffect(() => {
    elapsedRef.current = elapsedSec;
  }, [elapsedSec]);

  const stopVisualizer = () => {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setBars(IDLE_BARS);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      transcribeAbortRef.current?.abort();
      transcribeAbortRef.current = null;
      // 关闭窗口只清理录音，不触发 onstop 上传；权限请求稍后完成时也会停止音轨。
      if (mediaRecRef.current) mediaRecRef.current.onstop = null;
      if (recognitionRef.current) {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
      }
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
        mediaRecRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      stopVisualizer();
    };
  }, []);

  // Live elapsed timer while recording and not paused
  useEffect(() => {
    if (!recording || paused) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [recording, paused]);

  // Smooth fallback visualizer for Web Speech API
  useEffect(() => {
    if (!recording || paused || engine !== "web-speech") {
      if (paused) setBars(IDLE_BARS);
      return;
    }
    let frame = 0;
    const id = window.setInterval(() => {
      frame += 1;
      setBars(
        Array.from({ length: BAR_COUNT }, (_, idx) => {
          const wave = Math.sin(frame * 0.42 + idx * 0.55) * 0.5 + 0.5;
          const centerBias = 1 - Math.abs(idx - (BAR_COUNT - 1) / 2) / (BAR_COUNT / 1.55);
          const jitter = ((frame * 19 + idx * 37) % 23) / 23;
          return Math.round(
            16 + (wave * 0.52 + jitter * 0.48) * Math.max(0.22, centerBias) * 78
          );
        })
      );
    }, 100);
    return () => {
      window.clearInterval(id);
      setBars(IDLE_BARS);
    };
  }, [recording, paused, engine]);

  const startLiveAudioVisualizer = (stream: MediaStream) => {
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      audioCtxRef.current = ctx;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (pausedByUserRef.current) {
          setBars(IDLE_BARS);
        } else {
          analyser.getByteFrequencyData(data);
          const next: number[] = [];
          for (let i = 0; i < BAR_COUNT; i++) {
            const bucket =
              data[Math.min(data.length - 1, Math.floor((i / BAR_COUNT) * (data.length * 0.8)))];
            next.push(Math.max(14, Math.min(96, Math.round((bucket / 255) * 92 + 12))));
          }
          setBars(next);
        }
        animFrameRef.current = window.requestAnimationFrame(tick);
      };
      animFrameRef.current = window.requestAnimationFrame(tick);
    } catch {
      // ignore if AudioContext unavailable
    }
  };

  const persistHistory = async (
    rawText: string,
    polishedText?: string,
    durationSec = elapsedRef.current
  ) => {
    const clean = rawText.trim();
    if (!clean) return;
    const item: AsrHistoryItem = {
      id: String(Date.now()),
      createdAt: `${formatDate()} ${formatTime()}`,
      durationSec,
      rawText: clean,
      polishedText,
      engine: plugin.settings.asr.engine,
    };
    const previous = plugin.settings.asr.recentHistory ?? [];
    const next = [item, ...previous.filter((h) => h.rawText !== clean)].slice(0, 10);
    plugin.settings.asr.recentHistory = next;
    try {
      await plugin.saveSettings();
      if (mountedRef.current && plugin.settings.asr.recentHistory === next) setHistory(next);
    } catch (err) {
      if (plugin.settings.asr.recentHistory === next) plugin.settings.asr.recentHistory = previous;
      throw err;
    }
  };

  const applyWhisperPreset = uiAction(async (presetId: WhisperPresetId) => {
    const preset = WHISPER_PROVIDER_PRESETS.find((p) => p.id === presetId);
    setWhisperPreset(presetId);
    setEngine("whisper-api");
    plugin.settings.asr.engine = "whisper-api";
    plugin.settings.asr.whisperPreset = presetId;
    if (preset) {
      plugin.settings.asr.whisperBaseUrl = preset.baseUrl;
      plugin.settings.asr.whisperModel = preset.defaultModel;
    }
    await plugin.saveSettings();
    if (preset) {
      new Notice(`已切换语音引擎：${preset.label} (${preset.defaultModel})`);
    }
  }, "操作失败，请重试并确认更改已保存");

  const transcribeBlobWithWhisper = async (blob: Blob, filename = "recording.webm") => {
    const cfg = plugin.settings.asr;
    const isLocal = cfg.whisperPreset === "local" || cfg.whisperBaseUrl.includes("127.0.0.1") || cfg.whisperBaseUrl.includes("localhost");
    const apiKey = cfg.whisperApiKey || plugin.settings.ai.openaiApiKey;
    const baseUrl = (cfg.whisperBaseUrl || plugin.settings.ai.openaiBaseUrl).replace(/\/+$/, "");
    if (!apiKey && !isLocal) {
      new Notice("请先在 VaultPilot 设置中配置 Whisper / OpenAI 兼容 API Key");
      return;
    }

    if (!mountedRef.current || transcribeAbortRef.current) return;
    const controller = new AbortController();
    transcribeAbortRef.current = controller;
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", blob, filename);
      form.append("model", cfg.whisperModel || "whisper-1");
      if (lang.startsWith("zh")) form.append("language", "zh");

      const headers: Record<string, string> = {};
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const res = await fetch(`${baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers,
        body: form,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data: unknown = await res.json();
      if (!data || typeof data !== "object" || !("text" in data) || typeof data.text !== "string") {
        throw new Error("语音服务返回了无效文本");
      }
      if (!mountedRef.current || transcribeAbortRef.current !== controller) return;
      const text = data.text.trim();
      if (text) {
        setRawBackup(null);
        setTranscript((prev) => (prev ? `${prev}\n${text}` : text));
        await persistHistory(text);
        new Notice("语音转写完成");
      }
    } catch {
      if (mountedRef.current && !controller.signal.aborted) new Notice("转写失败，请检查语音服务配置并重试");
    } finally {
      if (transcribeAbortRef.current === controller) {
        transcribeAbortRef.current = null;
        if (mountedRef.current) setBusy(false);
      }
    }
  };

  const startWebSpeech = () => {
    const SpeechRec =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      new Notice("当前 Electron 环境未内置 Web Speech，建议一键切换至 Whisper API");
      return false;
    }
    const rec = new SpeechRec();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (event: any) => {
      let finalStr = "";
      let interimStr = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalStr += piece;
        else interimStr += piece;
      }
      if (finalStr) {
        setRawBackup(null);
        setTranscript((prev) => (prev ? `${prev}${finalStr}` : finalStr));
      }
      setInterim(interimStr);
    };
    rec.onerror = (ev: any) => {
      if (!pausedByUserRef.current) {
        new Notice(`实时语音识别提示：${ev.error || "请检查麦克风权限"}`);
        setRecording(false);
        setPaused(false);
      }
    };
    rec.onend = () => {
      setInterim("");
      if (!pausedByUserRef.current) {
        setRecording(false);
        setPaused(false);
      }
    };
    recognitionRef.current = rec;
    rec.start();
    return true;
  };

  const startRecording = uiAction(async () => {
    if (startingRef.current || recording || busy) return;
    startingRef.current = true;
    try {
      pausedByUserRef.current = false;
      setPaused(false);
      setElapsedSec(0);

      if (engine === "web-speech") {
        if (startWebSpeech()) {
          setRecording(true);
        }
      } else {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (!mountedRef.current) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          mediaStreamRef.current = stream;
          startLiveAudioVisualizer(stream);
          const mr = new MediaRecorder(stream);
          const chunks: Blob[] = [];
          chunksRef.current = chunks;
          mr.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          mr.onstop = uiAction(async () => {
            stopVisualizer();
            stream.getTracks().forEach((t) => t.stop());
            if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
            if (!mountedRef.current) return;
            const blob = new Blob(chunks, { type: "audio/webm" });
            await transcribeBlobWithWhisper(blob, "mic-recording.webm");
          }, "录音处理失败，请重试");
          mediaRecRef.current = mr;
          mr.start();
          setRecording(true);
        } catch {
          mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
          mediaStreamRef.current = null;
          stopVisualizer();
          if (mountedRef.current) new Notice("无法访问麦克风，请检查权限后重试");
        }
      }
    } finally { startingRef.current = false; }
  }, "操作失败，请重试并确认更改已保存");

  const togglePause = () => {
    if (!recording) return;
    if (!paused) {
      pausedByUserRef.current = true;
      setPaused(true);
      if (engine === "web-speech") {
        try {
          recognitionRef.current?.stop();
        } catch {
          // ignore
        }
      } else if (mediaRecRef.current && mediaRecRef.current.state === "recording") {
        if (typeof mediaRecRef.current.pause === "function") {
          mediaRecRef.current.pause();
        }
      }
    } else {
      pausedByUserRef.current = false;
      setPaused(false);
      if (engine === "web-speech") {
        startWebSpeech();
      } else if (mediaRecRef.current && mediaRecRef.current.state === "paused") {
        if (typeof mediaRecRef.current.resume === "function") {
          mediaRecRef.current.resume();
        }
      }
    }
  };

  const stopRecording = () => {
    pausedByUserRef.current = false;
    setPaused(false);
    if (engine === "web-speech") {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      if (transcript.trim()) {
        uiAction(() => persistHistory(transcript), "保存语音历史失败，请重试")();
      }
    } else if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
      mediaRecRef.current.stop();
    }
    setRecording(false);
    setInterim("");
  };

  const handleUploadFile = uiAction(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await transcribeBlobWithWhisper(file, file.name);
    e.target.value = "";
  }, "操作失败，请重试并确认更改已保存");

  const handleDrop = uiAction(async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    if (busy) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await transcribeBlobWithWhisper(file, file.name);
  }, "操作失败，请重试并确认更改已保存");

  const polishInlineWithAI = uiAction(async () => {
    const clean = transcript.trim();
    if (!clean || polishing) return;
    setPolishing(true);
    try {
      const systemPrompt =
        "你是专业的语音转写润色编辑。请去除口语赘词（嗯、啊、那个、然后呢等）、修正标点与错别字，保留说话人原意与细节，整理为清晰、自然的 Markdown 文本。不要输出多余解释，直接返回整理后的正文。";
      const polished = await plugin.aiProvider.complete(systemPrompt, clean);
      if (!mountedRef.current) return;
      if (transcriptRef.current !== transcript) {
        new Notice("转写文本已更新，请重新整理当前文本");
        return;
      }
      const trimmed = polished.trim();
      if (trimmed) {
        setRawBackup(clean);
        setTranscript(trimmed);
        await persistHistory(clean, trimmed);
        new Notice("已完成 AI 去口语整理（可一键撤销还原原文）");
      }
    } catch {
      if (mountedRef.current) new Notice("AI 整理失败，请重试");
    } finally {
      if (mountedRef.current) setPolishing(false);
    }
  }, "操作失败，请重试并确认更改已保存");

  const undoPolish = () => {
    if (rawBackup === null) return;
    setTranscript(rawBackup);
    setRawBackup(null);
    new Notice("已还原为原始语音转写文本");
  };

  const insertAtCursor = () => {
    const text = transcript.trim();
    if (!text) return;
    const view = findTargetMarkdownView(plugin);
    if (!view) {
      new Notice("请先打开一个 Markdown 笔记作为插入目标");
      return;
    }
    view.editor.replaceSelection(text);
    new Notice(`已插入光标位置：${view.file?.basename ?? "当前笔记"}`);
  };

  const saveToMemo = uiAction(async () => {
    const text = transcript.trim();
    if (!text) return;
    await plugin.captureService.capture({
      type: "memo",
      content: `${text} #语音`,
      openAfter: false,
    });
    await persistHistory(rawBackup ?? text, rawBackup ? text : undefined);
    if (!mountedRef.current) return;
    setTranscript((current) => current === transcript ? "" : current);
    setRawBackup((current) => current === rawBackup ? null : current);
    plugin.refreshOpenViews();
  }, "操作失败，请重试并确认更改已保存");

  const appendToDaily = uiAction(async () => {
    const text = transcript.trim();
    if (!text) return;
    const file = await plugin.captureService.openOrCreateDailyNote(false);
    const time = formatTime();
    await plugin.app.vault.append(file, `\n- ${time} [语音] ${text}\n`);
    new Notice(`已追加至今日日记：${file.basename}`);
    await persistHistory(rawBackup ?? text, rawBackup ? text : undefined);
    if (!mountedRef.current) return;
    setTranscript((current) => current === transcript ? "" : current);
    setRawBackup((current) => current === rawBackup ? null : current);
    plugin.refreshOpenViews();
  }, "操作失败，请重试并确认更改已保存");

  const createNewNote = uiAction(async () => {
    const text = transcript.trim();
    if (!text) return;
    const today = formatDate();
    const folder = normalizePath(plugin.settings.memoFolder || "随手记");
    await ensureFolderExists(plugin.app, folder);
    const firstLine = text.split(/\r?\n/)[0].slice(0, 28).trim() || "语音记录";
    const targetPath = await getUniqueFilePath(
      plugin.app,
      `${folder}/${today}-${sanitizeFileName(firstLine)}.md`
    );
    const md = [
      "---",
      `title: ${firstLine}`,
      "type: voice-note",
      `created: ${today}`,
      "tags:",
      "  - 语音",
      "---",
      "",
      `# ${firstLine}`,
      "",
      text,
      "",
    ].join("\n");
    const created = await plugin.app.vault.create(targetPath, md);
    await plugin.app.workspace.getLeaf(false).openFile(created);
    new Notice(`已新建语音笔记：${created.basename}`);
    await persistHistory(rawBackup ?? text, rawBackup ? text : undefined);
    if (!mountedRef.current) return;
    setTranscript((current) => current === transcript ? "" : current);
    setRawBackup((current) => current === rawBackup ? null : current);
    plugin.refreshOpenViews();
  }, "操作失败，请重试并确认更改已保存");

  const copyTranscript = uiAction(async () => {
    const text = transcript.trim();
    if (!text) return;
    await navigator.clipboard.writeText(text);
    new Notice("已复制转写文本");
  }, "操作失败，请重试并确认更改已保存");

  const whisperConfigured = Boolean(
    plugin.settings.asr.whisperApiKey ||
      plugin.settings.ai.openaiApiKey ||
      whisperPreset === "local"
  );
  const providerReady =
    engine === "web-speech" ? webSpeechAvailable : whisperConfigured;
  const fullText = interim ? `${transcript}${interim}` : transcript;
  const wordCount = useMemo(() => countTranscriptWords(fullText), [fullText]);
  const activePresetLabel =
    WHISPER_PROVIDER_PRESETS.find((p) => p.id === whisperPreset)?.label || "Whisper API";

  // Collapsed Floating Recording Pill Mode
  if (variant === "floating" && collapsed) {
    const miniBars = bars.filter((_, idx) => idx % 3 === 0);
    return (
      <div className="vp-asr-float-pill" onPointerDown={onStartDrag}>
        <button
          type="button"
          className={`vp-asr-pill-mic ${recording ? "is-recording" : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            if (recording) stopRecording();
            else startRecording();
          }}
          disabled={busy}
          title={recording ? "停止录音" : "开始录音"}
        >
          <Icon
            name={busy ? "loader-2" : recording ? "square" : "mic"}
            size={13}
            className={busy ? "vp-spin" : ""}
          />
        </button>

        <div className={`vp-asr-pill-wave ${recording && !paused ? "is-active" : ""}`}>
          {miniBars.map((h, i) => (
            <span key={i} className="vp-asr-pill-bar" style={{ height: `${Math.max(22, h)}%` }} />
          ))}
        </div>

        <span className="vp-asr-pill-timer vp-num">{formatElapsed(elapsedSec)}</span>

        <button
          type="button"
          className="vp-icon-btn"
          onClick={(e) => {
            e.stopPropagation();
            setCollapsed(false);
          }}
          title="展开悬浮语音窗口"
        >
          <Icon name="maximize-2" size={13} />
        </button>
        {onCloseFloating && (
          <button
            type="button"
            className="vp-icon-btn"
            onClick={(e) => {
              e.stopPropagation();
              onCloseFloating();
            }}
            title="关闭"
          >
            <Icon name="x" size={13} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div
      className={
        variant === "floating"
          ? "vp-asr-float-card vp-asr-view"
          : "vp-memo-sidebar vp-asr-studio vp-asr-view vp-asr-popout-root"
      }
    >
      {/* Floating Drag Header OR Full/Popout Top Bar */}
      {variant === "floating" ? (
        <div className="vp-asr-float-header" onPointerDown={onStartDrag}>
          <div className="vp-inline-flex">
            <Icon name="grip-vertical" size={13} className="vp-muted-icon" />
            <Icon name="mic" size={14} className="vp-title-icon" />
            <span className="vp-asr-float-title">悬浮语音转写</span>
            <span className={`vp-dot ${recording ? "vp-dot-focus" : providerReady ? "" : "vp-dot-warn"}`} />
          </div>
          <div
            className="vp-asr-float-win-actions"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="vp-icon-btn"
              onClick={() => {
                onCloseFloating?.();
                uiAction(() => plugin.openAsrPopout(), "打开语音窗口失败，请重试")();
              }}
              title="弹出独立系统小窗"
            >
              <Icon name="external-link" size={13} />
            </button>
            <button
              type="button"
              className="vp-icon-btn"
              onClick={() => setCollapsed(true)}
              title="折叠为迷你胶囊"
            >
              <Icon name="minimize-2" size={13} />
            </button>
            {onCloseFloating && (
              <button
                type="button"
                className="vp-icon-btn"
                onClick={onCloseFloating}
                title="关闭悬浮窗"
              >
                <Icon name="x" size={13} />
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="vp-asr-view-topbar">
          <div className="vp-inline-flex">
            <Icon name="mic" size={16} className="vp-title-icon" />
            <span className="vp-card-title">VaultPilot 语音转写工作室</span>
          </div>
          <div className="vp-inline-flex">
            <button
              type="button"
              className="vp-btn vp-btn-xs"
              onClick={() => plugin.toggleAsrFloatingWindow()}
              title="打开或关闭悬浮语音小窗"
            >
              <Icon name="picture-in-picture-2" size={12} />
              <span>悬浮小窗</span>
            </button>
            <button
              type="button"
              className="vp-btn vp-btn-xs"
              onClick={uiAction(() => plugin.openAsrPopout(), "操作失败，请重试并确认更改已保存")}
              title="弹出独立桌面小窗"
            >
              <Icon name="external-link" size={12} />
              <span>弹出独立小窗</span>
            </button>
          </div>
        </div>
      )}

      {/* 1. Tactile Recording Control Deck */}
      <section className={variant === "floating" ? "vp-asr-float-body" : "vp-card vp-asr-deck"}>
        <div className="vp-asr-deck-head">
          <button
            type="button"
            className="vp-asr-status-chip"
            onClick={() => setShowConfig((v) => !v)}
            title="切换识别引擎、Whisper 预设与语言"
          >
            <span className={`vp-dot ${providerReady ? "" : "vp-dot-warn"}`} />
            <span>{engine === "web-speech" ? "Web Speech" : activePresetLabel}</span>
            <Icon name="chevron-down" size={12} className="vp-muted-icon" />
          </button>

          <span className="vp-meta vp-num">{lang}</span>
        </div>

        {/* Friendly Web Speech Unavailable Hint */}
        {engine === "web-speech" && !webSpeechAvailable && (
          <div className="vp-asr-notice-bar">
            <span>当前桌面端未内置 Web Speech，推荐一键切换 Whisper API：</span>
            <button
              type="button"
              className="vp-btn vp-btn-xs vp-btn-primary"
              onClick={() => applyWhisperPreset("groq")}
            >
              切换 Groq 极速
            </button>
          </div>
        )}

        {/* Collapsible Engine + Whisper Presets Drawer */}
        {showConfig && (
          <div className="vp-asr-config-drawer">
            <div className="vp-segmented">
              <button
                type="button"
                className={`vp-segmented-btn ${engine === "web-speech" ? "is-active" : ""}`}
                onClick={uiAction(async () => {
                  setEngine("web-speech");
                  plugin.settings.asr.engine = "web-speech";
                  await plugin.saveSettings();
                }, "操作失败，请重试并确认更改已保存")}
              >
                Web Speech
              </button>
              <button
                type="button"
                className={`vp-segmented-btn ${engine === "whisper-api" ? "is-active" : ""}`}
                onClick={uiAction(async () => {
                  setEngine("whisper-api");
                  plugin.settings.asr.engine = "whisper-api";
                  await plugin.saveSettings();
                }, "操作失败，请重试并确认更改已保存")}
              >
                Whisper API
              </button>
            </div>

            {engine === "whisper-api" && (
              <div className="vp-asr-presets-wrap">
                {WHISPER_PROVIDER_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`vp-asr-preset-pill ${whisperPreset === p.id ? "is-active" : ""}`}
                    onClick={() => applyWhisperPreset(p.id)}
                    title={p.hint}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            )}

            <div className="vp-field">
              <label className="vp-field-label">识别语言</label>
              <select
                className="vp-select"
                value={lang}
                onChange={uiAction(async (e: React.ChangeEvent<HTMLSelectElement>) => {
                  setLang(e.target.value);
                  plugin.settings.asr.language = e.target.value;
                  await plugin.saveSettings();
                }, "操作失败，请重试并确认更改已保存")}
              >
                <option value="zh-CN">中文（普通话）</option>
                <option value="en-US">English</option>
              </select>
            </div>
          </div>
        )}

        {/* Centerpiece Circular Mic CTA + Pause/Resume + 24-Bar Waveform */}
        <div className="vp-asr-stage">
          <div className="vp-asr-controls-row">
            <button
              type="button"
              className={`vp-asr-mic-btn ${recording ? "is-recording" : ""} ${
                busy ? "is-busy" : ""
              }`}
              onClick={recording ? stopRecording : startRecording}
              disabled={busy}
              aria-label={recording ? "停止录音" : "开始录音"}
            >
              <Icon
                name={busy ? "loader-2" : recording ? "square" : "mic"}
                size={21}
                className={busy ? "vp-spin" : ""}
              />
            </button>

            {recording && (
              <button
                type="button"
                className="vp-asr-pause-btn"
                onClick={togglePause}
                title={paused ? "继续录音" : "暂停录音"}
              >
                <Icon name={paused ? "play" : "pause"} size={15} />
              </button>
            )}
          </div>

          <div className={`vp-asr-timer vp-num ${recording && !paused ? "is-recording" : ""}`}>
            {formatElapsed(elapsedSec)}
          </div>
          <div className="vp-asr-status-caption">
            {busy
              ? "正在转写音频，请稍候…"
              : recording
              ? paused
                ? "已暂停 · 点击播放继续录音"
                : "录音中 · 点击方块结束转写"
              : "点击麦克风开始口述，或拖入音频文件"}
          </div>

          <div
            className={`vp-asr-visualizer ${recording && !paused ? "is-active" : ""}`}
            aria-hidden="true"
          >
            {bars.map((h, idx) => (
              <span key={idx} className="vp-asr-bar" style={{ height: `${h}%` }} />
            ))}
          </div>
        </div>

        {/* Compact Audio Upload Dropzone */}
        <div
          className={`vp-asr-dropzone ${isDragOver ? "is-dragover" : ""}`}
          onClick={() => !busy && fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragOver(true);
          }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={handleDrop}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
        >
          <Icon name="upload" size={13} className="vp-muted-icon" />
          <div className="vp-asr-dropzone-text">
            <span>拖入或上传音频转写</span>
            <span className="vp-meta">MP3 / M4A / WAV / WebM</span>
          </div>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          style={{ display: "none" }}
          onClick={(e) => e.stopPropagation()}
          onChange={handleUploadFile}
        />
      </section>

      {/* 2. Editable Transcript + Inline AI Cleanup + Route Actions */}
      <section
        className={
          variant === "floating" ? "vp-asr-float-section" : "vp-card vp-asr-transcript-card"
        }
      >
        <div className="vp-card-header">
          <div className="vp-inline-flex">
            <span className="vp-subblock-title">转写结果</span>
            <span className="vp-badge vp-num">{wordCount} 字</span>
          </div>
          <div className="vp-inline-flex">
            {rawBackup !== null && (
              <button
                type="button"
                className="vp-btn vp-btn-xs"
                onClick={undoPolish}
                title="还原为 AI 整理前的原始转写"
              >
                <Icon name="rotate-ccw" size={11} />
                <span>撤销整理</span>
              </button>
            )}
            <button
              type="button"
              className="vp-btn vp-btn-xs vp-asr-polish-btn"
              onClick={polishInlineWithAI}
              disabled={!transcript.trim() || polishing}
              title="调用当前 AI 引擎一键去除口语赘词并整理段落"
            >
              <Icon
                name={polishing ? "loader-2" : "sparkles"}
                size={11}
                className={polishing ? "vp-spin" : ""}
              />
              <span>{polishing ? "整理中…" : "AI 去口语整理"}</span>
            </button>
            <button
              type="button"
              className="vp-icon-btn"
              onClick={copyTranscript}
              disabled={!transcript.trim()}
              title="复制文本"
            >
              <Icon name="copy" size={13} />
            </button>
            <button
              type="button"
              className="vp-icon-btn"
              onClick={() => {
                setTranscript("");
                setRawBackup(null);
              }}
              disabled={!transcript.trim()}
              title="清空文本"
            >
              <Icon name="trash-2" size={13} />
            </button>
          </div>
        </div>

        <textarea
          className="vp-textarea vp-asr-textarea"
          rows={variant === "floating" ? 4 : 6}
          placeholder="开始录音或拖入音频，转写内容可在此直接润色或一键插入笔记…"
          value={fullText}
          onChange={(e) => setTranscript(e.target.value)}
        />

        <div className="vp-asr-routes">
          <button
            type="button"
            className="vp-asr-route-pill is-primary"
            onClick={insertAtCursor}
            disabled={!transcript.trim()}
          >
            <Icon name="corner-down-left" size={12} />
            <span>插入当前光标</span>
          </button>
          <button
            type="button"
            className="vp-asr-route-pill"
            onClick={saveToMemo}
            disabled={!transcript.trim()}
          >
            <Icon name="sticky-note" size={12} />
            <span>存入随手记</span>
          </button>
          <button
            type="button"
            className="vp-asr-route-pill"
            onClick={appendToDaily}
            disabled={!transcript.trim()}
          >
            <Icon name="book-open" size={12} />
            <span>追加日记</span>
          </button>
          {variant === "view" && (
            <button
              type="button"
              className="vp-asr-route-pill"
              onClick={createNewNote}
              disabled={!transcript.trim()}
            >
              <Icon name="file-plus" size={12} />
              <span>新建笔记</span>
            </button>
          )}
          <button
            type="button"
            className="vp-asr-route-pill"
            onClick={() => {
              const text = transcript.trim();
              if (!text) return;
              uiAction(() => plugin.openAICopilot({
                prompt:
                  "请将以下语音转写内容去除口语赘词，整理为结构清晰、带小标题的 Markdown 笔记：\n\n" +
                  text,
                autoSend: true,
              }), "打开 AI 副驾驶失败，请重试")();
            }}
            disabled={!transcript.trim()}
          >
            <Icon name="message-square" size={12} />
            <span>AI 深聊</span>
          </button>
        </div>
      </section>

      {/* 3. Collapsible Persisted Recent History (Last 5) */}
      {history.length > 0 && (
        <section
          className={
            variant === "floating" ? "vp-asr-float-history" : "vp-card vp-asr-history-card"
          }
        >
          <button
            type="button"
            className="vp-asr-history-toggle"
            onClick={() => setShowHistory((v) => !v)}
          >
            <span className="vp-subblock-title">
              最近转写记录 ({Math.min(5, history.length)})
            </span>
            <Icon name={showHistory ? "chevron-up" : "chevron-down"} size={13} />
          </button>

          {showHistory && (
            <div className="vp-asr-history-list">
              {history.slice(0, 5).map((h) => (
                <div
                  key={h.id}
                  className="vp-row-item"
                  onClick={() => {
                    setTranscript(h.polishedText || h.rawText);
                    setRawBackup(h.polishedText ? h.rawText : null);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setTranscript(h.polishedText || h.rawText);
                      setRawBackup(h.polishedText ? h.rawText : null);
                    }
                  }}
                >
                  <span className="vp-meta vp-num">{h.createdAt.slice(5)}</span>
                  <span className="vp-row-title">{h.polishedText || h.rawText}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};

export class AsrView extends ItemView {
  private root: Root | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: VaultPilotPlugin) {
    super(leaf);
  }

  getViewType(): string {
    return VIEW_TYPE_ASR;
  }

  getDisplayText(): string {
    return "VaultPilot 语音转写";
  }

  getIcon(): string {
    return "mic";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.root = createRoot(this.contentEl);
    this.root.render(<AsrStudioDeck plugin={this.plugin} variant="view" />);
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = null;
  }
}
