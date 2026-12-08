import workletSource from '../assets/pcm-recorder-processor.js?raw'

export type AutoStopReason = 'silence' | 'max-duration'

export interface RecorderOptions {
  deviceId: string
  silenceAutoStop: boolean
  silenceDurationMs: number
  silenceThreshold: number
  maxDurationMs: number
  onLevels: (levels: number[], durationMs: number) => void
  onAutoStop: (reason: AutoStopReason) => void
  onDeviceLost: () => void
}

export interface RecordingResult {
  blob: Blob
  durationMs: number
  deviceLabel: string
}

export class RecorderError extends Error {
  readonly code: string

  constructor(message: string, code = 'recording_error') {
    super(message)
    this.name = 'RecorderError'
    this.code = code
  }
}

const BAR_COUNT = 44
const TARGET_RATE = 16_000

function rmsOf(samples: Float32Array): number {
  let sum = 0
  for (let index = 0; index < samples.length; index += 1) {
    const value = samples[index] ?? 0
    sum += value * value
  }
  return Math.sqrt(sum / Math.max(1, samples.length))
}

function audioErrorMessage(error: unknown): RecorderError {
  if (!(error instanceof DOMException)) {
    return new RecorderError('The microphone could not be started. Check your audio device.')
  }
  switch (error.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new RecorderError(
        'Microphone access is blocked. Allow KothaFlow in Windows privacy settings, then try again.',
        'microphone_denied'
      )
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new RecorderError(
        'No microphone was found for this selection. Choose another microphone in Settings.',
        'microphone_missing'
      )
    case 'NotReadableError':
      return new RecorderError(
        'The microphone is currently busy in another application. Close that app and try again.',
        'microphone_busy'
      )
    default:
      return new RecorderError(
        `The microphone could not start (${error.name}). Check your audio device and try again.`,
        'microphone_error'
      )
  }
}

export class AudioRecorder {
  private stream: MediaStream | null = null
  private context: AudioContext | null = null
  private source: MediaStreamAudioSourceNode | null = null
  private analyser: AnalyserNode | null = null
  private worklet: AudioWorkletNode | null = null
  private monitor: GainNode | null = null
  private chunks: Float32Array[] = []
  private sampleRate = 48_000
  private totalFrames = 0
  private displayTimer: number | null = null
  private analyserBuffer: Float32Array<ArrayBuffer> | null = null
  private levels = new Array<number>(BAR_COUNT).fill(0)
  private silenceMs = 0
  private heardSpeech = false
  private options: RecorderOptions | null = null
  private stopPromise: Promise<RecordingResult | null> | null = null
  private autoStopTriggered = false
  private disposed = false
  private deviceLabel = 'Microphone'

  getDurationMs(): number {
    return this.sampleRate > 0 ? Math.round((this.totalFrames / this.sampleRate) * 1000) : 0
  }

  get isRecording(): boolean {
    return Boolean(this.stream)
  }

  async start(options: RecorderOptions): Promise<{ deviceLabel: string }> {
    if (this.stream) throw new RecorderError('A recording is already in progress.')
    this.disposed = false
    this.options = options
    this.chunks = []
    this.totalFrames = 0
    this.silenceMs = 0
    this.heardSpeech = false
    this.autoStopTriggered = false
    this.levels.fill(0)
    this.stopPromise = null

    const requestedId = options.deviceId && options.deviceId !== 'default' ? options.deviceId : null
    const constraints: MediaStreamConstraints = {
      audio: {
        ...(requestedId ? { deviceId: { ideal: requestedId } } : {}),
        channelCount: 1,
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: true
      },
      video: false
    }

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia(constraints)
    } catch (error) {
      throw audioErrorMessage(error)
    }
    if (this.disposed) {
      stream.getTracks().forEach((track) => track.stop())
      throw new RecorderError('Recording was cancelled.', 'cancelled')
    }
    this.stream = stream
    const track = stream.getAudioTracks()[0]
    this.deviceLabel = track?.label || 'Microphone'
    if (!track) {
      this.disposeStreams()
      throw new RecorderError('The selected microphone did not provide an audio track.')
    }
    track.onended = () => {
      if (!this.stopPromise && this.stream) options.onDeviceLost()
    }

