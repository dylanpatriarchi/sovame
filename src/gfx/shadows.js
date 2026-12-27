// Soft shadows that harden toward their caster: a blocker search sizes the
// penumbra, a rotated disc fills it. Replaces the plain lookup three.js does
// for BasicShadowMap, whose depth map can also be read raw (the volumetric
// light in post.js marches through the same map).
import * as THREE from 'three';

const PCSS = /* glsl */ `
  float gfxIgn( vec2 p ) { return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) ); }
  vec2 gfxDisc( int i, float count, float phi ) {
    float r = sqrt( ( float( i ) + 0.5 ) / count );
    float a = float( i ) * 2.399963229728653 + phi;
    return vec2( cos( a ), sin( a ) ) * r;
  }
  // shadowRadius > 0: penumbra grows with the distance to the caster, the
  // radius being its limit in texels. shadowRadius < 0: a fixed soft edge.
  float getShadow( sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
    if ( shadowIntensity < 0.004 ) return 1.0;
    vec3 c = shadowCoord.xyz / shadowCoord.w;
    // slope of the receiver in shadow space: keeps a wide kernel from
    // shadowing the very ground it lies on under a low sun
    vec3 dx = dFdx( c );
    vec3 dy = dFdy( c );
    float det = dx.x * dy.y - dx.y * dy.x;
    vec2 slope = abs( det ) > 1e-14 ? vec2( dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z ) / det : vec2( 0.0 );
    slope = clamp( slope, -14.0, 14.0 );
    vec2 e = min( c.xy, 1.0 - c.xy );
    float inside = smoothstep( 0.0, 0.06, min( e.x, e.y ) );
    if ( inside <= 0.0 || c.z > 1.0 ) return 1.0;
    c.z += shadowBias;
    float texel = 1.0 / shadowMapSize.x;
    float phi = gfxIgn( gl_FragCoord.xy ) * PI2;
    float radius = abs( shadowRadius ) * texel;
    if ( shadowRadius > 0.0 ) {
      float blockers = 0.0;
      float depth = 0.0;
      for ( int i = 0; i < 8; i ++ ) {
        vec2 o = gfxDisc( i, 8.0, phi ) * radius;
        float d = texture2D( shadowMap, c.xy + o ).r;
        if ( d < c.z + dot( o, slope ) - 0.0004 ) { blockers += 1.0; depth += d; }
      }
      if ( blockers < 0.5 ) return 1.0;
      radius = clamp( ( c.z - depth / blockers ) * 0.075, 1.4 * texel, radius );
    }
    float lit = 0.0;
    for ( int i = 0; i < 14; i ++ ) {
      vec2 o = gfxDisc( i, 14.0, phi + 1.3 ) * radius;
      lit += step( c.z + dot( o, slope ), texture2D( shadowMap, c.xy + o ).r );
    }
    return mix( 1.0, lit / 14.0, shadowIntensity * inside );
  }
`;

export function installSoftShadows(renderer) {
  const name = 'shadowmap_pars_fragment';
  const src = THREE.ShaderChunk[name];
  // the last getShadow is the basic one; its branch ends at the sun light's
  const from = src.lastIndexOf('float getShadow(');
  const to = src.lastIndexOf('#endif', src.indexOf('#if NUM_SUN_LIGHT_SHADOWS > 0', from));
  if (from < 0 || to < 0) {
    if (!src.includes('gfxDisc')) console.warn('soft shadows: three.js changed its shadow chunk, using hard ones');
  } else {
    THREE.ShaderChunk[name] = src.slice(0, from) + PCSS + src.slice(to);
  }
  renderer.shadowMap.type = THREE.BasicShadowMap;
}
