// A MIDI keyboard gives the pitches while the duration is chosen on screen.
// Notes pressed while others are held join them in a chord.
const NOTE_OFF = 0x80, NOTE_ON = 0x90, CONTROL = 0xB0, SUSTAIN = 64, DRUMS = 9;

// press(pitches, again) writes a chord; `again` is true when it only grew.
// rest() writes a rest; changed() follows a keyboard that comes or goes.
export class MidiKeyboard {
  #access = null;
  #held = new Set();
  #chord = [];

  constructor({press, rest, changed}) { Object.assign(this, {press, rest, changed}); }
  static get available() { return typeof navigator.requestMIDIAccess === "function"; }
  get connected() { return this.#access !== null; }
  get names() { return [...new Set([...this.#access?.inputs.values() ?? []].filter(input => input.state === "connected").map(input => input.name))]; }

  async connect() {
    this.#access = await navigator.requestMIDIAccess({sysex: false});
    // Keyboards may come and go later.
    this.#access.onstatechange = event => { if (event.port.type === "input") { this.release(); this.#listen(); this.changed(); } };
    this.#listen();
  }
  disconnect() {
    if (!this.#access) return;
    this.#access.onstatechange = null;
    for (const input of this.#access.inputs.values()) input.onmidimessage = null;
    this.#access = null;
    this.release();
  }
  release() { this.#held.clear(); this.#chord = []; }
  #listen() { for (const input of this.#access.inputs.values()) input.onmidimessage = event => this.#receive(event.data); }

  #receive([status, first, second]) {
    const kind = status & 0xF0;
    // Pads usually play drums.
    if ((status & 15) === DRUMS) return;
    if (kind === NOTE_ON && second) {
      if (this.#held.has(first)) return;
      const again = this.#held.size > 0 && this.#chord.length > 0;
      this.#held.add(first);
      this.#chord = again ? [...this.#chord, first] : [first];
      this.press(this.#chord, again);
    } else if (kind === NOTE_ON || kind === NOTE_OFF) this.#held.delete(first);
    else if (kind === CONTROL && first === SUSTAIN && second >= 64) { this.#chord = []; this.rest(); }
  }
}
