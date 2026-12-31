import * as THREE from 'three';

const PRECISION = 'precision highp float; precision highp int; precision highp sampler2D; precision highp sampler3D; precision highp samplerCube;\n';
const VERT = PRECISION + `#define attribute in
#define varying out
uniform mat4 modelMatrix; uniform mat4 viewMatrix; uniform mat4 projectionMatrix;
in vec3 position; in vec3 normal; in vec2 uv; in mat4 instanceMatrix; in vec3 instanceColor;
`;
const FRAG = PRECISION + `#define varying in
#define texture2D texture
#define textureCube texture
#define gl_FragColor outColor
layout(location = 0) out highp vec4 outColor; uniform vec3 cameraPosition;
`;
/** One shader for every kind of surface. With ordinary materials, three.js builds it again for each mix of sides, transparency and
 * repeated models, and each build holds up the whole screen for about half a second. Single models have `instanceMatrix[0].w` at 1
 * and `instanceColor.r` below 0; repeated ones have 0 there and a color. */
export class OneShader extends THREE.RawShaderMaterial {
  constructor(vertex: string, fragment: string, rest: THREE.ShaderMaterialParameters) {
    super({ glslVersion: THREE.GLSL3, vertexShader: VERT + vertex, fragmentShader: FRAG + fragment, ...rest });
    Object.assign(this.defaultAttributeValues, { instanceMatrix: [0, 0, 0, 1], instanceColor: [-1, -1, -1], normal: [0, 0, 1] });
  }
}
