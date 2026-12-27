'use strict';

const clamp = (v) => Math.min(1, Math.max(0, v));

// Traits are in the range 0..1 and drift with experience.
class Personality {
  constructor(memory) {
    this.memory = memory;
    this.traits = { curiosity: 0.6, sociability: 0.5, caution: 0.5 };
    const raw = memory.getKV('personality');
    if (raw) Object.assign(this.traits, JSON.parse(raw));
  }

  adjust(delta) {
    for (const [name, change] of Object.entries(delta)) this.traits[name] = clamp(this.traits[name] + change);
    this.memory.setKV('personality', JSON.stringify(this.traits));
  }

  onDeath() { this.adjust({ caution: 0.05, curiosity: -0.02 }); }

  onChat() { this.adjust({ sociability: 0.005 }); }

  onDiscovery() { this.adjust({ curiosity: 0.01, caution: -0.005 }); }

  describe(avgChars) {
    const level = (v) => (v > 0.66 ? 'tinggi' : v < 0.33 ? 'rendah' : 'sedang');
    const style = avgChars > 60 ? 'Pemain ini suka pesan panjang; boleh sedikit lebih detail.' : 'Balas santai dan ringkas.';
    return `Sifat: rasa ingin tahu ${level(this.traits.curiosity)}, keramahan ${level(this.traits.sociability)}, `
      + `kehati-hatian ${level(this.traits.caution)}. ${style}`;
  }
}

module.exports = { Personality };
