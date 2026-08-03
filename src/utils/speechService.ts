import type { SpeechProvider, SpeechModelSize } from '../domain/settings';

export const SPEECH_WAVE_COLUMNS = 10;

export const SPEECH_PROVIDER_OPTIONS: Array<{ value: SpeechProvider; label: string; description: string }> = [
  { value: 'local', label: 'Local Whisper', description: 'On-device transcription, offline, free.' }
];

export const SPEECH_MODEL_OPTIONS: Array<{ value: SpeechModelSize; label: string; note: string }> = [
  { value: 'tiny', label: 'Whisper tiny', note: 'fastest · lowest accuracy · ~40 MB' },
  { value: 'base', label: 'Whisper base', note: 'balanced · default · ~75 MB' },
  { value: 'small', label: 'Whisper small', note: 'more accurate · ~500 MB' },
  { value: 'medium', label: 'Whisper medium', note: 'very accurate · slower on CPU · ~1.5 GB' },
  { value: 'large-v3-turbo', label: 'Whisper large-v3 turbo', note: 'near-large accuracy, faster · ~1.6 GB' }
];

export const SPEECH_LANGUAGE_OPTIONS: Array<{ code: string; label: string }> = [
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'pt-PT', label: 'Português (Portugal)' },
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'zh-CN', label: '中文 (简体)' },
  { code: 'ru-RU', label: 'Русский' },
  { code: 'ko-KR', label: '한국어' },
  { code: 'nl-NL', label: 'Nederlands' },
  { code: 'pl-PL', label: 'Polski' },
  { code: 'sv-SE', label: 'Svenska' },
  { code: 'tr-TR', label: 'Türkçe' },
  { code: 'ar-SA', label: 'العربية' },
  { code: 'hi-IN', label: 'हिन्दी' }
];

const WAVE_BLOCKS = ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

// Local Whisper (main process) expects 16 kHz mono Float32 audio.
const AUDIO_SAMPLE_RATE = 16000;
const VAD_THRESHOLD = 0.007; // RMS level considered speech
const VAD_SILENCE_END_MS = 500; // silence after speech ends an utterance
const VAD_MIN_SPEECH_MS = 400; // minimum utterance length before transcribing
const VAD_MAX_SPEECH_MS = 8000; // continuous-speech cap -> periodic flush (high to avoid cutting words)

export interface SpeechModelStatus {
  state: 'idle' | 'loading' | 'ready' | 'error';
  message?: string;
}

interface SpeechHandlers {
  onResult?: (text: string) => void;
  onListeningChange?: (listening: boolean) => void;
  onError?: (message: string) => void;
  onStatus?: (status: SpeechModelStatus) => void;
}

interface SpeechStartResult {
  success: boolean;
  error?: string;
}

const computeRms = (samples: Float32Array): number => {
  let sum = 0;
  for (let i = 0; i < samples.length; i += 1) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
};

class SpeechToTextController {
  isListening = false;

  private readonly handlers: SpeechHandlers = {};
  private stream: MediaStream | null = null;
  private audioContext: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode | null = null;
  private processor: AudioWorkletNode | null = null;
  private timeDomain: Uint8Array<ArrayBuffer> | null = null;
  private animationFrame: number | null = null;
  private targetLevel = 0;
  private readonly levels: number[] = new Array(SPEECH_WAVE_COLUMNS).fill(0);

  private segment: Float32Array[] = [];
  private speaking = false;
  private speechMs = 0;
  private silenceMs = 0;
  private activeLanguage = 'pt-BR';
  private statusListener: ((event: unknown, status: SpeechModelStatus) => void) | null = null;
  private transcriptionQueue: Promise<void> = Promise.resolve();

  get levelSnapshot(): number[] {
    return this.levels;
  }

  isSupported(): boolean {
    return true;
  }

  setHandlers(handlers: SpeechHandlers | null): void {
    this.handlers.onResult = handlers?.onResult;
    this.handlers.onListeningChange = handlers?.onListeningChange;
    this.handlers.onError = handlers?.onError;
    this.handlers.onStatus = handlers?.onStatus;
  }

