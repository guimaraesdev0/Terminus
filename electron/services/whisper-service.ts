import { app } from 'electron'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

export type WhisperStatusState = 'idle' | 'loading' | 'ready' | 'error'

export interface WhisperStatus {
  state: WhisperStatusState
  message?: string
}

interface TransformersModule {
  env: {
    cacheDir: string
    allowLocalModels: boolean
    allowRemoteModels: boolean
  }
  pipeline: (
    task: string,
    model: string,
    options?: Record<string, unknown>
  ) => Promise<WhisperTranscriber>
}

type WhisperTranscriber = (
  audio: Float32Array,
  options: Record<string, unknown>
) => Promise<{ text?: string }>

const WHISPER_MODELS: Record<string, string> = {
  tiny: 'onnx-community/whisper-tiny',
  base: 'onnx-community/whisper-base',
  small: 'onnx-community/whisper-small',
  medium: 'Xenova/whisper-medium',
  'large-v3-turbo': 'onnx-community/whisper-large-v3-turbo'
}

const isModelSize = (value: unknown): value is string =>
  typeof value === 'string' && value in WHISPER_MODELS

const WHISPER_MODEL_ID = (size: string): string => WHISPER_MODELS[size] ?? WHISPER_MODELS.base

const WHISPER_LANGUAGE_ALIASES: Record<string, string> = {
  'pt-BR': 'pt',
  'pt-PT': 'pt',
  'en-US': 'en',
  'en-GB': 'en',
  'es-ES': 'es',
  'fr-FR': 'fr',
  'de-DE': 'de',
  'it-IT': 'it',
  'ja-JP': 'ja',
  'zh-CN': 'zh',
  'ru-RU': 'ru',
  'ko-KR': 'ko',
  'nl-NL': 'nl',
  'pl-PL': 'pl',
  'sv-SE': 'sv',
  'tr-TR': 'tr',
  'ar-SA': 'ar',
  'hi-IN': 'hi'
}

export const toWhisperLanguage = (language: string): string =>
  WHISPER_LANGUAGE_ALIASES[language] || language.split('-')[0] || 'en'

const IDLE_UNLOAD_MS = 5 * 60 * 1000 // Release ONNX model from RAM after 5 minutes of inactivity

export class WhisperService {
  private transcriber: WhisperTranscriber | null = null
  private loadedModel: string | null = null
  private loadPromise: Promise<void> | null = null
  private idleUnloadTimer: NodeJS.Timeout | null = null
  private status: WhisperStatus = { state: 'idle' }
  private readonly listeners = new Set<(status: WhisperStatus) => void>()

  private scheduleIdleUnload(): void {
    if (this.idleUnloadTimer) {
      clearTimeout(this.idleUnloadTimer)
    }
    this.idleUnloadTimer = setTimeout(() => {
      this.idleUnloadTimer = null
      if (this.transcriber && !this.loadPromise) {
        this.transcriber = null
        this.loadedModel = null
        this.setStatus({ state: 'idle' })
      }
    }, IDLE_UNLOAD_MS)
  }

  getStatus(): WhisperStatus {
    return this.status
  }

  onStatusChange(listener: (status: WhisperStatus) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private setStatus(status: WhisperStatus): void {
    this.status = status
    this.listeners.forEach((listener) => listener(status))
  }

  async loadModel(modelSize?: unknown): Promise<void> {
    const size = isModelSize(modelSize) ? modelSize : 'base'
    const modelId = WHISPER_MODEL_ID(size)

    if (this.loadedModel === modelId && this.transcriber) return
    if (this.loadPromise) {
      try {
        await this.loadPromise
      } catch (error) {
        // A previous load failed; fall through and retry below.
      }
      if (this.loadedModel === modelId && this.transcriber) return
    }

    this.setStatus({
      state: 'loading',
      message: `Loading Whisper ${size} model (downloads on first use).`
    })
    this.loadPromise = (async () => {
      try {
        const transformers = require('@huggingface/transformers') as TransformersModule
        transformers.env.cacheDir = path.join(app.getPath('userData'), 'whisper-cache')
        transformers.env.allowLocalModels = false
        transformers.env.allowRemoteModels = true
        const transcriber = await transformers.pipeline(
          'automatic-speech-recognition',
          modelId
        )
        this.transcriber = transcriber
        this.loadedModel = modelId
        this.setStatus({ state: 'ready' })
        this.scheduleIdleUnload()
      } catch (error) {
        this.transcriber = null
        this.loadedModel = null
        this.setStatus({
          state: 'error',
          message: error instanceof Error ? error.message : String(error)
        })
        throw error
      } finally {
        this.loadPromise = null
      }
    })()
    return this.loadPromise
  }

  async transcribe(audio: Float32Array, language: string): Promise<string> {
    if (!this.transcriber) {
      await this.loadModel()
    }
    if (!this.transcriber) {
      throw new Error('Speech model failed to load.')
    }
    this.scheduleIdleUnload()
    const result = await this.transcriber(audio, {
      language: toWhisperLanguage(language),
      task: 'transcribe',
      return_timestamps: false
    })
    return (result?.text ?? '').trim()
  }
}

export const whisperService = new WhisperService()
