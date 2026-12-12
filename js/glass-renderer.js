(function (global) {
  'use strict';
  function create(canvas) {
    var gl;
    try { gl = canvas.getContext('webgl2', { alpha: true, antialias: false }); } catch (_) { return null; }
    if (!gl) return null;
    var shaders = [], program;
    function shader(type, source) {
      var value = gl.createShader(type);
      shaders.push(value);
      gl.shaderSource(value, source);
      gl.compileShader(value);
      if (!gl.getShaderParameter(value, gl.COMPILE_STATUS)) throw new Error('glass shader');
      return value;
    }
    function dispose() {
      shaders.forEach(function (s) { gl.deleteShader(s); });
      if (program) gl.deleteProgram(program);
    }
    try {
      program = gl.createProgram();
      gl.attachShader(program, shader(gl.VERTEX_SHADER, `#version 300 es
        void main() {
          vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
          gl_Position=vec4(p*2.0-1.0,0,1);
        }`));
      gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `#version 300 es
        precision highp float;
        uniform vec2 size;
        uniform float press;
        out vec4 color;
        vec3 material(vec2 uv) {
          float band=exp(-pow((uv.x+uv.y*.35-.45)*5.,2.));
          return mix(vec3(.08,.13,.22),vec3(.40,.32,.17),band*.6)
            +vec3(.08,.12,.18)*uv.y;
        }
        void main() {
          vec2 p=gl_FragCoord.xy-size*.5;
          float r=min(size.y*.5,28.);
          vec2 q=abs(p)-(size*.5-r);
          float d=length(max(q,0.))+min(max(q.x,q.y),0.)-r;
          float edge=exp(-abs(d)*.19);
          vec2 normal=normalize(p+vec2(.001));
          vec2 uv=gl_FragCoord.xy/size+normal*edge*(.07+press*.035);
          vec3 c=material(uv);
          c+=edge*vec3(.38,.40,.42)*(.5+.5*normal.y);
          float a=1.-smoothstep(-1.,0.,d);
          color=vec4(c*a,a);
        }`));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('glass link');
    } catch (_) { dispose(); return null; }
    var size = gl.getUniformLocation(program, 'size'), press = gl.getUniformLocation(program, 'press');
    return {
      draw: function (width, height, pressure) {
        if (gl.isContextLost()) return false;
        var scale = Math.min(global.devicePixelRatio || 1, 2);
        var w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
        if (canvas.width !== w) canvas.width = w;
        if (canvas.height !== h) canvas.height = h;
        gl.viewport(0, 0, w, h);
        gl.useProgram(program);
        gl.uniform2f(size, w, h);
        gl.uniform1f(press, pressure);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return gl.getError() === gl.NO_ERROR;
      },
      dispose: dispose
    };
  }
  global.GlassRenderer = { create };
})(globalThis);
