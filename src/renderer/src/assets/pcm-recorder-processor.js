class PcmRecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.frame = new Float32Array(1024)
    this.offset = 0
  }

  process(inputs) {
    const input = inputs[0]
    if (!input || input.length === 0) return true
    const channel = input[0]
    if (!channel) return true

    let read = 0
    while (read < channel.length) {
      const remaining = this.frame.length - this.offset
      const take = Math.min(remaining, channel.length - read)
      this.frame.set(channel.subarray(read, read + take), this.offset)
      this.offset += take
      read += take
      if (this.offset === this.frame.length) {
        const copy = this.frame.slice()
        this.port.postMessage(copy.buffer, [copy.buffer])
        this.offset = 0
      }
    }
    return true
  }
}

registerProcessor('pcm-recorder', PcmRecorderProcessor)
