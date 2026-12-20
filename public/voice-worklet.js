'use strict';

// Average input samples over each output interval to handle different
// device sample rates, then send chunks of 50 ms to the browser.
class VoiceCapture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.rate = options.processorOptions.rate;
    this.chunk = new Int16Array(this.rate / 20);
    this.phase = this.count = this.sum = this.index = 0;
  }
  process(inputs) {
    const channel = inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.sum += channel[i];
      this.count++;
      this.phase += this.rate;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.chunk[this.index++] = Math.round(Math.max(-1, Math.min(1, this.sum / this.count)) * 32767);
      this.sum = this.count = 0;
      if (this.index === this.chunk.length) {
        this.port.postMessage(this.chunk);
        this.index = 0;
      }
    }
    return true; // Keep the output silent to prevent feedback.
  }
}
registerProcessor('voice-capture', VoiceCapture);
