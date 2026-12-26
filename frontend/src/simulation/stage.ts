import {
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";
import { colorOfSize } from "../data/cutReport";
import { drawnRatio, SizeRatio } from "./compare";
import { Garment } from "./garment";

const FIELD_OF_VIEW = 24;
const MARGIN = 1.12;
const MAX_PIXEL_RATIO = 2;

interface Extent {
  height: number;
  radius: number;
}

export interface GarmentModel {
  group: Group;
  extent: Extent;
}

export function createModel({ mesh, size }: Garment): GarmentModel {
  const position = new Float32BufferAttribute(mesh.positions, 3);
  const surface = new BufferGeometry();
  surface.setAttribute("position", position);
  surface.setIndex(mesh.triangles);
  surface.computeVertexNormals();
  surface.computeBoundingBox();
  const seams = new BufferGeometry();
  seams.setAttribute("position", position);
  seams.setIndex(
    mesh.seams.flatMap((seam) =>
      seam.slice(1).flatMap((index, before) => [seam[before], index])
    )
  );
  const color = new Color(colorOfSize(size));
  const cloth = new MeshStandardMaterial({
    color,
    side: DoubleSide,
    roughness: 0.85,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  const thread = new LineBasicMaterial({
    color: color.clone().multiplyScalar(0.35),
  });
  const { min, max } = surface.boundingBox!;
  const parts = new Group();
  parts.add(new Mesh(surface, cloth), new LineSegments(seams, thread));
  parts.position.y = -(min.y + max.y) / 2;
  const group = new Group();
  group.add(parts);
  return {
    group,
    extent: {
      height: max.y - min.y,
      radius: Math.max(-min.x, max.x, -min.z, max.z),
    },
  };
}

export function stretchModel(
  { group, extent }: GarmentModel,
  real: SizeRatio
): GarmentModel {
  const drawn = drawnRatio(real);
  const wide = drawn.wide / real.wide;
  const tall = drawn.tall / real.tall;
  group.scale.set(wide, tall, wide);
  return {
    group,
    extent: { height: extent.height * tall, radius: extent.radius * wide },
  };
}

export function disposeModel({ group }: GarmentModel) {
  group.traverse((part) => {
    if (part instanceof Mesh || part instanceof LineSegments) {
      part.geometry.dispose();
      part.material.dispose();
    }
  });
}

export class GarmentStage {
  private readonly renderer = new WebGLRenderer({
    alpha: true,
    antialias: true,
  });
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 10, 50000);

  constructor() {
    const keyLight = new DirectionalLight(0xffffff, 2.2);
    keyLight.position.set(-3, 4, 5);
    const sideLight = new DirectionalLight(0xffffff, 0.9);
    sideLight.position.set(4, 1, 2);
    this.scene.add(
      new HemisphereLight(0xffffff, 0x999999, 1.3),
      keyLight,
      sideLight
    );
  }

  draw(
    canvas: HTMLCanvasElement,
    model: GarmentModel,
    largest: Extent,
    angle: number
  ) {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (width === 0 || height === 0) return;
    const ratio = Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO);
    this.renderer.setSize(width * ratio, height * ratio, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const slope = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
    const half = Math.max(
      largest.height / 2,
      largest.radius / this.camera.aspect
    );
    const distance = (half * MARGIN) / slope + largest.radius * 0.5;
    this.camera.position.set(0, distance * 0.12, distance);
    this.camera.lookAt(0, 0, 0);
    model.group.rotation.y = angle;
    this.scene.add(model.group);
    this.renderer.render(this.scene, this.camera);
    this.scene.remove(model.group);
    canvas.width = this.renderer.domElement.width;
    canvas.height = this.renderer.domElement.height;
    canvas.getContext("2d")?.drawImage(this.renderer.domElement, 0, 0);
  }

  dispose() {
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}

export function largestExtent(models: GarmentModel[]): Extent {
  return {
    height: Math.max(...models.map(({ extent }) => extent.height)),
    radius: Math.max(...models.map(({ extent }) => extent.radius)),
  };
}
