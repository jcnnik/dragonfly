// The stage: a dragonfly's wings, close up. Veins are edges between cells, the colours are those of a film a few
// hundred nanometres thick, worked out per cell, and the light follows the pointer.
const Wing = (() => {
  const VERTEX = `#version 300 es
in vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }`;
  const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 size, mouse, stroke; uniform float time, glow;
out vec4 colour;
const float PI = 3.14159265;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 17.7)); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
}
mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }

// Distance to the nearest edge between cells, and which cell it is.
vec3 cells(vec2 p, float loose) {
  vec2 n = floor(p), f = fract(p), near, to; float best = 9.;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(i, j), r = g + .5 + (hash2(n + g) - .5) * loose - f; float d = dot(r, r);
    if (d < best) { best = d; to = r; near = g; }
  }
  best = 9.;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 g = near + vec2(i, j), r = g + .5 + (hash2(n + g) - .5) * loose - f;
    if (dot(to - r, to - r) > 1e-4) best = min(best, dot(.5 * (to + r), normalize(r - to)));
  }
  return vec3(best, n + near);
}

// Colours of light sent back by a film this thick.
vec3 film(float nm, float slant) { return .5 - .5 * cos(4. * PI * 1.56 * nm * slant / vec3(640., 535., 445.)); }

// One wing along x from 0 (its root) to 1 (its tip): colour, and how much it covers.
vec4 wing(vec2 p, float seed, float hind, vec3 light) {
  float x = p.x;
  if (x < .0 || x > 1.) return vec4(0);
  float tip = sqrt(max(0., 1. - pow(x, 14.)));
  float lead = (.024 + .024 * smoothstep(0., .3, x) - .007 * exp(-pow((x - .47) * 26., 2.))) * tip;
  float trail = mix(.030 + .165 * pow(max(0., sin(PI * pow(x, 1.32))), .78), .055 + .215 * sin(PI * pow(x, .72)), hind) * tip;
  float all = lead + trail, v = (p.y + trail) / all;
  if (v < 0. || v > 1.) return vec4(0);

  float aa = .95 / size.y, vein; vec2 cell;
  float costal = .80;
  if (v > costal) {
    // The strong front edge: a ladder of three rails.
    float band = (v - costal) / (1. - costal) * 2., k = x * 64. + hash(vec2(floor(band), seed)) * 7.;
    cell = vec2(floor(k), floor(band) + 50.);
    float rung = min(fract(k), 1. - fract(k)) / 64., rail = min(fract(band), 1. - fract(band)) * all * (1. - costal) * .5;
    vein = max(1. - smoothstep(.0006, .0006 + aa, rung), 1. - smoothstep(.0014, .0014 + aa, rail));
  } else {
    float q = (costal - v) / costal, rows = 17.;
    vec2 g = vec2(x * 92. + q * 6., q * rows + .35 * sin(x * 9. + seed));
    vec3 c = cells(g, mix(.35, .95, smoothstep(.05, .7, q)));
    cell = c.yz;
    float w = mix(.0008, .0004, q);
    vein = 1. - smoothstep(w, w + aa, c.x * all * costal / rows);
    // Long veins fan out from the root.
    float fan = q * 5. - .5 * x, line = abs(fract(fan) - .5) / 5. * all * costal;
    line = (.5 / 5. * all * costal) - line;
    vein = max(vein, (1. - smoothstep(.0010, .0010 + aa, line)) * (1. - smoothstep(.55, .95, q)));
  }
  float rim = min(v, 1. - v) * all;
  vein = max(vein, 1. - smoothstep(.0016, .0016 + aa, rim));

  float h = hash(cell + seed * 9.1);
  vec2 lean = (hash2(cell + seed) - .5) * .26 + vec2(noise(p * 5. + seed) - .5, noise(p * 5. - seed) - .5) * .9;
  vec3 n = normalize(vec3(lean, 1.));
  float shine = max(dot(n, light), 0.);
  float nm = 150. + 190. * noise(p * vec2(1.9, 3.4) + seed * 3. + time * .02) + 26. * h + 95. * v + mouse.x * 45.;
  vec3 c = film(nm, .72 + .28 * shine);
  c = mix(vec3(dot(c, vec3(.3, .5, .2))), c, .70) * vec3(1., .97, .95);
  float bright = .075 + 1. * pow(shine, 13.) + .36 * pow(shine, 4.);
  c = c * bright * (1. + glow * 1.5) + vec3(.9, 1., .96) * pow(shine, 120.) * .42;
  float cover = .14 + .60 * bright;

  // The dark mark near the tip.
  float mark = smoothstep(.835, .84, x) * (1. - smoothstep(.905, .91, x)) * step(costal, v);
  c = mix(c, vec3(.16, .075, .03) + vec3(.5, .3, .16) * pow(shine, 12.), mark); cover = mix(cover, .96, mark);

  vec3 chitin = vec3(.010, .020, .021) + vec3(.62, .56, .44) * pow(shine, 9.) * .42;
  c = mix(c, chitin, vein); cover = mix(cover, .97, vein);
  float inside = smoothstep(0., aa * 1.5, rim);
  return vec4(c, cover * inside);
}

