// Run off the UI thread. Keep the native input clock (including on iOS),
// send a small batch of samples at a time and leave the output silent.
class AnswerRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(2048);
    this.at = 0;
    this.port.onmessage = () => {
      this.port.postMessage(this.buffer.slice(0, this.at));
      this.port.postMessage(null);
      this.done = true;
    };
  }

  process(inputs) {
    if (this.done) return false;
    const mono = inputs[0][0];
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
