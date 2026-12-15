// Vendored 1:1 from octim-baker web/src/webgl2.ts @5382afa (https://github.com/Merlinryr/octim-baker). Keep in sync; don't edit here.
import { cardIndices, cardVertices, type DrawParams } from "./card";
import type { Impostor, ImpostorImages } from "./decode";
import { glsl } from "./shaders";

const ALL_FLAGS = 7;

/** Draws instances of one impostor with WebGL2. */
export class WebGL2ImpostorRenderer {
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private instances: WebGLBuffer;
  private textures: WebGLTexture[];
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private count = 0;

  constructor(private gl: WebGL2RenderingContext, private impostor: Impostor, images: ImpostorImages) {
    this.program = link(gl, glsl.vertex, glsl.fragment);
    for (const name of ["viewProj", "camPos", "radius", "grid", "layoutMode", "flags", "cutoff", "lightDir", "stripTex", "albedoTex", "ndTex"])
      this.loc[name] = gl.getUniformLocation(this.program, name);
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, cardVertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.instances = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, cardIndices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    // spec §4.5: no premultiplication, no colour conversion, top row first
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    const n = impostor.grid * impostor.grid;
    const table = new Uint32Array(n * 4);
    const silBits = new Uint32Array(impostor.silhouette.buffer, impostor.silhouette.byteOffset, n);
    for (let k = 0; k < n; k++) table.set([impostor.strips[2 * k], impostor.strips[2 * k + 1], silBits[k], 0], 4 * k);
    this.textures = [
      texture(gl, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR_MIPMAP_LINEAR, images.albedo),
      texture(gl, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR_MIPMAP_LINEAR, images.normalDepth),
      texture(gl, gl.RGBA32UI, gl.RGBA_INTEGER, gl.UNSIGNED_INT, gl.NEAREST, table, n),
    ];
    this.setInstances(new Float32Array([...impostor.center, 1]));
  }

  /** xyz + scale per instance (see instanceData). Default: one instance at the impostor's center. */
  setInstances(data: Float32Array) {
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.instances);
    this.gl.bufferData(this.gl.ARRAY_BUFFER, data, this.gl.DYNAMIC_DRAW);
    this.count = data.length / 4;
  }

  draw(p: DrawParams) {
    const gl = this.gl, imp = this.impostor, L = this.loc, l = p.lightDir ?? [0.4, 1, 0.3];
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(L.viewProj, false, p.viewProj);
    gl.uniform3f(L.camPos, p.cameraPosition[0], p.cameraPosition[1], p.cameraPosition[2]);
    gl.uniform3f(L.lightDir, l[0], l[1], l[2]);
    gl.uniform1f(L.radius, imp.radius);
    gl.uniform1f(L.grid, imp.grid);
    gl.uniform1f(L.layoutMode, imp.layout === "hemi" ? 0 : 1);
    gl.uniform1f(L.cutoff, imp.alphaCutoff);
    gl.uniform1i(L.flags, p.flags ?? ALL_FLAGS);
    ["stripTex", "albedoTex", "ndTex"].forEach((name, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[[2, 0, 1][unit]]);
      gl.uniform1i(L[name], unit);
    });
    gl.bindVertexArray(this.vao);
    gl.drawElementsInstanced(gl.TRIANGLES, cardIndices.length, gl.UNSIGNED_SHORT, 0, this.count);
    gl.bindVertexArray(null);
  }
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const program = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`impostor GLSL: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`impostor GLSL link: ${gl.getProgramInfoLog(program)}`);
  return program;
}

function texture(gl: WebGL2RenderingContext, internal: number, format: number, type: number, filter: number,
                 src: ImageBitmap | Uint32Array, width = 0): WebGLTexture {
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  if (src instanceof Uint32Array) gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, 1, 0, format, type, src);
  else gl.texImage2D(gl.TEXTURE_2D, 0, internal, format, type, src);
  if (filter === gl.LINEAR_MIPMAP_LINEAR) gl.generateMipmap(gl.TEXTURE_2D); // box chain: levels 0-3 stay inside cells (spec §4.5)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}