void main() {
  vec2 uv = gl_FragCoord.xy / size, p = (gl_FragCoord.xy - .5 * size) / size.y;
  p.x -= .5 * size.x / size.y;                       // from the right edge
  vec3 ground = mix(vec3(.030, .064, .070), vec3(.050, .112, .118), smoothstep(-.6, 1.2, uv.x + uv.y * .7 - .4));
  vec3 light = normalize(vec3(mouse.x * .42 + .16 * sin(time * .21), mouse.y * .42 + .14 * cos(time * .17), 1.));
  vec3 c = ground;
  vec2 root = vec2(.16, -.40) + mouse * vec2(-.010, -.008);
  for (int i = 1; i >= 0; i--) {
    float hind = float(i);
    float s = (hind > .5 ? stroke.y : stroke.x);
    vec2 q = turn(mix(2.60, 2.95, hind) + s + sin(time * .5) * .006) * (p - root - vec2(.0, .03) * hind);
    q.y = -q.y / (1. - 6. * s * s);   // a wing turned away looks narrower
    vec4 w = wing(q / mix(1.46, 1.42, hind), 3.1 + hind * 5.3, hind, light);
    w.rgb *= mix(1., .62, hind);
    // What lies behind a wing is seen through it.
    c = mix(c, w.rgb + c * .35 * (1. - w.a), w.a);
  }
  // Calm behind the words.
  float words = smoothstep(.02, .50, uv.x + max(0., uv.y - .45) * .55) * smoothstep(.0, .34, uv.y + max(0., uv.x - .8) * .3);
  c = mix(ground * .86, c, words);
  c += (hash(gl_FragCoord.xy + fract(time)) - .5) / 255.;
  colour = vec4(pow(max(c, 0.), vec3(.88)), 1.);
}`;

  return canvas => {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
    const nothing = { on() {}, beat() {} };
    if (!gl) return nothing;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.error(gl.getShaderInfoLog(s)); return nothing; }
      gl.attachShader(program, s);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, 'a');
    gl.vertexAttribPointer(gl.getAttribLocation(program, 'a'), 2, gl.FLOAT, false, 0, 0);
    const at = Object.fromEntries(['size', 'mouse', 'time', 'stroke', 'glow'].map(n => [n, gl.getUniformLocation(program, n)]));

    let on = false, still = false, frame = 0, last = 0, time = 40, flying = false, since = 0, phase = 0, swing = 0, ahead = 0, glow = 0;
    const mouse = [.25, .35], to = [.25, .35];
    addEventListener('pointermove', e => { to[0] = e.clientX / innerWidth * 2 - 1; to[1] = 1 - e.clientY / innerHeight * 2; });

    const draw = now => {
      frame = 0;
      if (!on) return;
      const step = Math.min(.1, (now - last) / 1000);
      // Thirty pictures a second are enough for light that wanders, sixty for wings that beat.
      if (step >= (flying || swing > .002 ? .0155 : .031) || still) {
        last = now;
        time += step;
        // A few calm strokes to take off, then a slow glide for as long as it takes. Never fast: a flicker hurts the eyes.
        since += step;
        const lift = Math.exp(-since / 2.2);
        phase += step * 2 * Math.PI * (.32 + .68 * lift);
        swing += ((flying ? .035 + .105 * lift : 0) - swing) * Math.min(1, step * 3);
        // As dragonflies do: both pairs together to take off, the hind wings ahead by up to a quarter of a stroke in flight.
        ahead = 1.3 * (1 - lift);
        glow += ((flying ? .25 + .45 * lift : 0) - glow) * Math.min(1, step * 2);
        for (const i of [0, 1]) mouse[i] += (to[i] - mouse[i]) * Math.min(1, step * 3.5);
        const scale = Math.min(devicePixelRatio, 1.25), w = Math.round(canvas.clientWidth * scale), h = Math.round(canvas.clientHeight * scale);
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
        gl.uniform2f(at.size, w, h);
        gl.uniform2f(at.mouse, mouse[0], mouse[1]);
        gl.uniform1f(at.time, time);
        gl.uniform2f(at.stroke, swing * Math.sin(phase), .6 * swing * Math.sin(phase + ahead));
        gl.uniform1f(at.glow, glow);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (!still) frame = requestAnimationFrame(draw);
    };
    const wake = () => { if (on && !frame) { last = performance.now() - 40; frame = requestAnimationFrame(draw); } };
    addEventListener('resize', wake);
    return {
      /** Draws or rests; `quiet`: one picture that does not move. */
      on(is, quiet) { on = is; still = quiet; wake(); },
      beat(is) { is = !!is && !still; if (is && !flying) since = phase = 0; flying = is; wake(); },
    };
  };
})();
