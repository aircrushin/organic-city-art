import * as T from './three.module.js';

export function crystal() {
  return new T.ShaderMaterial({
    vertexColors: true,
    uniforms: {
      painting: { value: null }, cropUV: { value: new T.Vector4() }, focalLength: { value: 0 },
      env: { value: new T.Color(0x7552ab) }, time: { value: 0 },
      rest: { value: 0 }, charge: { value: 0 }, warp: { value: 0 }
    },
    vertexShader: `
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 p, n, eye, coat;
      void main(){
        p = position;
        coat = color;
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
      varying vec3 p,n,eye,coat;
      uniform float time,charge,warp,rest,focalLength;
      uniform vec3 env;
      uniform sampler2D painting;
      uniform vec4 cropUV;

      // The painting is in linear light after sRGB texture decoding. Keep the
      // slow ambient swatch as a fallback when there is no live canvas.
      vec3 artwork(vec2 uv, float blur) {
        if (focalLength == 0.) return env;
        return texture2D(painting, uv, blur).rgb;
      }

      void main(){
        vec3 N=normalize(n), V=normalize(eye), R=reflect(-V,N);
        float facing=clamp(dot(N,V),0.,1.);
        float edge=pow(1.-facing,3.2);
        float light=max(0.,dot(N,normalize(vec3(-.45,.8,.4))));
        vec2 uv=gl_FragCoord.xy*cropUV.xy+cropUV.zw;

        // A thicker lens through the chest and flanks, almost clear at the
        // extremities. Project the bent ray into the painting behind the hare.
        float body=smoothstep(.18,.56,p.y)*(1.-smoothstep(.97,1.32,p.y));
        float thickness=mix(.13,.54,body)*(.5+.5*facing);
        vec3 ray=refract(-V,N,1./1.48);
        vec2 shift=(ray.xy/max(.35,-ray.z)+V.xy/V.z)*thickness*focalLength/eye.z;
        vec3 through=artwork(uv+shift,0.);
        through.r=artwork(uv+.955*shift,0.).r;
        through.b=artwork(uv+1.045*shift,0.).b;
        vec3 reflection=artwork(uv+.23*R.xy,1.);
        float brightness=dot(artwork(uv,3.),vec3(.2126,.7152,.0722));
        float daylight=smoothstep(.08,.66,brightness);

        // Deepen the glass just inside the rim. Keep some of the painting's
        // saturated darks instead of adding a diffuse white coat over them.
        vec3 glass=through*exp(-thickness*vec3(1.56,.67,.26))*(.72-.38*daylight);
        glass+=env*.035+vec3(.001,.005,.021)+vec3(.002,.049,.125)*light;
        glass+=reflection*(.075+.34*edge+.08*light);
        glass*=mix(.12,1.,smoothstep(.24,.75,facing));
        float vein=sin(13.*p.y+7.*p.z+sin(12.*p.x+time)+2.*R.x);
        vec3 film=.5+.5*cos(vec3(0.,2.,4.)+R.y*5.+vein*1.8+time*.52);
        float band=pow(.5+.5*sin(R.y*9.+vein+R.x*2.),18.);
        glass+=film*film*(.005+.31*band+.036*edge);

        // Narrow specular streaks stay legible against the refracted image.
        glass+=vec3(.035,.43,.91)*pow(max(0.,-R.x),10.);
        glass+=vec3(.68,.95,1.)*pow(max(0.,R.y),42.);
        glass+=vec3(.015,.76,1.)*edge*(1.28-.62*daylight);
        float tips=max(smoothstep(1.32,1.9,p.y),smoothstep(.66,.84,p.x)*smoothstep(.59,.74,p.y));
        float pulse=pow(.5+.5*cos(18.*p.y+vein-7.*time),6.);
        glass+=charge*vec3(.085,.44,.95)*(tips*1.65+edge+.35*pulse);
        glass=mix(glass,.55*glass+film*(.29+band)+vec3(.95,.87,.74)*(edge+.5*band),warp);

        // Keep the depth of the sockets underneath the cut stones.
        float clear=smoothstep(.13,.43,coat.b);
        float glint=pow(max(0.,dot(R,normalize(vec3(-.52,.68,.5)))),38.);
        vec3 c=mix(.38*coat,glass,clear)+vec3(.63,.87,1.)*glint;
        gl_FragColor=vec4(c*(1.-.38*rest),1.);
        #include <colorspace_fragment>
      }`
  });
}

