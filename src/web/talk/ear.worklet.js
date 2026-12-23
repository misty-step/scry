// Runs beside the page, on the audio thread: hands over what the microphone hears, a fiftieth of a second at a time. It decides nothing.
registerProcessor('ear', class extends AudioWorkletProcessor {
  block = new Float32Array(1024); at = 0;
  process([input]) {
    const heard = input[0]; if (!heard) return true;
    for (let i = 0; i < heard.length; i++) { this.block[this.at++] = heard[i]; if (this.at === this.block.length) { this.port.postMessage(this.block.slice()); this.at = 0; } }
    return true;
  }
});
