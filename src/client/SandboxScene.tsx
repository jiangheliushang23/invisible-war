import { Canvas, useLoader, useThree } from '@react-three/fiber';
import { useLayoutEffect } from 'react';
import { DoubleSide, Mesh, type OrthographicCamera } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { REGIONS, type RegionId } from '../shared/protocol.js';
import { MAP_WIDTH, SECTOR_POSITION, VIEW_Y, VIEW_Z } from './boardLayout.js';

const TERRAIN_URL = new URL('./assets/kaykit-medieval.glb', import.meta.url).href;
const FLAG_COLORS = ['#f5ad6d', '#78dbaf', '#b7b6f6'];
const NEUTRAL_FLAG = '#b1bcae';
const LINKS: [RegionId, RegionId][] = [['A', 'C'], ['B', 'C'], ['C', 'D'], ['C', 'E'], ['A', 'D'], ['B', 'E']];
const TILE_SCALE = 1.68;
const TILE_RADIUS = 2 / Math.sqrt(3);
// A flag on the outer edge stays visible even when the castle and peaks are occupied.
const PENNANT = new Float32Array([
  0, 0, 0,  .40, -.02, .03,  .30, -.17, 0,
  0, 0, 0,  .30, -.17, 0,  0, -.32, 0,
  0, -.32, 0,  .30, -.17, 0,  .40, -.34, .03,
]);

function Flag({ owner, region }: { owner: number; region: RegionId }) {
  return <group position={[.86, region === 'E' ? -.11 : 0, region === 'D' ? -.26 : .34]}>
    <mesh position-y={.025}>
      <cylinderGeometry args={[.078, .11, .06, 6]} />
      <meshLambertMaterial color="#55432b" />
    </mesh>
    <mesh position-y={.49}>
      <cylinderGeometry args={[.015, .024, .94, 6]} />
      <meshBasicMaterial color="#e6cb90" />
    </mesh>
    <mesh position-y={.97}>
      <octahedronGeometry args={[.046]} />
      <meshBasicMaterial color="#ffdf93" />
    </mesh>
    <mesh position-y={.91} rotation-x={-.48}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[PENNANT, 3]} />
      </bufferGeometry>
      <meshBasicMaterial color={FLAG_COLORS[owner] ?? NEUTRAL_FLAG} side={DoubleSide} />
    </mesh>
  </group>;
}

function Sector({ region, tile, owner, selected }: { region: RegionId; tile: Mesh; owner: number; selected: boolean }) {
  const [x, z] = SECTOR_POSITION[region];
  return <group position={[x, 0, z]} scale={TILE_SCALE}>
    {/* Keep the GLB's quantization transform and share the cached resources across map switches. */}
    <mesh castShadow receiveShadow geometry={tile.geometry} material={tile.material} scale={tile.scale} dispose={null} />
    {selected && <mesh position-y={-.025} rotation-x={-Math.PI / 2}>
      <ringGeometry args={[TILE_RADIUS, TILE_RADIUS + .065, 6, 1, Math.PI / 6]} />
      <meshBasicMaterial color="#ffd383" side={DoubleSide} />
    </mesh>}
    <Flag owner={owner} region={region} />
  </group>;
}

function Route({ start, end }: { start: RegionId; end: RegionId }) {
  const [x0, z0] = SECTOR_POSITION[start];
  const [x1, z1] = SECTOR_POSITION[end];
  return <mesh position={[(x0 + x1) / 2, -1, (z0 + z1) / 2]} rotation-y={Math.atan2(x1 - x0, z1 - z0)}>
    <boxGeometry args={[.035, .02, Math.hypot(x1 - x0, z1 - z0)]} />
    <meshBasicMaterial color="#647658" />
  </mesh>;
}

type SceneProps = {
  owners: readonly number[]; selected: RegionId | null; onReady: () => void; onUnavailable: () => void;
};

function View({ onReady, onUnavailable }: Pick<SceneProps, 'onReady' | 'onUnavailable'>) {
  const { camera, size, gl, scene, invalidate } = useThree();
  useLayoutEffect(() => {
    const ortho = camera as OrthographicCamera;
    ortho.lookAt(0, 0, 0);
    ortho.zoom = size.width / MAP_WIDTH;
    ortho.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, invalidate]);
  useLayoutEffect(() => {
    const canvas = gl.domElement;
    canvas.addEventListener('webglcontextlost', onUnavailable);
    // The flat board remains playable until the complete scene has painted once.
    const previous = scene.onAfterRender;
    scene.onAfterRender = () => {
      scene.onAfterRender = previous;
      onReady();
    };
    return () => {
      scene.onAfterRender = previous;
      canvas.removeEventListener('webglcontextlost', onUnavailable);
    };
  }, [gl, scene, onReady, onUnavailable]);
  return null;
}

const camera = { position: [0, VIEW_Y, VIEW_Z] as [number, number, number], near: .1, far: 60 };
const settings = { antialias: true, alpha: true, powerPreference: 'low-power' } as const;
const pixelRatio: [number, number] = [1, 2];

export default function SandboxScene({ owners, selected, onReady, onUnavailable }: SceneProps) {
  // Resolve the file under the DOM error boundary, before allocating a WebGL context.
  const { nodes } = useLoader(GLTFLoader, TERRAIN_URL);
  return <Canvas orthographic flat shadows="percentage" camera={camera} gl={settings} dpr={pixelRatio} frameloop="demand" aria-hidden="true">
    <View onReady={onReady} onUnavailable={onUnavailable} />
    <hemisphereLight args={['#f3f8ff', '#a5b4d2', 1.7]} />
    {/* The terrain never moves. Only the first frame needs to render its shadow map. */}
    <directionalLight position={[-5, 10, 3]} color="#fff1d5" intensity={2.05} castShadow
      shadow-mapSize={[1024, 1024]} shadow-autoUpdate={false} shadow-needsUpdate
      shadow-camera-left={-7.5} shadow-camera-right={7.5} shadow-camera-top={8} shadow-camera-bottom={-8}
      shadow-bias={-.0003} shadow-normalBias={.026} shadow-radius={2.6} />
    <directionalLight position={[4, 2, -6]} color="#b3dfef" intensity={.65} />
    {LINKS.map(([start, end]) => <Route key={start + end} start={start} end={end} />)}
    {REGIONS.map((region, index) => {
      const tile = nodes[`Sector_${region}`];
      if (!(tile instanceof Mesh)) throw new Error(`Missing terrain mesh for ${region}`);
      return <Sector key={region} region={region} tile={tile} owner={owners[index]} selected={selected === region} />;
    })}
  </Canvas>;
}
