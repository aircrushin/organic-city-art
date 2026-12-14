import * as T from './three.module.js';

export function crystal() {
  return new T.ShaderMaterial({
    uniforms: { env: { value: new T.Color(0x7552ab) }, time: { value: 0 },
      rest: { value: 0 }, charge: { value: 0 }, warp: { value: 0 } },
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 p, n, eye;
      void main(){
        p = position;
        #include <beginnormal_vertex>
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        n = normalMatrix * objectNormal;
        vec4 mv = modelViewMatrix * vec4(transformed,1.);
        eye = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 p,n,eye;
      uniform float time,charge,warp,rest;
      uniform vec3 env;
      void main(){
        vec3 N=normalize(n), V=normalize(eye), R=reflect(-V,N);
        float edge=pow(1.-max(0.,dot(N,V)),2.1);
        float light=max(0.,dot(N,normalize(vec3(-.45,.8,.4))));
        float vein=sin(13.*p.y+7.*p.z+sin(12.*p.x+time)+2.*R.x);
        vec3 film=.5+.5*cos(vec3(0.,2.,4.)+R.y*5.+vein*1.8+time*.52);
        float stripe=pow(.5+.5*sin(R.y*9.+vein+R.x*2.),10.);
        vec3 c=vec3(.002,.008,.034)+vec3(.005,.08,.24)*light;
        c+=env*(.04+.19*light)+film*film*(.025+.34*stripe);
        c+=vec3(.035,.38,.85)*pow(max(0.,-R.x),5.);
        c+=vec3(.01,.66,1.)*edge+vec3(.55,.86,1.)*pow(max(0.,R.y),18.);
        float tips=max(smoothstep(.36,.86,p.y),smoothstep(.63,.78,p.x)*smoothstep(-.32,-.1,p.y));
        float pulse=pow(.5+.5*cos(21.*p.y+vein*1.5-7.*time),9.);
        c+=charge*vec3(.085,.44,.95)*(tips*1.65+edge+.42*pulse);
        c=mix(c,film*(.35+stripe)+vec3(.95,.87,.74)*(edge+stripe)+c*.44,warp);
        gl_FragColor=vec4(c*(1.-.48*rest),1.);
        #include <colorspace_fragment>
      }`
  });
}

function haloTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(64,64,0,64,64,64);
  for (const [r, alpha] of [[0,1],[0.18,0.58],[0.48,0.17],[1,0]]) {
    grad.addColorStop(r, `rgba(214,251,255,${alpha})`);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0,0,128,128);
  return new T.CanvasTexture(canvas);
}

function portal() {
  return new T.Mesh(new T.PlaneGeometry(5,5), new T.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { progress: {value: 0} },
    vertexShader: `varying vec2 v; void main(){v=uv-.5; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 v; uniform float progress;
      void main(){
        float a=atan(v.y,v.x), t=progress*5.;
        float d=length(v)-.35+.007*sin(6.*a+t)+.004*cos(11.*a-t*2.);
        float wave=sin(415.*d+sin(7.*a+t)+2.*cos(4.*a-t));
        vec3 pearl=.7+.3*cos(vec3(.1,2.2,4.4)+wave+3.*a+120.*d-t);
        float filaments=exp(-46.*abs(d))*(.7+.32*wave)+exp(-190.*abs(d));
        gl_FragColor=vec4(pearl+vec3(.3,.19,.04)*filaments, min(1.,filaments)*sin(progress*3.14159));
      }`
  }));
}

export function makeEffects(scene, bones) {
  const map = haloTexture();
  function glow(parent, color, x, y, z) {
    const sprite = new T.Sprite(new T.SpriteMaterial({ map, color, transparent: true,
      depthWrite: false, blending: T.AdditiveBlending }));
    parent.add(sprite);
    sprite.position.set(x,y,z);
    return sprite;
  }
  const tips = [glow(bones.EarTip_L,0x75deff,.11,.23,.12), glow(bones.EarTip_R,0x75deff,.11,.23,-.12)];
  const tail = glow(bones.Tail,0x83eaff,.21,.25,0);
  // Fill the loop in the scan with a luminous pearl, attached to its moving base.
  const pearl = new T.Mesh(new T.SphereGeometry(.154,24,16), new T.ShaderMaterial({
    vertexShader: `varying vec3 n; void main(){ n=normalMatrix*normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec3 n; void main(){
      vec3 N=normalize(n);
      float shine=pow(max(0.,dot(N,normalize(vec3(-.44,.58,.8)))),4.);
      gl_FragColor=vec4(vec3(.09,.29,.61)+vec3(.72,.68,.4)*shine+vec3(.3,.6,.55)*pow(1.-abs(N.z),2.),1.);
    }`
  }));
  pearl.position.set(.16,.21,0);
  bones.Tail.add(pearl);
  const shadow = new T.Mesh(new T.PlaneGeometry(2.1,2.6), new T.MeshBasicMaterial({
    map, color: 0x070c24, transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI/2;
  const gate = portal();
  // Swept tail strands recede toward the camera during the leap.
  const stream = Array.from({length: 24}, () => glow(scene,0x81dcff,0,0,0));
  const origin = new T.Vector3();
  scene.add(shadow, gate);
  const prints = Array.from({length: 12}, () => {
    const mark = glow(scene,0x68ecff,0,0,0);
    mark.material.opacity = 0;
    return mark;
  });
  const ring = new T.Mesh(new T.RingGeometry(.96,1,80), new T.MeshBasicMaterial({
    color: 0xb5faff, transparent: true, depthWrite: false }));
  ring.rotation.x = -Math.PI/2;
  scene.add(ring);
  let nextPrint = 0;
  const hindFeet = [bones.BackFoot_L, bones.BackFoot_R];
  const dust = new T.BufferGeometry();
  const motes = Array.from({length: 320}, () => ({ a: Math.random()*Math.PI*2,
    r: 0.85 + Math.random()*6, z: Math.random()*20-14 }));
  const coords = new T.BufferAttribute(new Float32Array(motes.length*3),3);
  dust.setAttribute('position',coords);
  const cloud = new T.Points(dust, new T.PointsMaterial({ map, color: 0xb7f6ff, size: .085,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  cloud.frustumCulled = false;
  scene.add(cloud);
  return (m, dt, rabbit, height) => {
    const {x,z} = rabbit.position;
    const energy = m.charge + m.warp;
    for (const tip of tips) {
      tip.scale.setScalar(.32+.45*energy);
      tip.material.opacity = .10+.34*energy;
    }
    tail.scale.setScalar(.48+.44*energy);
    tail.material.opacity = .24+.36*energy;
    tail.getWorldPosition(origin);
    stream.forEach((spark, i) => {
      spark.visible = !m.reduced && m.warp > .01;
      if (!spark.visible) return;
      const t = i / stream.length;
      spark.position.copy(origin);
      spark.position.z += 4.5 * t * m.warp;
      spark.position.y -= t * height;
      spark.position.x += t * (.21 * Math.sin(11*t + m.time*6) - m.steer);
      spark.material.opacity = .44 * (1-t) * m.warp;
      spark.scale.setScalar(.54-.35*t);
    });
    shadow.position.set(x,0,z);
    shadow.material.opacity = .88/(1+height*4);
    for (const mark of prints) {
      mark.position.z += m.distance*9;
      mark.material.opacity *= Math.exp(-dt*3.4);
    }
    if (!m.reduced && (m.step || m.impact === 1)) {
      ring.position.set(0, 0, 0);
      for (const foot of hindFeet) {
        const mark = prints[nextPrint++ % prints.length];
        foot.localToWorld(mark.position.set(-0.095, -0.335, 0));
        mark.position.y = 0.015;
        mark.material.opacity = m.impact === 1 ? 0.86 : 0.62 + 0.2 * m.accent;
        mark.scale.set(.42,.14,1);
        ring.position.addScaledVector(mark.position, 0.5);
      }
    }
    ring.scale.setScalar(.33+1.7*(1-m.impact));
    ring.material.opacity = m.reduced ? 0 : .72*m.impact;
    gate.visible = m.state === 'warp' && !m.reduced;
    if (gate.visible) {
      gate.position.set(x,1.95,-5+12*m.flight);
      gate.material.uniforms.progress.value = m.flight;
    }
    cloud.visible = !m.reduced;
    cloud.material.size = .082+.023*energy;
    cloud.material.opacity = .74-.53*m.rest-.49*m.charge;
    motes.forEach((particle, i) => {
      particle.z = ((particle.z+14+m.distance*14)%20+20)%20-14;
      const a = particle.a + m.time*.042;
      const r = particle.r*(1-m.charge*.72);
      coords.setXYZ(i, x*m.charge + Math.sin(a)*r, 1.35+Math.cos(a)*r, particle.z*(1-m.charge*.91));
    });
    coords.needsUpdate = true;
  };
}
