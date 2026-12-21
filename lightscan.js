/* SlabReady - simulated low-angle light and scratch finder (WebGL), made from the card photo */
/* ---------- light scan: simulated lighting used during grading to reveal scratches ---------- */
const lightScan = (() => {
  const cv = document.createElement('canvas');
  const gl = cv.getContext('webgl', { preserveDrawingBuffer: true });
  if (!gl) return null;
  const VS = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
  const FS = `precision highp float;varying vec2 uv;uniform sampler2D t;uniform vec2 tx;uniform vec3 L;uniform float bump,amb,mode,aspect;
  float lum(vec2 o){return dot(texture2D(t,uv+o*tx).rgb,vec3(.299,.587,.114));}
  void main(){
    vec3 c=texture2D(t,uv).rgb;
    float dx=(lum(vec2(1,0))-lum(vec2(-1,0)))*.6+(lum(vec2(2,0))-lum(vec2(-2,0)))*.4;
    float dy=(lum(vec2(0,1))-lum(vec2(0,-1)))*.6+(lum(vec2(0,2))-lum(vec2(0,-2)))*.4;
    vec3 N=normalize(vec3(-dx*bump,dy*bump,1.));
    vec2 d=(L.xy-uv)*vec2(aspect,1.);
    vec3 Ld=normalize(vec3(d.x,-d.y,L.z));
    float diff=max(dot(N,Ld),0.);
    float sp=pow(max(dot(N,normalize(Ld+vec3(0,0,1))),0.),80.);
    vec3 o;
    if(mode>.5){
      float blur=(lum(vec2(3,0))+lum(vec2(-3,0))+lum(vec2(0,3))+lum(vec2(0,-3))+lum(vec2(2,2))+lum(vec2(-2,-2))+lum(vec2(2,-2))+lum(vec2(-2,2)))/8.;
      float hp=(lum(vec2(0))-blur)*7.;
      o=vec3(dot(c,vec3(.299,.587,.114))*.25+diff*.55+hp+.12);
    } else {
      o=c*(amb+diff*1.25)+sp*.85;
    }
    gl_FragColor=vec4(clamp(o,0.,1.),1.);
  }`;
  const sh = (type, src) => { const x = gl.createShader(type); gl.shaderSource(x, src); gl.compileShader(x); return x; };
  const pg = gl.createProgram(); gl.attachShader(pg, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pg, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pg);
  if (!gl.getProgramParameter(pg, gl.LINK_STATUS)) return null;
  gl.useProgram(pg);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const ap = gl.getAttribLocation(pg, 'p'); gl.enableVertexAttribArray(ap); gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  const U = n => gl.getUniformLocation(pg, n);
  // kind: 'rakeLeft' | 'rakeTop' | 'scratch'
  return function render(src, kind) {
    cv.width = src.width; cv.height = src.height;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
    gl.uniform1i(U('t'), 0);
    gl.uniform2f(U('tx'), 1 / cv.width, 1 / cv.height);
    const L = kind === 'rakeLeft' ? [-0.35, 0.5, 0.09] : kind === 'rakeTop' ? [0.5, -0.35, 0.09] : [-0.2, -0.2, 0.3];
    gl.uniform3f(U('L'), ...L);
    gl.uniform1f(U('bump'), kind === 'scratch' ? 24 : 14);
    gl.uniform1f(U('amb'), 0.12);
    gl.uniform1f(U('mode'), kind === 'scratch' ? 1 : 0);
    gl.uniform1f(U('aspect'), cv.width / cv.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const out = document.createElement('canvas'); out.width = cv.width; out.height = cv.height;
    out.getContext('2d').drawImage(cv, 0, 0); return out;
  };
})();