    try {
      const context = new AudioContext({ latencyHint: 'interactive' })
      this.context = context
      this.sampleRate = context.sampleRate
      const workletBlobUrl = URL.createObjectURL(
        new Blob([workletSource], { type: 'text/javascript' })
      )
      try {
        await context.audioWorklet.addModule(workletBlobUrl)
      } finally {
        URL.revokeObjectURL(workletBlobUrl)
      }
      if (this.disposed) {
        await this.disposeStreams()
        throw new RecorderError('Recording was cancelled.', 'cancelled')
      }
      const source = context.createMediaStreamSource(stream)
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.45
      this.source = source
      this.analyser = analyser
      this.analyserBuffer = new Float32Array(analyser.fftSize)

      const worklet = new AudioWorkletNode(context, 'pcm-recorder', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1
      })
      this.worklet = worklet
      const monitor = context.createGain()
      monitor.gain.value = 0
      this.monitor = monitor

      source.connect(analyser)
      analyser.connect(monitor)
      source.connect(worklet)
      worklet.connect(monitor)
      monitor.connect(context.destination)

      worklet.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
        this.handleChunk(new Float32Array(event.data))
      }

      await context.resume()
      if (context.state !== 'running') {
        throw new RecorderError('The audio engine could not start. Try another microphone.')
      }
      this.startDisplayLoop()
      return { deviceLabel: this.deviceLabel }
    } catch (error) {
      await this.disposeStreams()
      if (error instanceof RecorderError) throw error
      throw new RecorderError(
        'The audio engine could not initialize. Try another microphone or restart KothaFlow.',
        'audio_engine_failed'
      )
    }
  }

  private handleChunk(samples: Float32Array): void {
    if (!this.options || !this.stream || this.disposed) return
    this.chunks.push(samples)
    this.totalFrames += samples.length
    const level = rmsOf(samples)
    const threshold = this.options.silenceThreshold
    const chunkMs = (samples.length / this.sampleRate) * 1000

    if (level >= threshold) {
      this.heardSpeech = true
      this.silenceMs = 0
    } else if (this.heardSpeech) {
      this.silenceMs += chunkMs
    }

    const durationMs = this.getDurationMs()
    if (durationMs >= this.options.maxDurationMs) {
      this.triggerAutoStop('max-duration')
    } else if (
      this.options.silenceAutoStop &&
      this.heardSpeech &&
      this.silenceMs >= this.options.silenceDurationMs &&
      durationMs > 1100
    ) {
      this.triggerAutoStop('silence')
    }
  }

  private triggerAutoStop(reason: AutoStopReason): void {
    if (this.autoStopTriggered || !this.options || !this.stream) return
    this.autoStopTriggered = true
    this.options.onAutoStop(reason)
  }

  private startDisplayLoop(): void {
    this.stopDisplayLoop()
    this.displayTimer = window.setInterval(() => {
      if (this.disposed || !this.analyser || !this.analyserBuffer || !this.options) return
      this.analyser.getFloatTimeDomainData(this.analyserBuffer)
      const bucketSize = Math.max(1, Math.floor(this.analyserBuffer.length / BAR_COUNT))
      const nextLevels = new Array<number>(BAR_COUNT)
      for (let bar = 0; bar < BAR_COUNT; bar += 1) {
        let peak = 0
        const start = bar * bucketSize
        const end = Math.min(this.analyserBuffer.length, start + bucketSize)
        for (let index = start; index < end; index += 1) {
          peak = Math.max(peak, Math.abs(this.analyserBuffer[index] ?? 0))
        }
        const normalized = Math.min(1, Math.pow(peak * 5.4, 0.72))
        const previous = this.levels[bar] ?? 0
        nextLevels[bar] = previous * 0.52 + normalized * 0.48
      }
      this.levels = nextLevels
      this.options.onLevels(nextLevels, this.getDurationMs())
    }, 66)
  }

  private stopDisplayLoop(): void {
    if (this.displayTimer !== null) {
      window.clearInterval(this.displayTimer)
      this.displayTimer = null
    }
  }

  async stop(): Promise<RecordingResult | null> {
    if (this.stopPromise) return await this.stopPromise
    if (!this.stream) return null
    this.stopPromise = this.finalize()
    const result = await this.stopPromise
    this.stopPromise = null
    return result
  }

  private async finalize(): Promise<RecordingResult | null> {
    this.stopDisplayLoop()
    const chunks = this.chunks
    const sampleRate = this.sampleRate
    const totalFrames = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
    const deviceLabel = this.deviceLabel
    await this.disposeStreams()
    if (totalFrames < sampleRate * 0.25) {
      throw new RecorderError('That recording was too short. Hold the shortcut a little longer.', 'too_short')
    }
    const durationMs = Math.round((totalFrames / sampleRate) * 1000)
    const combined = new Float32Array(totalFrames)
    let offset = 0
    for (const chunk of chunks) {
      combined.set(chunk, offset)
      offset += chunk.length
    }
    const pcm16k = await resampleTo16k(combined, sampleRate)
    const wav = encodeWav(pcm16k, TARGET_RATE)
    this.chunks = []
    this.totalFrames = 0
    this.options?.onLevels(new Array<number>(BAR_COUNT).fill(0), 0)
    return {
      blob: new Blob([wav], { type: 'audio/wav' }),
      durationMs,
      deviceLabel
    }
  }

  async cancel(): Promise<void> {
    this.disposed = true
    this.stopDisplayLoop()
    this.autoStopTriggered = true
    this.chunks = []
    this.totalFrames = 0
    this.options?.onLevels(new Array<number>(BAR_COUNT).fill(0), 0)
    await this.disposeStreams()
  }

  private async disposeStreams(): Promise<void> {
    this.stopDisplayLoop()
    this.worklet?.port.close()
    try {
      this.source?.disconnect()
      this.analyser?.disconnect()
      this.worklet?.disconnect()
      this.monitor?.disconnect()
    } catch {
      // The graph may already be partly disconnected.
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => {
        track.onended = null
        track.stop()
      })
    }
    if (this.context) {
      try {
        await this.context.close()
      } catch {
        // ignore close races
      }
    }
    this.stream = null
    this.context = null
    this.source = null
    this.analyser = null
    this.worklet = null
    this.monitor = null
    this.analyserBuffer = null
    this.options = null
  }
}

