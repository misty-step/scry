// Run off the UI thread. Keep the native input clock (including on iOS),
// send a small batch of samples at a time and leave the output silent.
class AnswerRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.at = 0;
    this.channel = 0;
    this.port.onmessage = () => {
      this.port.postMessage(this.buffer.slice(0, this.at));
      this.port.postMessage(null);
      this.done = true;
    };
  }

  process(inputs) {
    if (this.done) return false;
    // A stereo interface may carry the mic only on one side, or in
    // opposite polarity on both sides. Pick a live channel instead of
    // averaging the voice away. Stay on it unless another is much louder.
    const channels = inputs[0];
    if (this.channel >= channels.length) this.channel = 0;
    if (channels.length > 1) {
      const previous = this.channel;
      let best = 0;
      for (let i = 0; i < channels.length; i++) {
        let peak = 0;
        for (const sample of channels[i]) peak = Math.max(peak, Math.abs(sample));
        if (i === previous) peak *= 2;
        if (peak > best) {
          best = peak;
          this.channel = i;
        }
      }
    }
    const mono = channels[this.channel];
    if (mono) for (const sample of mono) {
      this.buffer[this.at++] = sample;
      if (this.at === this.buffer.length) {
        this.port.postMessage(this.buffer);
        this.at = 0;
      }
    }
    return true;
  }
}
registerProcessor("answer-recorder", AnswerRecorder);
