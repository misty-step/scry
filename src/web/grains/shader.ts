/** One vertex shader draws the large field and the small tiles, so a picture looks the same everywhere. */
export const VERTEX = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 a_at;
layout(location=1) in vec2 a_look;
layout(location=2) in float a_go;
uniform float u_hold;      // share of grains in place, 0..1
uniform float u_soft;      // width of the moving front
uniform float u_time;
uniform float u_swirl;     // 0..1 while an answer is being judged
uniform float u_seed;
uniform float u_dot;       // device pixels of an average grain
uniform float u_air;       // how far loose grains may travel
uniform vec2 u_scale;      // picture half-size in clip space
uniform vec2 u_shift;      // picture centre in clip space
uniform vec2 u_room;       // dust half-size in clip space
uniform vec3 u_touch;      // pointer in picture space, strength
uniform vec3 u_view;       // focus x, y in 0..1 and zoom
uniform vec4 u_ink;
uniform vec4 u_spot;
out vec4 v_color;

float h(float n){ return fract(sin(n*12.9898+u_seed)*43758.5453); }
float n2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  float a=fract(sin(dot(i,vec2(127.1,311.7)))*43758.5453), b=fract(sin(dot(i+vec2(1,0),vec2(127.1,311.7)))*43758.5453),
        c=fract(sin(dot(i+vec2(0,1),vec2(127.1,311.7)))*43758.5453), d=fract(sin(dot(i+vec2(1,1),vec2(127.1,311.7)))*43758.5453);
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
vec2 curl(vec2 p){ float e=.12; return vec2(n2(p+vec2(0,e))-n2(p-vec2(0,e)), n2(p-vec2(e,0))-n2(p+vec2(e,0)))/(2.*e); }

void main(){
  float id=float(gl_VertexID);
  vec2 home=(a_at-u_view.xy)*2.*u_view.z; home.y=-home.y;

  // 0 when the grain is in its place, 1 when it is loose.
  float loose=1.-smoothstep(a_go-u_soft, a_go+u_soft, u_hold*(1.+2.*u_soft)-u_soft);
  float fall=1.-u_hold;

  // Loose grains ride the wind close to home while most of the picture stands, and fill the room when none of it does.
  float r1=h(id+3.), r2=h(id+9.), r3=h(id+17.);
  vec2 flow=curl(home*1.3+vec2(u_seed,u_time*.05))*.5+curl(home*3.1+vec2(u_time*.04,u_seed))*.18;
  float reach=u_air*(.10+.62*r1*r1)*(.35+1.3*fall);
  vec2 windy=home+(flow+vec2(.62,.30))*reach+vec2(r2-.5,r3-.5)*.10*reach;

  // Dust: soft-edged, denser in the middle, always moving a little.
  float a=r2*6.28318, rad=sqrt(-log(1.-r3*.985))*.52;
  vec2 dust=vec2(cos(a),sin(a))*rad;
  dust+=curl(dust*.8+vec2(u_seed*.37,u_time*.035))*.17+curl(dust*2.1+vec2(u_time*.03,u_seed))*.05;
  float free=smoothstep(.32,.0,u_hold);
  vec2 away=mix(windy*u_scale+u_shift, dust*u_room+u_shift, free);

  // Judging: the dust turns and draws in.
  if(u_swirl>0.){ vec2 q=(away-u_shift)/max(u_room,vec2(.001)); float d=length(q)+.001; float turn=u_swirl*(2.6/(.35+d))*(.6+.4*sin(u_time*.9+r1*6.));
    q=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*q*mix(1.,.62,u_swirl); away=mix(away,q*u_room+u_shift,u_swirl*free); }

  vec2 there=home*u_scale+u_shift;
  float back=1.-loose;                                          // progress home, with a slight overshoot that reads as a click
  float ease=back*back*(3.-2.*back); float over=sin(ease*3.14159)*.055*(1.-ease);
  vec2 q=mix(away,there,ease+over);

  if(u_touch.z>0.){ vec2 d=q-u_touch.xy; d.x*=u_scale.y/u_scale.x; float push=u_touch.z*exp(-dot(d,d)*26.); q+=normalize(d+1e-4)*push*.10; }

  gl_Position=vec4(q,0.,1.);
  float size=mix(.62,1.55,a_look.x)*u_dot*sqrt(u_view.z);
  gl_PointSize=max(1.,size*mix(1.,.74,loose));
  vec4 color=mix(u_ink,u_spot,smoothstep(.25,.6,a_look.y));
  float rim=smoothstep(1.,.80,abs(q.x))*smoothstep(1.,.86,abs(q.y));   // loose grains thin out before the edge
  v_color=vec4(color.rgb, color.a*mix(1.,mix(.62,.34,free)*rim,loose));
}`;

export const FRAGMENT = /* glsl */ `#version 300 es
precision mediump float;
in vec4 v_color; out vec4 color;
void main(){ float d=length(gl_PointCoord-.5); float a=v_color.a*smoothstep(.5,.36,d); if(a<.01) discard; color=vec4(v_color.rgb*a,a); }`;

export const UNIFORMS = ['u_hold', 'u_soft', 'u_time', 'u_swirl', 'u_seed', 'u_dot', 'u_air', 'u_scale', 'u_shift', 'u_room', 'u_touch', 'u_view', 'u_ink', 'u_spot'] as const;
export type Uniform = (typeof UNIFORMS)[number];

export interface Program { gl: WebGL2RenderingContext; program: WebGLProgram; use: Record<Uniform, WebGLUniformLocation | null> }

export function build(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const shader = (type: number, source: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, source); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, shader(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  return program;
}

export function compile(gl: WebGL2RenderingContext): Program {
  const program = build(gl, VERTEX, FRAGMENT); gl.useProgram(program);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return { gl, program, use: Object.fromEntries(UNIFORMS.map((u) => [u, gl.getUniformLocation(program, u)])) as Program['use'] };
}

export interface Loaded { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[]; count: number }

export function load(gl: WebGL2RenderingContext, set: { at: Float32Array; look: Float32Array; letsGo: Float32Array; count: number }): Loaded {
  const vao = gl.createVertexArray()!;
  gl.bindVertexArray(vao);
  const buffers = ([[set.at, 2], [set.look, 2], [set.letsGo, 1]] as const).map(([data, size], slot) => {
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, size, gl.FLOAT, false, 0, 0);
    return buffer;
  });
  return { vao, buffers, count: set.count };
}

export function unload(gl: WebGL2RenderingContext, loaded: Loaded) { gl.deleteVertexArray(loaded.vao); loaded.buffers.forEach((b) => gl.deleteBuffer(b)); }