async function resampleTo16k(
  input: Float32Array<ArrayBuffer>,
  sourceRate: number
): Promise<Float32Array<ArrayBuffer>> {
  if (sourceRate === TARGET_RATE) return input
  const length = Math.max(1, Math.ceil((input.length * TARGET_RATE) / sourceRate))
  const offline = new OfflineAudioContext(1, length, TARGET_RATE)
  const buffer = offline.createBuffer(1, input.length, sourceRate)
  buffer.copyToChannel(input, 0)
  const source = offline.createBufferSource()
  source.buffer = buffer
  source.connect(offline.destination)
  source.start(0)
  const rendered = await offline.startRendering()
  return rendered.getChannelData(0).slice()
}

function encodeWav(samples: Float32Array<ArrayBuffer>, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2)
  const view = new DataView(buffer)
  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(view, 36, 'data')
  view.setUint32(40, samples.length * 2, true)
  let offset = 44
  for (let index = 0; index < samples.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, samples[index] ?? 0))
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
    offset += 2
  }
  return buffer
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let index = 0; index < text.length; index += 1) {
    view.setUint8(offset + index, text.charCodeAt(index))
  }
}

export async function listMicrophones(): Promise<MediaDeviceInfo[]> {
  let devices = await navigator.mediaDevices.enumerateDevices()
  let inputs = devices.filter((device) => device.kind === 'audioinput')
  if (inputs.length > 0 && inputs.some((device) => !device.label)) {
    let stream: MediaStream | null = null
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
      devices = await navigator.mediaDevices.enumerateDevices()
      inputs = devices.filter((device) => device.kind === 'audioinput')
    } catch (error) {
      throw audioErrorMessage(error)
    } finally {
      stream?.getTracks().forEach((track) => track.stop())
    }
  }
  return inputs
}
