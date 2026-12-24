import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GarmentView } from "./api";

interface GarmentViewerProps {
  view: GarmentView;
  angle: number;
  showBody: boolean;
}

function buildMesh(
  points: number[][],
  faces: number[][],
  material: THREE.Material
): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(points.flat(), 3)
  );
  geometry.setIndex(faces.flat());
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, material);
}

function buildSeams(view: GarmentView): THREE.LineSegments {
  const positions = view.seams.flatMap((seam) =>
    seam
      .slice(1)
      .flatMap((point, index) => [
        ...view.vertices[seam[index]],
        ...view.vertices[point],
      ])
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(positions, 3)
  );
  return new THREE.LineSegments(
    geometry,
    new THREE.LineBasicMaterial({ color: 0x1e293b })
  );
}

function addLights(scene: THREE.Scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb8b0a6, 1.7));
  const lights: [number, number, number, number][] = [
    [-4, 6, 4, 1.7],
    [3, 2, -4, 1.7],
    [4, 1, 3, 0.5],
  ];
  for (const [x, y, z, strength] of lights) {
    const light = new THREE.DirectionalLight(0xffffff, strength);
    light.position.set(x, y, z);
    scene.add(light);
  }
}

export default function GarmentViewer({ view, angle, showBody }: GarmentViewerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<THREE.Mesh | null>(null);
  const turnRef = useRef<(degrees: number) => void>(() => undefined);
  const drawRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    host.append(renderer.domElement);

    const scene = new THREE.Scene();
    addLights(scene);
    const body = buildMesh(
      view.body.points,
      view.body.faces,
      new THREE.MeshStandardMaterial({ color: 0xc3beb3, roughness: 0.95 })
    );
    const garment = buildMesh(
      view.vertices,
      view.faces,
      new THREE.MeshStandardMaterial({
        color: 0x4f8fc4,
        roughness: 0.75,
        side: THREE.DoubleSide,
      })
    );
    scene.add(body, garment, buildSeams(view));
    bodyRef.current = body;

    const camera = new THREE.PerspectiveCamera(30, 1, 10, 12000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.minDistance = 500;
    controls.maxDistance = 8000;
    const draw = () => renderer.render(scene, camera);
    controls.addEventListener("change", draw);
    drawRef.current = draw;

    const heights = view.vertices.map((point) => point[1]);
    const low = heights.reduce((a, b) => Math.min(a, b));
    const high = heights.reduce((a, b) => Math.max(a, b));
    const middle = (low + high) / 2;
    const span = Math.max(900, (high - low) * 1.45);

    turnRef.current = (degrees) => {
      const radians = (degrees * Math.PI) / 180;
      const fitted = span / (2 * Math.tan((15 * Math.PI) / 180));
      const distance = fitted / Math.min(1, camera.aspect);
      controls.target.set(0, middle, 0);
      camera.position.set(
        Math.sin(radians) * distance,
        middle,
        Math.cos(radians) * distance
      );
      controls.update();
      draw();
    };

    const resize = () => {
      if (!host.clientWidth || !host.clientHeight) return;
      renderer.setSize(host.clientWidth, host.clientHeight);
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      draw();
    };
    resize();
    turnRef.current(0);
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    return () => {
      observer.disconnect();
      controls.dispose();
      scene.traverse((item) => {
        if (item instanceof THREE.Mesh || item instanceof THREE.LineSegments) {
          item.geometry.dispose();
          item.material.dispose();
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [view]);

  useEffect(() => {
    turnRef.current(angle);
  }, [angle, view]);

  useEffect(() => {
    if (!bodyRef.current) return;
    bodyRef.current.visible = showBody;
    drawRef.current();
  }, [showBody, view]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label="Mô phỏng trang phục trên người mẫu"
      className="absolute inset-0"
    />
  );
}