  async start(deviceId: string, language: string): Promise<SpeechStartResult> {
    if (this.isListening) return { success: true };
    this.activeLanguage = language || 'pt-BR';

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: deviceId ? { deviceId: { exact: deviceId } } : true
      });
    } catch (error) {
      return { success: false, error: 'Microphone access was denied.' };
    }

    try {
      const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
      this.audioContext = new AudioContextCtor({ sampleRate: AUDIO_SAMPLE_RATE });
      await this.audioContext.resume();
      this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 512;
      this.timeDomain = new Uint8Array(this.analyser.fftSize);
      this.sourceNode.connect(this.analyser);
    } catch (error) {
      this.stop();
      return { success: false, error: 'Failed to initialize the audio pipeline.' };
    }

    this.isListening = true;
    this.emitListening(true);
    this.startLevelLoop();
    this.subscribeToModelStatus();

    if (!(await this.ensureModelLoaded())) {
      this.stop();
      return { success: false, error: 'Voice model failed to load. Check the header message.' };
    }
    if (!this.isListening) return { success: false };

    await this.attachProcessor();
    return { success: true };
  }

  stop(): void {
    this.isListening = false;
    this.emitListening(false);
    this.unsubscribeFromModelStatus();

    if (this.processor) {
      try {
        this.processor.port.onmessage = null;
        this.processor.disconnect();
      } catch (error) {
        // Ignore.
      }
      this.processor = null;
    }

    try {
      this.sourceNode?.disconnect();
    } catch (error) {
      // Ignore.
    }
    this.sourceNode = null;

    this.stopLevelLoop();

    try {
      this.stream?.getTracks().forEach((track) => track.stop());
    } catch (error) {
      // Ignore.
    }
    this.stream = null;

    try {
      this.audioContext?.close();
    } catch (error) {
      // Ignore.
    }
    this.audioContext = null;
    this.analyser = null;
    this.timeDomain = null;
    this.processor = null;
    this.targetLevel = 0;
    this.segment = [];
    this.speaking = false;
    this.speechMs = 0;
    this.silenceMs = 0;
  }

  private emitListening(listening: boolean): void {
    this.handlers.onListeningChange?.(listening);
  }

  private async ensureModelLoaded(): Promise<boolean> {
    try {
      const result = await window.ipcRenderer.invoke('speech:load-model') as {
        success: boolean;
        error?: string;
        status?: SpeechModelStatus;
      };
      if (result?.status) this.handleModelStatus(result.status);
      if (!result?.success) {
        this.handlers.onError?.(result?.error || 'Failed to load the speech model.');
        return false;
      }
      return true;
    } catch (error) {
      this.handlers.onError?.(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  private subscribeToModelStatus(): void {
    if (this.statusListener) return;
    this.statusListener = (_event, status) => this.handleModelStatus(status);
    window.ipcRenderer.on('speech:model-status', this.statusListener);
  }

  private unsubscribeFromModelStatus(): void {
    if (!this.statusListener) return;
    window.ipcRenderer.off('speech:model-status', this.statusListener);
    this.statusListener = null;
  }

  private handleModelStatus(status: SpeechModelStatus): void {
    if (status.state === 'loading') {
      this.handlers.onStatus?.({
        state: 'loading',
        message: status.message || 'Loading voice model...'
      });
    } else if (status.state === 'ready') {
      this.handlers.onStatus?.({ state: 'ready' });
    } else if (status.state === 'error') {
      this.handlers.onError?.(status.message || 'Voice model failed to load.');
    }
  }

  private async attachProcessor(): Promise<void> {
    const context = this.audioContext;
    if (!context || this.processor || !this.sourceNode) return;

    try {
      const code = `class PcmCapture extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(channel.slice(0));
    return true;
  }
}
registerProcessor('pcm-capture', PcmCapture);`;
      const blobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      await context.audioWorklet.addModule(blobUrl);
      URL.revokeObjectURL(blobUrl);

      const worklet = new AudioWorkletNode(context, 'pcm-capture');
      worklet.port.onmessage = (event) => this.handleAudioFrame(event.data as Float32Array);
      // The worklet only reads input; its output stays silent (zeros), so it
      // can be connected straight to the destination without echo.
      this.sourceNode.connect(worklet);
      worklet.connect(context.destination);
      this.processor = worklet;
    } catch (error) {
      this.handlers.onError?.('Audio capture failed to initialize.');
    }
  }

  private handleAudioFrame(channel: Float32Array): void {
    if (!this.isListening) return;
    const durationMs = (channel.length / AUDIO_SAMPLE_RATE) * 1000;
    const rms = computeRms(channel);

    if (rms >= VAD_THRESHOLD) {
      if (!this.speaking) {
        this.speaking = true;
        this.speechMs = 0;
        this.silenceMs = 0;
        this.segment = [];
      }
      this.silenceMs = 0;
      this.speechMs += durationMs;
      this.segment.push(channel.slice());
      if (this.speechMs >= VAD_MAX_SPEECH_MS) {
        this.flushSegment();
      }
    } else if (this.speaking) {
      this.silenceMs += durationMs;
      this.segment.push(channel.slice());
      if (this.silenceMs >= VAD_SILENCE_END_MS) {
        this.flushSegment();
      }
    }
  }

  private flushSegment(): void {
    const frames = this.segment;
    const totalMs = this.speechMs;
    this.segment = [];
    this.speaking = false;
    this.speechMs = 0;
    this.silenceMs = 0;

    if (totalMs < VAD_MIN_SPEECH_MS) return;

    let length = 0;
    for (const frame of frames) {
      length += frame.length;
    }
    const audio = new Float32Array(length);
    let offset = 0;
    for (const frame of frames) {
      audio.set(frame, offset);
      offset += frame.length;
    }
    this.enqueueTranscription(audio);
  }

  private enqueueTranscription(audio: Float32Array): void {
    const language = this.activeLanguage;
    this.transcriptionQueue = this.transcriptionQueue
      .then(async () => {
        if (!this.isListening) return;
        try {
          const result = await window.ipcRenderer.invoke('speech:transcribe', {
            audio,
            language
          }) as { success: boolean; text?: string; error?: string };
          if (!this.isListening) return;
          if (result?.success) {
            const text = (result.text ?? '').trim();
            if (text) this.handlers.onResult?.(`${text} `);
          } else if (result?.error) {
            this.handlers.onError?.(result.error);
          }
        } catch (error) {
          if (this.isListening) {
            this.handlers.onError?.(error instanceof Error ? error.message : String(error));
          }
        }
      })
      .catch(() => undefined);
  }

  private startLevelLoop(): void {
    this.stopLevelLoop();

    const loop = () => {
      if (!this.isListening) return;
      this.updateLevel();
      this.animationFrame = window.requestAnimationFrame(loop);
    };

    this.animationFrame = window.requestAnimationFrame(loop);
  }

  private stopLevelLoop(): void {
    if (this.animationFrame !== null) {
      window.cancelAnimationFrame(this.animationFrame);
      this.animationFrame = null;
    }
  }

  private updateLevel(): void {
    let level = 0;
    if (this.analyser && this.timeDomain) {
      this.analyser.getByteTimeDomainData(this.timeDomain);
      let sum = 0;
      for (let i = 0; i < this.timeDomain.length; i += 1) {
        const value = (this.timeDomain[i] - 128) / 128;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / this.timeDomain.length);
      this.targetLevel = Math.max(this.targetLevel * 0.55, Math.min(1, rms * 4.5));
      level = this.targetLevel;
    }

    this.levels.push(level);
    if (this.levels.length > SPEECH_WAVE_COLUMNS) {
      this.levels.shift();
    }
  }
}

export const speechController = new SpeechToTextController();

export const speechLevelToBlock = (level: number): string => {
  const index = Math.min(WAVE_BLOCKS.length - 1, Math.max(0, Math.floor(level * WAVE_BLOCKS.length)));
  return WAVE_BLOCKS[index];
};
