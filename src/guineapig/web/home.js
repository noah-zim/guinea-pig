"use strict";
// Pip's Sleep Lab: the dashboard home page. An animated lab scene for the kids.
// Pip runs a loop (brew a potion, poof, snack, nap, popcorn awake) and reacts to clicks.
(function () {
  const NS = "http://www.w3.org/2000/svg";
  const STOP = Symbol("stop");
  const reduced = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const bez = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

  // ---------- sound: tiny synth, no files ----------
  const Sound = {
    ctx: null, out: null, on: store.get("gp-lab-sound", true),
    unlock() {
      try {
        if (!this.ctx) {
          const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
          this.ctx = new C(); this.out = this.ctx.createGain(); this.out.gain.value = 0.7; this.out.connect(this.ctx.destination);
        }
        if (this.ctx.state === "suspended") this.ctx.resume();
      } catch { /* no audio */ }
    },
    env(g, t, peak, dur) {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    },
    osc(type, f0, steps, dur, peak, delay = 0) {
      const c = this.ctx, t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.setValueAtTime(f0, t);
      for (const [f, at] of steps) o.frequency.exponentialRampToValueAtTime(f, t + at);
      this.env(g, t, peak, dur); o.connect(g).connect(this.out); o.start(t); o.stop(t + dur + 0.05);
    },
    noise(dur, type, f0, f1, peak, delay = 0) {
      const c = this.ctx, t = c.currentTime + delay, n = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      s.buffer = buf; f.type = type; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
      this.env(g, t, peak, dur); s.connect(f).connect(g).connect(this.out); s.start(t); s.stop(t + dur + 0.05);
    },
    play(name) {
      if (!this.on || !this.ctx || this.ctx.state !== "running") return;
      try { SFX[name](this); } catch { /* ignore */ }
    },
  };
  const SFX = {
    wheek: (s) => { s.osc("sine", 800, [[1900, 0.1], [1500, 0.2]], 0.24, 0.16); s.osc("sine", 850, [[2050, 0.1], [1600, 0.2]], 0.24, 0.16, 0.28); },
    squeak: (s) => s.osc("sine", 1200, [[2300, 0.07]], 0.1, 0.12),
    blup: (s) => s.osc("sine", 260, [[720, 0.1]], 0.14, 0.22),
    pop: (s) => s.osc("triangle", 480, [[1150, 0.06]], 0.09, 0.2),
    boing: (s) => s.osc("sine", 220, [[640, 0.12]], 0.18, 0.1),
    poof: (s) => { s.noise(0.7, "lowpass", 1600, 120, 0.5); s.osc("sine", 150, [[45, 0.35]], 0.4, 0.3); },
    ding: (s) => { s.osc("triangle", 1568, [], 0.7, 0.14); s.osc("sine", 2093, [], 0.6, 0.08, 0.03); },
    crunch: (s) => { for (let i = 0; i < 3; i++) s.noise(0.05, "bandpass", 2600, 1700, 0.35, i * 0.07); },
    clunk: (s) => { s.osc("sine", 170, [[60, 0.12]], 0.16, 0.3); s.noise(0.04, "highpass", 3000, 2000, 0.15); },
    ring: (s) => { for (let i = 0; i < 16; i++) s.osc("square", i % 2 ? 1300 : 1050, [], 0.045, 0.04, i * 0.055); },
    yawn: (s) => s.osc("sine", 480, [[680, 0.25], [230, 0.9]], 1.0, 0.1),
    whoosh: (s) => s.noise(0.45, "bandpass", 400, 2600, 0.14),
    tweet: (s) => { s.osc("sine", 2400, [[3300, 0.06]], 0.08, 0.07); s.osc("sine", 2600, [[3500, 0.06]], 0.08, 0.07, 0.13); },
    sparkle: (s) => [1760, 2349, 2637, 3136].forEach((f, i) => s.osc("triangle", f, [], 0.25, 0.06, i * 0.06)),
  };
  const snd = (n) => Sound.play(n);
  document.addEventListener("pointerdown", () => Sound.unlock(), { capture: true });
  document.addEventListener("keydown", () => Sound.unlock(), { capture: true });

  // ---------- shapes ----------
  const INK = "#17333A";
  const BODY = "M22 110 C22 68 56 46 100 46 C144 46 178 68 178 110 C178 142 146 160 100 160 C54 160 22 142 22 110Z";
  const STAR = `<path d="M0 -12 L3.5 -4 L12 -3.5 L5.5 2 L7.5 11 L0 6 L-7.5 11 L-5.5 2 L-12 -3.5 L-3.5 -4Z" fill="#FFD45A" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const SLICE = `<circle r="10" fill="#F08A2C" stroke="${INK}" stroke-width="2.5"/><circle r="4.5" fill="#F6B35C"/>`;
  const MOON = `<path d="M3 -12 A12 12 0 1 0 3 12 A9 9 0 1 1 3 -12Z" fill="#FFF3B0" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const CARROT = `<path d="M0 -10 q-8 -10 -12 -9 M0 -10 q-1 -12 2 -16 M0 -10 q7 -9 11 -8" stroke="#2F9E6A" stroke-width="3.5" fill="none" stroke-linecap="round"/><path d="M-8 -8 Q0 -13 8 -8 L1.5 20 Q0 22 -1.5 20 Z" fill="#F08A2C" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/><path d="M-3 -1 h4 M-1 7 h3" stroke="#B4561C" stroke-width="2" stroke-linecap="round"/>`;
  const HEART = `<path d="M0 7 C-11 -1 -9 -12 0 -5 C9 -12 11 -1 0 7Z" fill="#F28C9A" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>`;
  const btn = (act, label, extra = "") => `data-act="${act}" role="button" tabindex="0" aria-label="${label}" ${extra}`;

  const PIP = `
  <g id="pip" class="pip" data-eyes="open" data-mouth="smile" data-goggles="up" data-item="board" data-paw="rest" data-soot="off" data-ears="up" data-look="side" style="transform:translate(505px,560px)">
    <ellipse class="pip-shadow" cx="0" cy="2" rx="78" ry="10" fill="${INK}" opacity=".13"/>
    <g class="pip-flip" style="transform:scaleX(-1)">
      <g class="pip-jump" ${btn("pip", "Pip the guinea pig. Click to say hi.")}>
        <g class="pip-breath">
          <g transform="scale(1.35) translate(-100 -167)">
            <g class="ear ear-l"><g transform="rotate(-28 52 62)"><ellipse cx="52" cy="62" rx="17" ry="13" fill="#C56E2A"/><ellipse cx="52" cy="63" rx="9" ry="6" fill="#F28C9A" opacity=".85"/></g></g>
            <g class="ear ear-r"><g transform="rotate(28 148 62)"><ellipse cx="148" cy="62" rx="17" ry="13" fill="#C56E2A"/><ellipse cx="148" cy="63" rx="9" ry="6" fill="#F28C9A" opacity=".85"/></g></g>
            <ellipse class="foot foot-l" cx="68" cy="160" rx="14" ry="7" fill="#C56E2A"/>
            <ellipse class="foot foot-r" cx="132" cy="160" rx="14" ry="7" fill="#C56E2A"/>
            <path d="${BODY}" fill="#E5873A"/>
            <path clip-path="url(#pip-clip)" d="M14 70 C46 52 84 62 80 102 C78 132 52 152 14 156Z" fill="#8A5230"/>
            <path clip-path="url(#pip-clip)" d="M91 44 C95 70 87 88 90 106 L110 106 C113 88 105 70 109 44Z" fill="#FFFFFF"/>
            <path class="frazzle" d="M58 56 l-9 -13 M74 49 l-4 -15 M92 46 l-1 -16 M108 46 l2 -16 M126 49 l5 -15 M142 56 l9 -13" stroke="#8A5230" stroke-width="5" stroke-linecap="round"/>
            <ellipse cx="60" cy="116" rx="10" ry="6" fill="#F4A3A8" opacity=".55"/>
            <ellipse cx="140" cy="116" rx="10" ry="6" fill="#F4A3A8" opacity=".55"/>
            <g class="soot" fill="#4A4A4A">
              <ellipse cx="60" cy="112" rx="14" ry="9" opacity=".45"/><ellipse cx="141" cy="109" rx="12" ry="8" opacity=".45"/>
              <ellipse cx="102" cy="133" rx="15" ry="6" opacity=".35"/><ellipse cx="122" cy="142" rx="8" ry="5" opacity=".4"/><circle cx="82" cy="138" r="4" opacity=".4"/>
            </g>
            <g class="eyes-open"><g class="look"><g class="blink">
              <circle cx="76" cy="98" r="7.5" fill="${INK}"/><circle cx="124" cy="98" r="7.5" fill="${INK}"/>
              <circle cx="73.4" cy="95.4" r="2.6" fill="#fff"/><circle cx="121.4" cy="95.4" r="2.6" fill="#fff"/>
            </g></g></g>
            <path class="eyes-closed" d="M68 97 Q76 104 84 97 M116 97 Q124 104 132 97" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>
            <path class="eyes-happy" d="M68 101 Q76 91 84 101 M116 101 Q124 91 132 101" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>
            <path d="M94 110 Q100 106 106 110 Q100 117 94 110Z" fill="#F28C9A"/>
            <path class="m-smile" d="M100 115 L100 119 M92 120 Q96 124 100 119 Q104 124 108 120" stroke="${INK}" stroke-width="2.4" fill="none" stroke-linecap="round"/>
            <g class="m-open"><ellipse cx="100" cy="123" rx="6" ry="6.5" fill="#7A2E2E" stroke="${INK}" stroke-width="2"/><ellipse cx="100" cy="126.5" rx="3.6" ry="2.2" fill="#F28C9A"/></g>
            <g class="m-yawn"><ellipse cx="100" cy="126" rx="8.5" ry="11" fill="#7A2E2E" stroke="${INK}" stroke-width="2"/><ellipse cx="100" cy="132" rx="5" ry="3" fill="#F28C9A"/></g>
            <g clip-path="url(#pip-clip)"><path class="strap" d="M20 82 Q100 56 180 82" stroke="${INK}" stroke-width="6" fill="none"/></g>
            <g class="lenses">
              <circle cx="81" cy="70" r="14" fill="#BFE0FF" fill-opacity=".5" stroke="${INK}" stroke-width="4.5"/>
              <circle cx="119" cy="70" r="14" fill="#BFE0FF" fill-opacity=".5" stroke="${INK}" stroke-width="4.5"/>
              <path d="M95 70 h10" stroke="${INK}" stroke-width="4"/>
              <path d="M75 64 Q78 60 83 60 M113 64 Q116 60 121 60" stroke="#fff" stroke-width="2.5" fill="none" stroke-linecap="round"/>
            </g>
            <ellipse class="paw-b" cx="54" cy="142" rx="10" ry="8" fill="#E5873A" stroke="#C56E2A" stroke-width="2.5"/>
            <g class="paw-f">
              <g class="it it-board" transform="rotate(12 160 130)"><rect x="142" y="106" width="38" height="50" rx="5" fill="#C99B6A" stroke="${INK}" stroke-width="3.5"/><rect x="148" y="114" width="26" height="36" rx="2" fill="#fff"/><rect x="153" y="101" width="16" height="9" rx="3" fill="${INK}"/><path d="M152 124h18M152 132h18M152 140h11" stroke="#4C8DF6" stroke-width="2.6" stroke-linecap="round"/></g>
              <g class="it it-star" transform="translate(150 124)">${STAR}</g>
              <g class="it it-slice" transform="translate(150 124)">${SLICE}</g>
              <g class="it it-moon" transform="translate(150 124)">${MOON}</g>
              <g class="it it-carrot" transform="translate(150 120)"><g class="bite">${CARROT}</g></g>
              <ellipse cx="146" cy="142" rx="10" ry="8" fill="#E5873A" stroke="#C56E2A" stroke-width="2.5"/>
            </g>
          </g>
        </g>
      </g>
    </g>
  </g>`;

  const twinkles = [[905, 105], [935, 150], [962, 98], [1018, 200], [1085, 225], [930, 235], [1098, 95], [975, 180]]
    .map(([x, y], i) => `<circle class="twinkle" cx="${x}" cy="${y}" r="${i % 3 ? 2 : 3}" fill="#FFF3B0" style="animation-delay:${-i * 0.37}s"/>`).join("");
  const bubbles = (xs, y, cls = "bub") => xs.map((x, i) => `<circle class="${cls}" cx="${x}" cy="${y}" r="${3 + (i % 3)}" fill="#fff" fill-opacity=".75" style="animation-delay:${-i * 0.43}s"/>`).join("");

  function sceneSVG(exp, carrots) {
    return `
<svg class="lab" id="lab" viewBox="0 0 1200 680" role="group" aria-label="Pip's lab, an animated scene">
  <defs>
    <clipPath id="pip-clip"><path d="${BODY}"/></clipPath>
    <clipPath id="win-clip"><rect x="880" y="80" width="230" height="190" rx="12"/></clipPath>
    <clipPath id="flask-clip"><circle cx="360" cy="416" r="28"/></clipPath>
    <clipPath id="erl-clip"><path d="M165 345 h20 v42 l40 60 q4 9 -7 9 h-86 q-11 0 -7 -9 l40 -60z"/></clipPath>
    <clipPath id="gear-clip"><circle cx="730" cy="430" r="28"/></clipPath>
    <radialGradient id="lamp-glow"><stop offset="0" stop-color="#FFE58A" stop-opacity=".55"/><stop offset="1" stop-color="#FFE58A" stop-opacity="0"/></radialGradient>
    <radialGradient id="nl-glow"><stop offset="0" stop-color="#FFD6A0" stop-opacity=".55"/><stop offset="1" stop-color="#FFD6A0" stop-opacity="0"/></radialGradient>
    <pattern id="tiles" width="64" height="64" patternUnits="userSpaceOnUse"><rect width="64" height="64" fill="#EEF8F4"/><path d="M64 0 H0 V64" fill="none" stroke="#DDF1EA" stroke-width="2"/></pattern>
    <pattern id="planks" width="160" height="40" patternUnits="userSpaceOnUse"><rect width="160" height="40" fill="#E8C597"/><path d="M0 39 H160 M50 0 V20 M130 20 V40 M0 19.5 H160" stroke="#D4AC78" stroke-width="2"/></pattern>
  </defs>

  <!-- room -->
  <rect width="1200" height="600" fill="url(#tiles)"/>
  <rect y="470" width="1200" height="130" fill="#DDF1EA"/>
  <rect y="466" width="1200" height="8" fill="#C7E6DA"/>
  <rect y="600" width="1200" height="80" fill="url(#planks)"/>
  <rect y="596" width="1200" height="6" fill="#C99B6A"/>

  <!-- window -->
  <g class="window" ${btn("window", "Window. Click to see what flies by.")}>
    <rect x="876" y="76" width="238" height="198" rx="16" fill="#fff" stroke="${INK}" stroke-width="5"/>
    <g clip-path="url(#win-clip)">
      <rect x="880" y="80" width="230" height="190" fill="#BFE0FF"/>
      <circle cx="1062" cy="130" r="24" fill="#FFD45A"/>
      <g class="cloud"><path d="M900 205 a18 18 0 0 1 30 -12 a22 22 0 0 1 40 6 a15 15 0 0 1 4 30 h-66 a14 14 0 0 1 -8 -24z" fill="#fff"/></g>
      <g class="cloud" style="animation-delay:-21s"><path d="M930 130 a14 14 0 0 1 24 -9 a17 17 0 0 1 31 5 a12 12 0 0 1 3 23 h-52 a11 11 0 0 1 -6 -19z" fill="#fff"/></g>
      <g class="sky-night">
        <rect x="880" y="80" width="230" height="190" fill="#1C2756"/>
        <circle cx="1052" cy="130" r="22" fill="#FFF3B0"/><circle cx="1063" cy="122" r="19" fill="#1C2756"/>
        ${twinkles}
      </g>
      <g class="flyers"></g>
    </g>
    <path d="M995 80 V270 M880 175 H1110" stroke="${INK}" stroke-width="5"/>
    <rect x="866" y="268" width="258" height="14" rx="5" fill="#C99B6A" stroke="${INK}" stroke-width="3"/>
  </g>
  <g class="cactus">
    <path d="M890 268 l4 -24 h24 l4 24z" fill="#E5873A" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    <rect x="898" y="208" width="16" height="38" rx="8" fill="#3FBF8A" stroke="${INK}" stroke-width="3"/>
    <path d="M898 228 h-6 a5 5 0 0 1 -5 -5 v-8 M914 222 h6 a5 5 0 0 0 5 -5 v-6" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>
  </g>
  <g class="clock" ${btn("clock", "Alarm clock. Click to ring it.")}>
    <g class="clock-shake">
      <path d="M1068 262 l-6 7 M1092 262 l6 7" stroke="${INK}" stroke-width="4" stroke-linecap="round"/>
      <circle cx="1065" cy="227" r="7" fill="#FFD45A" stroke="${INK}" stroke-width="3"/>
      <circle cx="1095" cy="227" r="7" fill="#FFD45A" stroke="${INK}" stroke-width="3"/>
      <circle cx="1080" cy="245" r="20" fill="#E5574A" stroke="${INK}" stroke-width="3.5"/>
      <circle cx="1080" cy="245" r="13" fill="#fff" stroke="${INK}" stroke-width="2"/>
      <path d="M1080 245 V236 M1080 245 h7" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
      <g class="ring-lines"><path d="M1052 222 l-11 -6 M1050 240 h-13 M1108 222 l11 -6 M1110 240 h13" stroke="${INK}" stroke-width="3" stroke-linecap="round"/></g>
    </g>
  </g>

  <!-- chalkboard -->
  <g class="board" ${btn("board", "Chalkboard with Pip's experiment notes")}>
    <rect x="460" y="68" width="340" height="196" rx="12" fill="#C99B6A" stroke="${INK}" stroke-width="4"/>
    <rect x="474" y="82" width="312" height="160" rx="6" fill="#2E4A44"/>
    <g fill="none" stroke="#F3F7F5" stroke-width="3" stroke-linecap="round" opacity=".88">
      <path d="M494 178 q14 -34 28 0 t28 0 t28 0 t28 0"/>
      <circle cx="738" cy="150" r="28"/><path d="M716 130 l-8 -11 M760 130 l8 -11"/>
      <path d="M730 160 q8 6 16 0"/><path d="M722 140 l-4 -4 M754 140 l4 -4" opacity=".6"/>
    </g>
    <circle cx="729" cy="147" r="3" fill="#F3F7F5"/><circle cx="747" cy="147" r="3" fill="#F3F7F5"/>
    <text x="494" y="116" font-size="22" fill="#F3F7F5">Experiment #<tspan class="chalk-exp">${exp}</tspan></text>
    <text x="628" y="172" font-size="20" fill="#F3F7F5" opacity=".85">zZz</text>
    <text x="494" y="228" font-size="20" fill="#F3F7F5">Carrots eaten: <tspan class="chalk-carrots">${carrots}</tspan></text>
    <rect x="560" y="262" width="140" height="8" rx="3" fill="#A87C4F" stroke="${INK}" stroke-width="2"/>
    <rect x="580" y="256" width="20" height="6" rx="2" fill="#fff"/><rect x="640" y="257" width="14" height="5" rx="2" fill="#F4A3A8"/>
  </g>

  <!-- shelves -->
  <g class="shelves">
    <rect x="34" y="168" width="340" height="12" rx="4" fill="#C99B6A" stroke="${INK}" stroke-width="3"/>
    <rect x="34" y="278" width="340" height="12" rx="4" fill="#C99B6A" stroke="${INK}" stroke-width="3"/>
    <g ${btn("jar", "Jar of hay", 'data-line="hay"')}>
      <rect x="52" y="108" width="52" height="60" rx="10" fill="#fff" fill-opacity=".7" stroke="${INK}" stroke-width="3"/>
      <path d="M58 160 q10 -14 20 -4 q8 -16 20 0 M60 148 l12 -8 M86 150 l10 -10" stroke="#E2B43C" stroke-width="3" fill="none" stroke-linecap="round"/>
      <rect x="48" y="100" width="60" height="12" rx="4" fill="#2F6FD6" stroke="${INK}" stroke-width="3"/>
      <rect x="62" y="124" width="32" height="16" rx="3" fill="#FFF6D6" stroke="${INK}" stroke-width="2"/>
      <text x="78" y="137" font-size="11" text-anchor="middle" fill="${INK}">HAY</text>
    </g>
    <g ${btn("jar", "Pink potion bottle", 'data-line="pink"')}>
      <rect x="142" y="106" width="16" height="24" fill="#fff" stroke="${INK}" stroke-width="3"/>
      <rect x="140" y="98" width="20" height="10" rx="3" fill="#C99B6A" stroke="${INK}" stroke-width="2.5"/>
      <circle cx="150" cy="146" r="22" fill="#F28C9A" stroke="${INK}" stroke-width="3"/>
      <path d="M138 140 q2 -8 9 -11" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/>
    </g>
    <g ${btn("jar", "Books", 'data-line="books"')}>
      <rect x="190" y="112" width="20" height="56" rx="2" fill="#2F6FD6" stroke="${INK}" stroke-width="3"/>
      <rect x="212" y="120" width="18" height="48" rx="2" fill="#E5873A" stroke="${INK}" stroke-width="3"/>
      <rect x="236" y="116" width="18" height="52" rx="2" fill="#7C6BC4" stroke="${INK}" stroke-width="3" transform="rotate(12 245 168)"/>
      <path d="M195 126 h10 M216 132 h10" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>
    </g>
    <g ${btn("jar", "Lab plant", 'data-line="plant"')}>
      <ellipse cx="312" cy="118" rx="10" ry="18" fill="#3FBF8A" stroke="${INK}" stroke-width="3" transform="rotate(-30 312 134)"/>
      <ellipse cx="332" cy="114" rx="10" ry="20" fill="#3FBF8A" stroke="${INK}" stroke-width="3" transform="rotate(25 332 134)"/>
      <ellipse cx="322" cy="110" rx="9" ry="20" fill="#2F9E6A" stroke="${INK}" stroke-width="3"/>
      <path d="M302 136 h40 l-5 32 h-30z" fill="#E5873A" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
    </g>
    <g ${btn("jar", "Jar of bottled sleep", 'data-line="zzz"')}>
      <rect x="56" y="204" width="64" height="74" rx="12" fill="#1C2756" stroke="${INK}" stroke-width="3"/>
      <circle class="twinkle" cx="72" cy="226" r="3" fill="#FFF3B0"/><circle class="twinkle" cx="100" cy="240" r="2.5" fill="#FFF3B0" style="animation-delay:-.8s"/>
      <circle class="twinkle" cx="80" cy="262" r="2" fill="#FFF3B0" style="animation-delay:-1.5s"/>
      <text x="96" y="226" font-size="13" fill="#FFF3B0">z</text>
      <rect x="52" y="196" width="72" height="12" rx="4" fill="#E5873A" stroke="${INK}" stroke-width="3"/>
      <rect x="66" y="246" width="44" height="16" rx="3" fill="#FFF6D6" stroke="${INK}" stroke-width="2"/>
      <text x="88" y="258" font-size="11" text-anchor="middle" fill="${INK}">ZZZ</text>
    </g>
    <g ${btn("glass", "Yellow beaker")}>
      <path class="liq" d="M153 246 h34 v28 q0 4 -4 4 h-26 q-4 0 -4 -4z" fill="#FFD45A"/>
      <path d="M150 220 h40 v54 q0 4 -4 4 h-32 q-4 0 -4 -4z" fill="#fff" fill-opacity=".3" stroke="${INK}" stroke-width="3"/>
      <path d="M176 232 h10 M176 244 h10" stroke="${INK}" stroke-width="2" opacity=".5"/>
    </g>
    <g ${btn("glass", "Little green flask")}>
      <circle class="liq" cx="234" cy="260" r="15" fill="#3FBF8A"/>
      <rect x="228" y="222" width="12" height="22" fill="#fff" stroke="${INK}" stroke-width="3"/>
      <circle cx="234" cy="258" r="18" fill="#fff" fill-opacity=".25" stroke="${INK}" stroke-width="3"/>
    </g>
    <g ${btn("jar", "Microscope", 'data-line="scope"')}>
      <rect x="290" y="268" width="56" height="10" rx="3" fill="${INK}"/>
      <path d="M332 268 v-30 q0 -14 -14 -14" stroke="${INK}" stroke-width="7" fill="none" stroke-linecap="round"/>
      <rect x="300" y="200" width="16" height="40" rx="4" fill="#A9CDF2" stroke="${INK}" stroke-width="3" transform="rotate(-25 308 220)"/>
      <rect x="300" y="248" width="34" height="6" rx="2" fill="#8A97A0" stroke="${INK}" stroke-width="2"/>
    </g>
  </g>

  <!-- lamp -->
  <g class="lamp-wrap" ${btn("lamp", "Lamp. Click to flick the lights.")}>
    <g class="lamp">
      <path d="M410 0 V66" stroke="${INK}" stroke-width="3"/>
      <circle class="glow" cx="410" cy="112" r="150" fill="url(#lamp-glow)"/>
      <path d="M384 100 L392 66 H428 L436 100Z" fill="#2F6FD6" stroke="${INK}" stroke-width="4" stroke-linejoin="round"/>
      <circle class="bulb" cx="410" cy="106" r="10" fill="#FFE58A" stroke="${INK}" stroke-width="3"/>
    </g>
  </g>

  <!-- bench -->
  <g class="bench">
    <rect x="46" y="470" width="16" height="130" fill="#B9875A" stroke="${INK}" stroke-width="3"/>
    <rect x="398" y="470" width="16" height="130" fill="#B9875A" stroke="${INK}" stroke-width="3"/>
    <rect x="46" y="548" width="368" height="10" fill="#B9875A" stroke="${INK}" stroke-width="3"/>
    <path d="M96 506 q-8 -14 -2 -20 M100 506 q2 -16 8 -18 M128 506 q-6 -14 0 -20 M134 506 q4 -14 10 -16 M160 506 q-4 -16 4 -20 M166 506 q6 -12 12 -12" stroke="#2F9E6A" stroke-width="4" fill="none" stroke-linecap="round"/>
    <rect x="74" y="504" width="120" height="44" rx="4" fill="#C99B6A" stroke="${INK}" stroke-width="3"/>
    <text x="134" y="532" font-size="14" text-anchor="middle" fill="${INK}">CARROTS</text>
    <rect x="240" y="512" width="110" height="36" rx="8" fill="#F2C95B" stroke="#B98E2E" stroke-width="3"/>
    <path d="M252 522 h30 M290 530 h46 M258 540 h40" stroke="#C99B3A" stroke-width="3" stroke-linecap="round"/>
    <rect x="30" y="456" width="400" height="18" rx="6" fill="#C99B6A" stroke="${INK}" stroke-width="4"/>
  </g>
  <g ${btn("glass", "Tall blue cylinder")}>
    <rect class="liq" x="72" y="376" width="30" height="78" fill="#4C8DF6"/>
    <rect x="70" y="326" width="34" height="130" rx="6" fill="#fff" fill-opacity=".3" stroke="${INK}" stroke-width="3.5"/>
    <path d="M90 350 h10 M90 370 h10 M90 390 h10 M90 410 h10" stroke="${INK}" stroke-width="2" opacity=".5"/>
  </g>
  <g ${btn("glass", "Green bubbling flask")}>
    <g clip-path="url(#erl-clip)"><rect class="liq" x="120" y="404" width="110" height="60" fill="#3FBF8A"/>${bubbles([150, 168, 186, 204, 160, 196], 448)}</g>
    <path d="M165 345 h20 v42 l40 60 q4 9 -7 9 h-86 q-11 0 -7 -9 l40 -60z" fill="#fff" fill-opacity=".25" stroke="${INK}" stroke-width="3.5" stroke-linejoin="round"/>
  </g>
  <g class="coil" pointer-events="none">
    <path id="coil" d="M175 343 V300 C175 284 166 278 156 278 C142 278 140 298 150 298 C160 298 156 278 140 278 C126 278 124 298 134 298 C144 298 140 278 124 278 H104 C92 278 87 290 87 304 V328" fill="none" stroke="${INK}" stroke-width="10" stroke-linecap="round"/>
    <path d="M175 343 V300 C175 284 166 278 156 278 C142 278 140 298 150 298 C160 298 156 278 140 278 C126 278 124 298 134 298 C144 298 140 278 124 278 H104 C92 278 87 290 87 304 V328" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
    <path class="flow" d="M175 343 V300 C175 284 166 278 156 278 C142 278 140 298 150 298 C160 298 156 278 140 278 C126 278 124 298 134 298 C144 298 140 278 124 278 H104 C92 278 87 290 87 304 V328" fill="none" stroke="#3FBF8A" stroke-width="3" stroke-linecap="round"/>
    <rect x="161" y="339" width="28" height="8" rx="3" fill="#fff" stroke="${INK}" stroke-width="3"/>
  </g>
  <g class="rack">
    <rect x="240" y="404" width="6" height="46" fill="#B9875A" stroke="${INK}" stroke-width="2"/>
    <rect x="310" y="404" width="6" height="46" fill="#B9875A" stroke="${INK}" stroke-width="2"/>
    ${[[254, "#F28C9A", "Pink"], [276, "#FFD45A", "Yellow"], [298, "#C38BEA", "Purple"]].map(([x, c, n]) => `
    <g ${btn("glass", `${n} test tube`)}>
      <rect class="liq" x="${x - 6}" y="412" width="12" height="38" rx="6" fill="${c}"/>
      <rect x="${x - 8}" y="378" width="16" height="74" rx="8" fill="#fff" fill-opacity=".3" stroke="${INK}" stroke-width="3"/>
    </g>`).join("")}
    <rect x="236" y="404" width="84" height="10" rx="3" fill="#C99B6A" stroke="${INK}" stroke-width="3"/>
    <rect x="232" y="446" width="92" height="10" rx="3" fill="#C99B6A" stroke="${INK}" stroke-width="3"/>
  </g>
  <g class="potion" ${btn("potion", "Pip's potion flask")}>
    <rect x="322" y="446" width="76" height="10" rx="3" fill="#8A97A0" stroke="${INK}" stroke-width="3"/>
    <rect class="heat" x="334" y="443" width="52" height="4" rx="2" fill="#F08A2C"/>
    <g class="flask">
      <g clip-path="url(#flask-clip)">
        <rect class="flask-liq" x="326" y="400" width="70" height="50" fill="#A9CDF2"/>
        ${bubbles([344, 352, 360, 368, 376, 356], 440)}
      </g>
      <circle cx="360" cy="416" r="30" fill="#fff" fill-opacity=".22" stroke="${INK}" stroke-width="4"/>
      <rect x="350" y="354" width="20" height="36" fill="#fff" stroke="${INK}" stroke-width="4"/>
      <rect x="345" y="348" width="30" height="9" rx="3" fill="#fff" stroke="${INK}" stroke-width="3.5"/>
      <path d="M341 404 q-5 10 -2 22" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/>
    </g>
  </g>
  <g class="stool">
    <rect x="462" y="566" width="10" height="34" fill="#B9875A" stroke="${INK}" stroke-width="3"/>
    <rect x="538" y="566" width="10" height="34" fill="#B9875A" stroke="${INK}" stroke-width="3"/>
    <rect x="452" y="554" width="106" height="14" rx="6" fill="#C99B6A" stroke="${INK}" stroke-width="3.5"/>
  </g>

  <!-- machine -->
  <g class="machine" ${btn("machine", "The Snack-o-Tron. Click for a bonus carrot.")}>
    <rect x="630" y="298" width="36" height="66" fill="#A9CDF2" stroke="${INK}" stroke-width="4"/>
    <rect x="622" y="288" width="52" height="16" rx="6" fill="#2F6FD6" stroke="${INK}" stroke-width="4"/>
    <path d="M760 362 V324" stroke="${INK}" stroke-width="4"/>
    <circle class="antenna" cx="760" cy="316" r="9" fill="#E5574A" stroke="${INK}" stroke-width="3"/>
    <rect x="590" y="360" width="200" height="236" rx="24" fill="#7C6BC4" stroke="${INK}" stroke-width="4"/>
    <rect x="606" y="378" width="168" height="104" rx="14" fill="#EDE9FB" stroke="${INK}" stroke-width="3"/>
    <circle cx="645" cy="430" r="28" fill="#fff" stroke="${INK}" stroke-width="3"/>
    <path d="M626 430 h6 M645 411 v6 M664 430 h-6 M632 417 l4 4 M658 417 l-4 4" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
    <g class="needle"><path d="M645 430 L645 410" stroke="#E5574A" stroke-width="4" stroke-linecap="round"/></g>
    <circle cx="645" cy="430" r="4" fill="${INK}"/>
    <circle cx="730" cy="430" r="30" fill="#BFE0FF" stroke="${INK}" stroke-width="3"/>
    <g clip-path="url(#gear-clip)">
      <g class="gear"><circle cx="718" cy="422" r="14" fill="none" stroke="#E5873A" stroke-width="9" stroke-dasharray="5 4.2"/><circle cx="718" cy="422" r="10" fill="#E5873A"/><circle cx="718" cy="422" r="3.5" fill="#fff"/></g>
      <g class="gear ccw"><circle cx="744" cy="443" r="11" fill="none" stroke="#F2C95B" stroke-width="8" stroke-dasharray="4 3.6"/><circle cx="744" cy="443" r="8" fill="#F2C95B"/><circle cx="744" cy="443" r="3" fill="#fff"/></g>
    </g>
    <g class="lights">${["#E5574A", "#FFD45A", "#3FBF8A", "#4C8DF6", "#F28C9A"].map((c, i) => `<circle cx="${622 + i * 35}" cy="512" r="9" fill="${c}" stroke="${INK}" stroke-width="2.5"/>`).join("")}</g>
    <rect x="620" y="540" width="140" height="32" rx="8" fill="#FFF6D6" stroke="${INK}" stroke-width="3"/>
    <text x="690" y="562" font-size="17" text-anchor="middle" fill="${INK}">SNACK-O-TRON</text>
    <rect x="606" y="592" width="30" height="10" rx="4" fill="${INK}"/><rect x="744" y="592" width="30" height="10" rx="4" fill="${INK}"/>
    <rect x="788" y="504" width="22" height="32" rx="6" fill="#8A97A0" stroke="${INK}" stroke-width="3"/>
    <g class="lever"><path d="M800 520 V452" stroke="${INK}" stroke-width="7" stroke-linecap="round"/><circle cx="800" cy="446" r="12" fill="#E5574A" stroke="${INK}" stroke-width="3.5"/></g>
    <circle cx="800" cy="520" r="5" fill="${INK}"/>
  </g>

  <!-- nap corner -->
  <g class="bed">
    <path d="M1100 308 L1136 288 L1172 308" stroke="${INK}" stroke-width="2.5" fill="none"/><circle cx="1136" cy="288" r="4" fill="${INK}"/>
    <rect x="1088" y="306" width="96" height="40" rx="8" fill="#FFF6D6" stroke="${INK}" stroke-width="3"/>
    <text x="1136" y="333" font-size="18" text-anchor="middle" fill="${INK}">Nap Lab</text>
    <ellipse cx="1122" cy="566" rx="40" ry="20" fill="#A9CDF2" stroke="${INK}" stroke-width="3.5"/>
    <path d="M930 602 Q944 560 1000 554 Q1045 548 1090 554 Q1146 560 1160 602Z" fill="#F2C95B" stroke="#B98E2E" stroke-width="3.5"/>
    <path d="M960 586 l14 -10 M1000 566 l10 -12 M1060 562 l14 -8 M1110 572 l12 -12 M985 590 l-8 -9 M1135 590 l8 -10" stroke="#C99B3A" stroke-width="3" stroke-linecap="round"/>
  </g>

  ${PIP}

  <g class="blanket" pointer-events="none">
    <path d="M948 604 Q954 534 1045 528 Q1136 534 1142 604Z" fill="#F4A3A8" stroke="${INK}" stroke-width="3.5"/>
    <path d="M962 562 Q1045 548 1128 562" stroke="#fff" stroke-width="3" stroke-dasharray="2 10" stroke-linecap="round" fill="none"/>
    <g transform="translate(1000 582) scale(.8)">${STAR}</g><g transform="translate(1092 584) scale(.7)">${STAR}</g>
  </g>

  <rect class="night-overlay" width="1200" height="680" fill="#14204A" pointer-events="none"/>
  <circle class="nl-glow" cx="1045" cy="560" r="150" fill="url(#nl-glow)" pointer-events="none"/>
  <g class="dream" pointer-events="none">
    <circle cx="1050" cy="440" r="5" fill="#fff" stroke="${INK}" stroke-width="2.5"/>
    <circle cx="1042" cy="424" r="7" fill="#fff" stroke="${INK}" stroke-width="2.5"/>
    <circle cx="1030" cy="410" r="9" fill="#fff" stroke="${INK}" stroke-width="2.5"/>
    <path d="M930 380 a24 24 0 0 1 20 -36 a30 30 0 0 1 52 -6 a24 24 0 0 1 30 30 a20 20 0 0 1 -10 38 h-80 a20 20 0 0 1 -12 -26z" fill="#fff" stroke="${INK}" stroke-width="3"/>
    <g class="dream-bob">
      <g transform="translate(958 372) rotate(-35) scale(1.1)">${CARROT}</g>
      <g transform="translate(1002 360) scale(.9)">${STAR}</g>
      <g transform="translate(990 392) scale(.8)">${HEART}</g>
    </g>
  </g>
  <g class="fx" pointer-events="none"></g>
  <g class="say-pos" pointer-events="none" transform="translate(505 392)">
    <g class="say-pop" style="opacity:0">
      <rect class="say-rect" x="-60" y="-60" width="120" height="52" rx="18" fill="#fff" stroke="${INK}" stroke-width="3"/>
      <path class="say-tail" d="M-12 -9.5 L0 10 L12 -9.5" fill="#fff" stroke="${INK}" stroke-width="3" stroke-linejoin="round"/>
      <text class="say-text" x="0" y="-26" font-size="24" text-anchor="middle" fill="${INK}"></text>
    </g>
  </g>
  <rect class="flash" width="1200" height="680" fill="#fff" opacity="0" pointer-events="none"/>
</svg>`;
  }

  // ---------- words ----------
  const QUOTES = ["Wheek!", "Wheek wheek!", "For science!", "Hypothesis: snacks.", "Did you bring a carrot?", "I am 87% fluff.",
    "Safety goggles: ON.", "More carrots needed.", "Popcorn mode!", "Eureka! …I think.", "Hello, lab assistant!", "Data says: you're awesome."];
  const SLEEPY = ["Zzz… five more minutes…", "Mmm… carrot cake…", "Zzz… deep sleep in progress…", "Shh… I'm doing science…"];
  const LINES = {
    hay: ["Hay is for snacking, not for science.", "Hay! My favorite!"],
    pink: ["That one makes you giggle.", "Pink potion. Very fizzy."],
    books: ["I've read those. Twice.", "'Sleep for Guinea Pigs', volume 3."],
    plant: ["Don't nibble the lab plant, Pip…", "It's growing! Like my teeth."],
    zzz: ["Careful! That's bottled sleep.", "Shh! The Zs might escape."],
    scope: ["Enhance!", "I see… tiny dreams."],
  };
  const FACTS = [
    "Happy guinea pigs jump straight up. It's called popcorning!",
    "A guinea pig's teeth never stop growing. That's why Pip loves carrots.",
    "Guinea pigs say “wheek!” when they think a snack is coming.",
    "Guinea pigs can sleep with their eyes open. Pip likes them closed.",
    "Guinea pigs take lots of short naps, day and night.",
  ];
  const NIGHT_FACTS = [
    "Your deepest sleep usually comes early in the night.",
    "Deep sleep is when the body does a lot of its repair work.",
    "Sleep comes in waves called cycles, about 90 minutes each.",
  ];
  const INGREDIENTS = [
    { kind: "star", shape: STAR, color: "#FFD45A", label: "a pinch of stardust" },
    { kind: "slice", shape: SLICE, color: "#F6A04C", label: "one carrot slice" },
    { kind: "moon", shape: MOON, color: "#C38BEA", label: "a little moonbeam" },
  ];
  const RAINBOW = ["#F28C9A", "#FFD45A", "#3FBF8A", "#4C8DF6", "#C38BEA", "#F6A04C"];
  const BENCH = { x: 505, y: 560 }, FLOOR = 600, NEAR_BENCH = 585, MACHINE_X = 860, BED_X = 1045;
  const FLASK_MOUTH = { x: 360, y: 352 }, CHIMNEY = { x: 648, y: 288 }, FLASK_BASE = "#A9CDF2";

  // ---------- state ----------
  let gen = 0;
  let S = null;
  const alive = (g) => g === gen && S && S.svg.isConnected;
  const sleep = (g, ms) => new Promise((res, rej) => setTimeout(() => (alive(g) ? res() : rej(STOP)), ms));
  const set = (k, v) => { S.pipEl.dataset[k] = v; };

  function tween(ms, fn, e = ease) {
    return new Promise((res) => {
      const t0 = performance.now();
      const f = (now) => { const t = Math.min(1, (now - t0) / ms); fn(e(t), t); if (t < 1) requestAnimationFrame(f); else res(); };
      requestAnimationFrame(f);
    });
  }
  function spawn(html, parent = S.fx) {
    const el = document.createElementNS(NS, "g");
    el.innerHTML = html; parent.appendChild(el); return el;
  }
  function svgEl(tag, attrs, parent) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    parent.appendChild(el); return el;
  }

  function caption(text) {
    const el = S.caption; el.classList.add("swap");
    setTimeout(() => { el.textContent = text; el.classList.remove("swap"); }, 180);
  }
  function say(text, ms = 2000) {
    const P = S.pip;
    S.sayText.textContent = text;
    let w = 120;
    try { w = Math.max(90, S.sayText.getComputedTextLength() + 44); } catch { /* not rendered */ }
    S.sayRect.setAttribute("x", -w / 2); S.sayRect.setAttribute("width", w);
    const x = Math.min(1188 - w / 2, Math.max(12 + w / 2, P.x)), y = P.y - 172;
    S.sayPos.setAttribute("transform", `translate(${x} ${y})`);
    S.sayTail.setAttribute("transform", `translate(${Math.max(-w / 2 + 22, Math.min(w / 2 - 22, P.x - x))} 0)`);
    S.sayPop.getAnimations().forEach((a) => a.cancel());
    S.sayPop.style.opacity = "1";
    if (!reduced) S.sayPop.animate([{ transform: "scale(.5)" }, { transform: "scale(1.06)", offset: 0.6 }, { transform: "scale(1)" }], { duration: 260, easing: "ease-out" });
    clearTimeout(S.sayT);
    S.sayT = setTimeout(hideSay, ms);
  }
  function hideSay() { if (S) S.sayPop.style.opacity = "0"; }

  function face(dir) {
    S.pip.dir = dir || 1;
    S.flip.style.transform = `scaleX(${dir || 1})`;
    set("look", dir ? "side" : "front");
  }
  const tr = (x, y) => `translate(${x}px, ${y}px)`;
  async function move(g, x, y, ms, easing = "ease-in-out", mid = null) {
    const P = S.pip, from = tr(P.x, P.y), to = tr(x, y);
    const kf = mid ? [{ transform: from }, { transform: tr(mid.x, mid.y), offset: 0.5 }, { transform: to }] : [{ transform: from }, { transform: to }];
    const a = S.pipEl.animate(kf, { duration: ms, easing, fill: "forwards" });
    await a.finished.catch(() => {});
    S.pipEl.style.transform = to; a.cancel();
    P.x = x; P.y = y;
    if (!alive(g)) throw STOP;
  }
  async function walkTo(g, x) {
    const P = S.pip; if (Math.abs(x - P.x) < 1) return;
    hideSay(); face(Math.sign(x - P.x));
    S.jump.classList.add("walking");
    try { await move(g, x, FLOOR, Math.max(400, Math.abs(x - P.x) * 4.2)); } finally { S.jump.classList.remove("walking"); }
  }
  async function hopTo(g, x, y) {
    const P = S.pip; hideSay();
    if (x !== P.x) face(Math.sign(x - P.x));
    snd("boing");
    await move(g, x, y, 460, "ease-in-out", { x: (P.x + x) / 2, y: Math.min(P.y, y) - 55 });
  }
  // Where the item in Pip's front paw is, in scene coordinates, for a paw offset (in Pip units).
  const itemWorld = (dx, dy) => ({ x: S.pip.x + S.pip.dir * (150 + dx - 100) * 1.35, y: S.pip.y + (124 + dy - 167) * 1.35 });

  // ---------- effects ----------
  async function toss(shape, a, b, ms = 650, h = 110, spin = 540) {
    const el = spawn(shape);
    const c = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - h };
    await tween(ms, (_, t) => el.setAttribute("transform", `translate(${bez(a.x, c.x, b.x, t)} ${bez(a.y, c.y, b.y, t)}) rotate(${t * spin}) scale(${1.3 - 0.5 * t})`));
    el.remove();
  }
  function particles(n, at, make, { up = 320, spread = 260, g = 900, ms = 900, angle = [-160, -20] } = {}) {
    for (let i = 0; i < n; i++) {
      const el = make(i);
      const ang = (angle[0] + Math.random() * (angle[1] - angle[0])) * Math.PI / 180;
      const sp = up * (0.6 + Math.random() * 0.6), vx = Math.cos(ang) * sp * (spread / up), vy = Math.sin(ang) * sp;
      const rot = (Math.random() - 0.5) * 720, T = ms / 1000;
      tween(ms, (_, t) => {
        const s = t * T;
        el.setAttribute("transform", `translate(${at.x + vx * s} ${at.y + vy * s + 0.5 * g * s * s}) rotate(${rot * t})`);
        el.setAttribute("opacity", t > 0.7 ? (1 - t) / 0.3 : 1);
      }, (t) => t).then(() => el.remove());
    }
  }
  const CONF = ["#FFD45A", "#F28C9A", "#4C8DF6", "#3FBF8A", "#C38BEA", "#E5873A"];
  function confetti(at) {
    particles(12, at, (i) => spawn(i % 2 ? `<g transform="scale(.7)">${STAR.replace("#FFD45A", CONF[i % 6])}</g>` : `<circle r="5" fill="${CONF[i % 6]}" stroke="${INK}" stroke-width="1.5"/>`));
  }
  function splash(at, color) {
    particles(6, at, () => spawn(`<circle r="4.5" fill="${color}" stroke="${INK}" stroke-width="1.5"/>`), { up: 260, spread: 120, ms: 650, angle: [-130, -50] });
  }
  function crumbs() {
    const m = { x: S.pip.x, y: S.pip.y - 60 };
    particles(3, m, () => spawn(`<circle r="3" fill="#F08A2C"/>`), { up: 120, spread: 160, ms: 700, angle: [-170, -10] });
  }
  function floatUp(html, at, ms = 1400, dy = 90) {
    const el = spawn(html);
    tween(ms, (_, t) => {
      el.setAttribute("transform", `translate(${at.x + Math.sin(t * 9) * 6} ${at.y - dy * t}) scale(${0.6 + 0.6 * t})`);
      el.setAttribute("opacity", t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85);
    }, (t) => t).then(() => el.remove());
  }
  function zzz(from = { x: S.pip.x + 40, y: S.pip.y - 140 }) {
    const el = spawn(`<text font-size="34" fill="#fff" stroke="${INK}" stroke-width="3" paint-order="stroke">${pick(["z", "Z", "z"])}</text>`);
    tween(2400, (_, t) => {
      el.setAttribute("transform", `translate(${from.x + 70 * t + Math.sin(t * 7) * 8} ${from.y - 140 * t}) scale(${0.6 + 0.8 * t})`);
      el.setAttribute("opacity", t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85);
    }, (t) => t).then(() => el.remove());
  }
  function puff(at, n = 4) {
    for (let i = 0; i < n; i++) {
      const c = svgEl("circle", { cx: at.x, cy: at.y, r: 9 + Math.random() * 8, fill: "#fff", stroke: INK, "stroke-width": 2.5 }, S.fx);
      c.style.transformOrigin = `${at.x}px ${at.y}px`;
      c.animate([{ transform: "translate(0,0) scale(.3)", opacity: 1 }, { transform: `translate(${(Math.random() - 0.5) * 60}px, ${-40 - Math.random() * 40}px) scale(1.2)`, opacity: 0 }],
        { duration: 900, delay: i * 90, easing: "ease-out", fill: "forwards" }).finished.then(() => c.remove(), () => c.remove());
    }
  }
  function wobble(el) {
    const bb = el.getBBox();
    el.style.transformOrigin = `${bb.x + bb.width / 2}px ${bb.y + bb.height}px`;
    el.animate([{ transform: "rotate(0)" }, { transform: "rotate(-9deg)" }, { transform: "rotate(7deg)" }, { transform: "rotate(-4deg)" }, { transform: "rotate(0)" }], { duration: 600, easing: "ease-out" });
    return bb;
  }

  function popcorn() {
    if (S.jumping || reduced) return Promise.resolve();
    S.jumping = true;
    snd("boing");
    const a = S.jump.animate([
      { transform: "translateY(0) scale(1,1)" }, { transform: "translateY(4px) scale(1.08,.9)", offset: 0.15 },
      { transform: "translateY(-95px) rotate(-14deg) scale(.95,1.06)", offset: 0.45 }, { transform: "translateY(-75px) rotate(10deg)", offset: 0.65 },
      { transform: "translateY(0) scale(1.1,.88)", offset: 0.88 }, { transform: "translateY(0) scale(1,1)" }], { duration: 640, easing: "ease-out" });
    S.shadow.animate([{ transform: "scale(1)" }, { transform: "scale(.5)", offset: 0.5 }, { transform: "scale(1)" }], { duration: 640 });
    setTimeout(() => S && confetti({ x: S.pip.x, y: S.pip.y - 20 }), 110);
    return a.finished.catch(() => {}).finally(() => { if (S) S.jumping = false; });
  }
  function ring() {
    snd("ring");
    S.clockShake.animate([0, 14, -14, 12, -12, 10, -10, 8, -8, 0].map((d) => ({ transform: `rotate(${d}deg)` })), { duration: 900 });
    S.ringLines.animate([{ opacity: 1 }, { opacity: 0.2 }, { opacity: 1 }, { opacity: 0 }], { duration: 900 });
  }
  function bumpCarrots() {
    S.carrots += 1; store.set("gp-lab-carrots", S.carrots);
    S.svg.querySelector(".chalk-carrots").textContent = S.carrots;
  }

  async function poof(g) {
    snd("poof");
    S.flash.animate([{ opacity: 0 }, { opacity: 0.9, offset: 0.12 }, { opacity: 0 }], { duration: 800, easing: "ease-out" });
    const cx = 405, cy = 380, cols = ["#FFFFFF", "#F1F3F5", "#E6ECEF", "#F7E6F3", "#E6F1FF", "#FFF4D6"];
    const outl = svgEl("g", {}, S.fx), fill = svgEl("g", {}, S.fx);
    for (let i = 0; i < 15; i++) {
      const ang = Math.random() * Math.PI * 2, d = 15 + Math.random() * 75;
      const x = cx + Math.cos(ang) * d * 1.4, y = cy + Math.sin(ang) * d * 0.8, r = 24 + Math.random() * 26;
      const kf = [{ transform: "scale(0)", opacity: 1 }, { transform: "scale(1.15)", opacity: 1, offset: 0.2 }, { transform: "scale(1)", opacity: 1, offset: 0.55 },
        { transform: `translate(${(x - cx) * 0.5}px, -70px) scale(1.3)`, opacity: 0 }];
      for (const [layer, attrs] of [[outl, { fill: INK, r: r + 4 }], [fill, { fill: cols[i % cols.length], r }]]) {
        const c = svgEl("circle", { cx: x, cy: y, ...attrs }, layer);
        c.style.transformOrigin = `${x}px ${y}px`;
        c.animate(kf, { duration: 2300, delay: i * 12, easing: "ease-out", fill: "forwards" });
      }
    }
    const word = spawn(`<text x="${cx}" y="${cy - 120}" font-size="66" text-anchor="middle" fill="#E5873A" stroke="${INK}" stroke-width="5" paint-order="stroke">POOF!</text>`);
    word.style.transformOrigin = `${cx}px ${cy - 140}px`;
    word.animate([{ transform: "scale(0) rotate(-20deg)", opacity: 1 }, { transform: "scale(1.25) rotate(-6deg)", opacity: 1, offset: 0.2 }, { transform: "scale(1) rotate(-8deg)", opacity: 1, offset: 0.7 }, { transform: "scale(1.1) rotate(-8deg)", opacity: 0 }],
      { duration: 2000, easing: "ease-out", fill: "forwards" });
    setTimeout(() => { outl.remove(); fill.remove(); word.remove(); }, 2500);
    set("soot", "on"); set("goggles", "crooked"); set("eyes", "wide"); set("mouth", "open"); set("ears", "droop");
    S.potion.classList.remove("rumble");
    S.jump.animate([{ transform: "translateY(0)" }, { transform: "translateY(-30px) rotate(10deg)", offset: 0.4 }, { transform: "translateY(0)" }], { duration: 450, easing: "ease-out" });
    await sleep(g, 1500);
    set("mouth", "smile");
  }

  async function launchCarrot(end) {
    puff(CHIMNEY, 3);
    await toss(CARROT, CHIMNEY, end, 950, 280, 720);
  }
  async function munch(g) {
    set("paw", "eat"); await sleep(g, 260);
    for (let i = 0; i < 5; i++) {
      set("mouth", "open"); snd("crunch"); crumbs();
      await sleep(g, 150);
      set("mouth", "smile"); S.bite.style.transform = `scale(${1 - (i + 1) * 0.18})`;
      await sleep(g, 190);
    }
    set("item", "none"); S.bite.style.transform = ""; set("paw", "rest");
    bumpCarrots();
    floatUp(HEART, { x: S.pip.x, y: S.pip.y - 175 });
    say("Mmm. Delicious data.", 1600);
    await sleep(g, 1400);
  }

  // ---------- the loop ----------
  async function story(g) {
    const P = S.pip;
    await sleep(g, 900);
    for (;;) {
      S.exp += 1; store.set("gp-lab-exp", S.exp);
      S.svg.querySelector(".chalk-exp").textContent = S.exp;

      // 1. Brew a potion
      S.phase = "brew";
      if (P.y !== BENCH.y) { caption("Back to the lab bench!"); await walkTo(g, NEAR_BENCH); await hopTo(g, BENCH.x, BENCH.y); }
      face(-1);
      caption("Pip is brewing a sleepy-time potion.");
      set("goggles", "down"); snd("squeak");
      await sleep(g, 450);
      say("Goggles on. Safety first!", 1700);
      await sleep(g, 1900);
      for (const ing of INGREDIENTS) {
        caption(`In goes ${ing.label}…`);
        set("item", ing.kind); set("paw", "up");
        await sleep(g, 650);
        set("paw", "back"); await sleep(g, 260);
        set("paw", "throw"); await sleep(g, 110);
        set("item", "none");
        await toss(ing.shape, itemWorld(14, -58), FLASK_MOUTH);
        if (!alive(g)) throw STOP;
        set("paw", "rest");
        splash(FLASK_MOUTH, ing.color); S.flaskLiq.style.fill = ing.color; snd("blup");
        await sleep(g, 700);
      }
      caption("Hmm. It's bubbling a LOT.");
      S.potion.classList.add("rumble", "boil"); set("eyes", "wide"); set("ears", "perk");
      say("Is it supposed to do that?", 1800);
      for (let i = 0; i < 9; i++) { S.flaskLiq.style.fill = RAINBOW[i % RAINBOW.length]; if (i % 3 === 0) puff(FLASK_MOUTH, 2); await sleep(g, 220); }
      await poof(g);
      caption("POOF! Science can be a little messy.");
      await sleep(g, 700);
      say("…Eureka?", 1500);
      await sleep(g, 1800);
      caption("Shake, shake, shake!");
      snd("whoosh");
      S.jump.animate([0, -12, 12, -12, 12, -8, 8, 0].map((d) => ({ transform: `rotate(${d}deg)` })), { duration: 700 });
      particles(8, { x: P.x, y: P.y - 100 }, () => spawn(`<circle r="5" fill="#6B6B6B" opacity=".7"/>`), { up: 260, spread: 300, ms: 700, angle: [-180, 0] });
      await sleep(g, 350);
      S.potion.classList.remove("boil"); S.flaskLiq.style.fill = FLASK_BASE;
      set("soot", "off"); set("goggles", "up"); set("eyes", "open"); set("ears", "up");
      await sleep(g, 500);
      say("All clean. Snack time!", 1600);
      await sleep(g, 1500);

      // 2. Snack
      S.phase = "snack";
      caption("Snack break at the Snack-o-Tron!");
      await hopTo(g, NEAR_BENCH, FLOOR);
      await walkTo(g, MACHINE_X);
      face(-1);
      set("item", "none"); set("paw", "reach"); await sleep(g, 380);
      set("paw", "pull"); S.lever.classList.add("pulled"); snd("clunk");
      S.machine.classList.add("busy");
      caption("Whirr… clank… beep boop…");
      await sleep(g, 1500);
      S.lever.classList.remove("pulled"); set("paw", "catch"); snd("ding");
      await sleep(g, 250);
      snd("pop");
      await launchCarrot(itemWorld(4, -30));
      if (!alive(g)) throw STOP;
      S.machine.classList.remove("busy");
      set("item", "carrot"); set("eyes", "happy");
      caption("A carrot! Crunch, crunch, crunch.");
      await munch(g);
      set("eyes", "open");
      await sleep(g, 400);

      // 3. Nap
      S.phase = "nap";
      set("mouth", "yawn"); set("eyes", "sleepy"); set("ears", "droop"); snd("yawn");
      caption("Yaaawn. That was a lot of science for one day.");
      await sleep(g, 1500);
      set("mouth", "smile");
      await walkTo(g, BED_X);
      face(0); set("item", "none");
      await move(g, BED_X, 610, 350, "ease-in");
      set("eyes", "closed"); S.svg.classList.add("tucked"); S.pipEl.classList.add("sleeping");
      await sleep(g, 500);
      S.svg.classList.add("night", "dreaming");
      caption("Shh… Pip is collecting deep sleep data.");
      for (let i = 0; i < 7; i++) { zzz(); await sleep(g, 850); }
      caption(pick(NIGHT_FACTS));
      for (let i = 0; i < 6; i++) { zzz(); await sleep(g, 850); }

      // 4. Wake up and popcorn
      S.phase = "wake";
      S.svg.classList.remove("dreaming");
      caption("RIIING! Good morning, Pip!");
      ring();
      await sleep(g, 700);
      set("eyes", "wide"); set("ears", "perk");
      S.svg.classList.remove("tucked", "night"); S.pipEl.classList.remove("sleeping");
      await move(g, BED_X, FLOOR, 280, "ease-out");
      set("item", "board"); set("eyes", "happy");
      caption(pick(FACTS));
      for (let i = 0; i < 3; i++) {
        if (i === 0) { snd("wheek"); say("Wheek wheek!", 1500); }
        await popcorn(); await sleep(g, 120);
      }
      set("eyes", "open"); set("ears", "up");
      await sleep(g, 2800);
    }
  }

  async function blinkLoop(g) {
    for (;;) {
      await sleep(g, 1800 + Math.random() * 3200);
      const e = S.pipEl.dataset.eyes;
      if (e === "open" || e === "wide") {
        const kf = [{ transform: "scaleY(1)" }, { transform: "scaleY(.08)", offset: 0.5 }, { transform: "scaleY(1)" }];
        S.blink.animate(kf, { duration: 170 });
        if (Math.random() < 0.25) setTimeout(() => S && S.blink.animate(kf, { duration: 170 }), 260);
      }
      if (Math.random() < 0.35 && S.pipEl.dataset.ears === "up") {
        const ear = pick(S.ears), d = ear.classList.contains("ear-l") ? 14 : -14;
        ear.animate([{ transform: "rotate(0)" }, { transform: `rotate(${d}deg)` }, { transform: "rotate(0)" }], { duration: 280 });
      }
    }
  }

  // ---------- clicks ----------
  const ACTS = {
    pip() {
      if (S.phase === "nap") {
        say(pick(SLEEPY), 1800); snd("squeak");
        S.jump.animate([0, -4, 4, 0].map((d) => ({ transform: `rotate(${d}deg)` })), { duration: 400 });
        return;
      }
      snd("wheek"); say(pick(QUOTES), 1800); popcorn();
      if (S.pipEl.dataset.eyes === "open") {
        set("eyes", "happy");
        setTimeout(() => { if (S && S.pipEl.dataset.eyes === "happy" && S.phase !== "snack" && S.phase !== "wake") set("eyes", "open"); }, 900);
      }
    },
    glass(el) {
      const bb = wobble(el); snd("blup");
      const liq = el.querySelector(".liq"), c = pick(RAINBOW);
      if (liq) liq.style.fill = c;
      particles(5, { x: bb.x + bb.width / 2, y: bb.y + 6 }, () => spawn(`<circle r="5" fill="${c}" stroke="${INK}" stroke-width="1.5"/>`), { up: 240, spread: 90, ms: 800, angle: [-120, -60] });
    },
    potion(el) {
      wobble(el.querySelector(".flask")); snd("sparkle");
      const c = pick(RAINBOW); S.flaskLiq.style.fill = c;
      puff(FLASK_MOUTH, 3);
      particles(6, FLASK_MOUTH, (i) => spawn(`<g transform="scale(.6)">${STAR.replace("#FFD45A", CONF[i % 6])}</g>`), { up: 300, spread: 160, ms: 900, angle: [-140, -40] });
      if (S.phase !== "brew") setTimeout(() => { if (S.phase !== "brew") S.flaskLiq.style.fill = FLASK_BASE; }, 2500);
    },
    machine() {
      if (S.machine.classList.contains("busy") || S.phase === "snack") return;
      S.machine.classList.add("busy"); snd("clunk");
      setTimeout(async () => {
        if (!S) return;
        snd("pop");
        const land = { x: 590 + Math.random() * 20, y: 586 };
        await launchCarrot(land);
        if (!S) return;
        S.machine.classList.remove("busy");
        const c = spawn(CARROT);
        await tween(320, (_, t) => c.setAttribute("transform", `translate(${land.x - 20 * t} ${land.y - 34 * Math.sin(Math.PI * t)}) rotate(${-90 * t})`));
        bumpCarrots(); snd("squeak");
        if (S.phase !== "nap") say(pick(["Ooh, a bonus carrot!", "Wheek! Snack delivery!", "The machine likes you!"]), 1600);
        setTimeout(() => c.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" }).finished.then(() => c.remove(), () => c.remove()), 1300);
      }, 800);
    },
    lamp() {
      S.lampWrap.animate([0, 16, -11, 7, -3, 0].map((d) => ({ transform: `rotate(${d}deg)` })), { duration: 1400, easing: "ease-out" });
      snd("pop");
      if (S.svg.classList.contains("night") || S.svg.classList.contains("dim")) return;
      S.svg.classList.add("dim");
      setTimeout(() => say(pick(["Hey! Who turned off the lights?", "I can't see my beakers!", "Spooky…"]), 1500), 200);
      setTimeout(() => S && S.svg.classList.remove("dim"), 1900);
    },
    clock() {
      ring();
      say(S.phase === "nap" ? "Five more minutes…" : "I'm already awake!", 1500);
    },
    window() {
      if (S.svg.classList.contains("night")) {
        snd("sparkle");
        const el = spawn(`<path d="M0 0 L-46 -20" stroke="#FFF3B0" stroke-width="3" stroke-linecap="round" opacity=".7"/><circle r="4" fill="#FFF3B0"/>`, S.flyers);
        tween(800, (_, t) => { el.setAttribute("transform", `translate(${910 + 190 * t} ${100 + 110 * t})`); el.setAttribute("opacity", 1 - t * t); }, (t) => t).then(() => el.remove());
        say("A shooting star! Make a wish.", 1600);
      } else {
        snd("tweet");
        const el = spawn(`<path d="M-14 0 q7 -9 14 0 q7 -9 14 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`, S.flyers);
        tween(1600, (_, t) => el.setAttribute("transform", `translate(${860 + 280 * t} ${150 + Math.sin(t * 12) * 10}) scale(1 ${Math.sin(t * 60) > 0 ? 1 : -0.6})`), (t) => t).then(() => el.remove());
        say(pick(["Hi, birdie!", "Tweet! …I mean, wheek!"]), 1500);
      }
    },
    jar(el) {
      wobble(el); snd(el.dataset.line === "zzz" ? "sparkle" : "squeak");
      const bb = el.getBBox();
      if (el.dataset.line === "zzz") for (let i = 0; i < 3; i++) setTimeout(() => zzz({ x: bb.x + 20, y: bb.y + 10 }), i * 250);
      if (el.dataset.line === "pink") for (let i = 0; i < 3; i++) setTimeout(() => floatUp(HEART, { x: bb.x + 20 + i * 8, y: bb.y }), i * 200);
      if (S.phase !== "nap") say(pick(LINES[el.dataset.line] || QUOTES), 1800);
    },
    board() {
      snd("squeak");
      say(`That's experiment number ${S.exp}!`, 1600);
    },
  };

  // ---------- page ----------
  const speaker = (on) => `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>${on
    ? '<path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>'
    : '<path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'}</svg>`;

  // opts.public: the public website's copy. No lab report (it would need personal data) and no dashboard links.
  window.renderHome = function (view, nights, opts = {}) {
    const g = ++gen;
    const exp = store.get("gp-lab-exp", 41), carrots = store.get("gp-lab-carrots", 0);
    view.innerHTML = `
    <section class="labhome">
      <div class="labhome-head">
        <div>
          <h1>Pip's Sleep Lab</h1>
          <p class="caption" id="caption">${reduced ? "Click Pip to say hi." : "Pip is getting the lab ready…"}</p>
        </div>
        <button type="button" class="soundbtn" id="soundbtn" aria-pressed="${Sound.on}">${speaker(Sound.on)}<span>${Sound.on ? "Sound on" : "Sound off"}</span></button>
      </div>
      <div class="stage">${sceneSVG(exp, carrots)}</div>
      <p class="hint">Psst! Click Pip. Then try the Snack-o-Tron, the flasks, the jars, the lamp, the window and the alarm clock.</p>
      ${opts.public ? "" : `<section class="labhome-links" aria-label="Dashboard">
        <article class="lab-report" id="lab-report"><span class="label">Lab report</span><p class="muted">Loading last night…</p></article>
        <a class="go" href="#trends"><b>Trends</b><span>Every night at a glance</span></a>
        <a class="go" href="#night"><b>Last night</b><span>The night, minute by minute</span></a>
        <a class="go" href="#compare"><b>Compare</b><span>Which nights go better</span></a>
      </section>`}
    </section>`;
    const svg = view.querySelector("#lab"), q = (s) => svg.querySelector(s);
    S = {
      svg, pip: { x: BENCH.x, y: BENCH.y, dir: -1 }, phase: "idle", exp, carrots, jumping: false,
      pipEl: q("#pip"), flip: q(".pip-flip"), jump: q(".pip-jump"), shadow: q(".pip-shadow"), blink: q(".blink"), bite: q(".bite"),
      ears: [...svg.querySelectorAll(".ear")], fx: q(".fx"), flyers: q(".flyers"), flash: q(".flash"),
      sayPos: q(".say-pos"), sayPop: q(".say-pop"), sayRect: q(".say-rect"), sayTail: q(".say-tail"), sayText: q(".say-text"),
      potion: q(".potion"), flaskLiq: q(".flask-liq"), machine: q(".machine"), lever: q(".lever"),
      clockShake: q(".clock-shake"), ringLines: q(".ring-lines"), lampWrap: q(".lamp-wrap"), caption: view.querySelector("#caption"),
    };
    const fire = (t) => { Sound.unlock(); const a = ACTS[t.dataset.act]; if (a) a(t); };
    svg.addEventListener("click", (e) => { const t = e.target.closest("[data-act]"); if (t) fire(t); });
    svg.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const t = e.target.closest("[data-act]"); if (t) { e.preventDefault(); fire(t); }
    });
    const sb = view.querySelector("#soundbtn");
    sb.onclick = () => {
      Sound.on = !Sound.on; store.set("gp-lab-sound", Sound.on); Sound.unlock();
      sb.setAttribute("aria-pressed", Sound.on); sb.innerHTML = `${speaker(Sound.on)}<span>${Sound.on ? "Sound on" : "Sound off"}</span>`;
      snd("wheek");
    };
    if (!opts.public && nights && nights.length) window.homeStats(nights);
    const quiet = (e) => { if (e !== STOP) console.error(e); };
    if (!reduced) { story(g).catch(quiet); blinkLoop(g).catch(quiet); }
  };

  window.stopHome = function () { gen += 1; };

  window.homeStats = function (nights) {
    const el = document.getElementById("lab-report"); if (!el) return;
    const last = [...nights].reverse().find((r) => r.sleep_score !== null && r.sleep_score !== undefined);
    if (!last) { el.innerHTML = `<span class="label">Lab report</span><p class="muted">No scored nights yet.</p>`; return; }
    const s = Math.round(last.sleep_score), deep = last.deep_min == null ? null : Math.round(last.deep_min);
    const verdict = s >= 85 ? "Pip says: excellent sleeping!" : s >= 75 ? "Pip says: solid work. Keep it up." : s >= 60 ? "Pip prescribes an early bedtime." : "Pip prescribes a nap and a carrot.";
    const when = new Date(String(last.day).slice(0, 10) + "T12:00:00Z").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    el.innerHTML = `<span class="label">Lab report · ${when}</span>
      <div class="score"><span class="big num">${s}</span><span>sleep score</span></div>
      ${deep === null ? "" : `<span class="muted">Deep sleep: ${deep} min</span>`}
      <p class="verdict">${verdict}</p>`;
  };
})();