// The stones share the glass capture. Their flat normals sample a different
// reflection on each facet, with no timed sparkle or second canvas upload.
export function cutCrystal(uniforms) {
  return new T.ShaderMaterial({
    vertexColors: true, uniforms,
    vertexShader: `
      varying vec3 normalView, eye, tint;
      varying vec2 stoneXY;
      void main(){
        vec4 mv=modelViewMatrix*vec4(position,1.);
        stoneXY=position.xy;
        normalView=normalMatrix*normal;
        eye=-mv.xyz;
        tint=color;
        gl_Position=projectionMatrix*mv;
      }`,
    fragmentShader: `
      varying vec3 normalView, eye, tint;
      varying vec2 stoneXY;
      uniform sampler2D painting;
      uniform vec4 cropUV;
      uniform float focalLength,charge,warp,rest;
      uniform vec3 env;
      void main(){
        vec3 N=normalize(normalView), V=normalize(eye), R=reflect(-V,N);
        vec2 uv=gl_FragCoord.xy*cropUV.xy+cropUV.zw;
        vec3 reflected=focalLength>0. ? texture2D(painting,uv+.27*R.xy,1.).rgb : env;
        float fire=smoothstep(.02,.32,max(tint.r,tint.b));
        float key=pow(max(0.,dot(R,normalize(vec3(-.46,.67,.58)))),14.);
        float strip=pow(max(0.,dot(R,normalize(vec3(.68,.32,.57)))),26.);
        float rim=pow(1.-clamp(dot(N,V),0.,1.),3.);
        vec3 c=tint*(.74+.36*N.y+.25*charge+.38*warp);
        c+=reflected*(.025+.32*fire)+vec3(.25,.77,1.)*rim*.36;
        c+=vec3(.87,.97,1.)*(key+.76*strip)*(.05+1.65*fire);
        // Both eyes have the same centre in the head's XY plane. A small
        // catchlight crosses the dark table as the viewing angle changes.
        vec2 iris=(stoneXY-vec2(-.280,.121))/vec2(.027,.022);
        vec2 spot=iris-vec2(-.32,.32)-.17*R.xy;
        float shine=exp(-14.*dot(spot,spot));
        float depth=exp(-4.*dot(iris+vec2(0.,.72),iris+vec2(0.,.72)));
        c+=vec3(.015,.26,.69)*depth+vec3(1.25,1.6,1.8)*shine;
        gl_FragColor=vec4(c*(1.-.2*rest),1.);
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
  const tips = [glow(bones.Tip_L,0x75deff,.146,.325,.086), glow(bones.Tip_R,0x75deff,.146,.325,-.086)];
  const tail = glow(bones.Tail,0x83eaff,.158,.104,0);
  const hindPads = [bones.HindPad_L, bones.HindPad_R];
  const forePads = [bones.ForePad_L, bones.ForePad_R];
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
  let lastStep = 0, nextPrint = 0;
  const dust = new T.BufferGeometry();
  const motes = Array.from({length: 320}, () => ({ a: Math.random()*Math.PI*2,
    r: 0.85 + Math.random()*6, z: Math.random()*20-14 }));
  const coords = new T.BufferAttribute(new Float32Array(motes.length*3),3);
  dust.setAttribute('position',coords);
  const cloud = new T.Points(dust, new T.PointsMaterial({ map, color: 0xb7f6ff, size: .085,
    transparent: true, depthWrite: false, blending: T.AdditiveBlending }));
  cloud.frustumCulled = false;
  scene.add(cloud);
  return (m, dt, rabbit, height, run) => {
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
    const step = Math.floor(m.stride);
    const landing = m.impact === 1;
    if ((step !== lastStep && run > .25 && m.state === 'run') || landing) {
      ring.position.set(0,0,0);
      for (const pad of landing ? forePads : hindPads) {
        const mark = prints[nextPrint++ % prints.length];
        pad.getWorldPosition(mark.position);
        mark.position.y = .015;
        ring.position.addScaledVector(mark.position, .5);
        mark.material.opacity = .86;
        mark.scale.set(.42,.14,1);
      }
    }
    lastStep = step;
    for (const mark of prints) {
      mark.position.z += m.distance*9;
      mark.material.opacity *= Math.exp(-dt*3.4);
    }
    ring.scale.setScalar(.33+1.7*(1-m.impact));
    ring.material.opacity = .72*m.impact;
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
