import { Entity, Quat, RotateGizmo, TranslateGizmo, Vec3 } from 'playcanvas';

import type { Events } from './events';
import type { Scene } from './scene';

type VirtualCameraData = {
    id: string;
    name: string;
    position: [number, number, number];
    rotation: [number, number, number];
    fov: number;
    distance: number;
};

type VirtualCameraUpdate = Partial<Pick<VirtualCameraData, 'position' | 'rotation' | 'fov'>>;
type CameraSnapshot = { cameras: VirtualCameraData[]; selectedId: string | null };

class VirtualCameraEditOp {
    readonly name: string;
    private readonly applySnapshot: (snapshot: CameraSnapshot) => void;
    private readonly before: CameraSnapshot;
    private readonly after: CameraSnapshot;

    constructor(
        name: string,
        applySnapshot: (snapshot: CameraSnapshot) => void,
        before: CameraSnapshot,
        after: CameraSnapshot
    ) {
        this.name = name;
        this.applySnapshot = applySnapshot;
        this.before = before;
        this.after = after;
    }

    do() {
        this.applySnapshot(this.after);
    }

    undo() {
        this.applySnapshot(this.before);
    }
}

const cloneCameras = (cameras: VirtualCameraData[]): VirtualCameraData[] =>
    cameras.map((camera) => ({
        ...camera,
        position: [...camera.position],
        rotation: [...camera.rotation]
    }));

const validCamera = (value: unknown): value is VirtualCameraData => {
    if (!value || typeof value !== 'object') return false;
    const camera = value as Partial<VirtualCameraData>;
    return (
        typeof camera.id === 'string' &&
        typeof camera.name === 'string' &&
        Array.isArray(camera.position) &&
        camera.position.length === 3 &&
        camera.position.every(Number.isFinite) &&
        Array.isArray(camera.rotation) &&
        camera.rotation.length === 3 &&
        camera.rotation.every(Number.isFinite) &&
        Number.isFinite(camera.fov) &&
        camera.fov > 0 &&
        camera.fov < 180 &&
        Number.isFinite(camera.distance) &&
        camera.distance > 0
    );
};

class VirtualCameras {
    private cameras: VirtualCameraData[] = [];
    private selectedId: string | null = null;
    private nextId = 1;
    private saved = '[]';
    private readonly scene: Scene;
    private readonly events: Events;
    private readonly entity: Entity;
    private readonly translate: TranslateGizmo;
    private readonly rotate: RotateGizmo;
    private mode: 'translate' | 'rotate' = 'translate';
    private transformBefore: CameraSnapshot | null = null;
    private readonly screen = new Vec3();

    constructor(events: Events, scene: Scene) {
        this.events = events;
        this.scene = scene;
        this.entity = new Entity('virtualCamera');
        scene.app.root.addChild(this.entity);

        this.translate = new TranslateGizmo(scene.camera.camera, scene.gizmoLayer);
        this.rotate = new RotateGizmo(scene.camera.camera, scene.gizmoLayer);
        this.rotate.rotationMode = 'orbit';
        this.translate.on('transform:start', () => {
            this.transformBefore = this.snapshot();
        });
        this.rotate.on('transform:start', () => {
            this.transformBefore = this.snapshot();
        });
        for (const gizmo of [this.translate, this.rotate]) {
            gizmo.coordSpace = 'world';
            gizmo.on('render:update', () => {
                scene.forceRender = true;
            });
            gizmo.on('transform:move', () => this.captureEntity());
            gizmo.on('transform:end', () => this.commitTransform());
        }
        this.resizeGizmos();
        events.on('camera.resize', () => this.resizeGizmos());
        events.on('camera.ortho', () => this.resizeGizmos());

        events.function('virtualCameras.list', () => cloneCameras(this.cameras));
        events.function('virtualCameras.selected', () => this.selectedId);
        events.function('virtualCameras.mode', () => this.mode);
        events.function('virtualCameras.has', () => this.cameras.length > 0);
        events.function('virtualCameras.gizmos', () => this.gizmoData());
        events.function('virtualCameras.serialize', () => cloneCameras(this.cameras));
        events.function('virtualCameras.dirty', () => JSON.stringify(this.cameras) !== this.saved);
        events.function('virtualCameras.focusSelected', () => this.focusSelected());
        events.on('virtualCameras.add', () => this.add());
        events.on('virtualCameras.select', (id: string | null) => this.select(id));
        events.on('virtualCameras.update', (update: VirtualCameraUpdate) => this.updateSelected(update));
        events.on('virtualCameras.deleteSelected', () => this.deleteSelected());
        events.on('virtualCameras.setMode', (mode: 'translate' | 'rotate') => this.setMode(mode));
        events.function('docDeserialize.virtualCameras', (value: unknown[] = []) => this.deserialize(value));
        events.on('doc.saved', () => {
            this.saved = JSON.stringify(this.cameras);
        });
        events.on('scene.clear', () => {
            this.replace({ cameras: [], selectedId: null });
            this.saved = JSON.stringify(this.cameras);
        });

        const pickCamera = (event: PointerEvent) => {
            if (event.button !== 0 || this.cameras.length === 0) return;
            const rect = scene.canvas.getBoundingClientRect();
            let nearest: VirtualCameraData | null = null;
            let nearestDistance = 16 * 16;
            for (const camera of this.cameras) {
                this.project(camera.position);
                if (this.screen.z < 0 || this.screen.z > 1) continue;
                const dx = this.screen.x * rect.width - (event.clientX - rect.left);
                const dy = this.screen.y * rect.height - (event.clientY - rect.top);
                const distance = dx * dx + dy * dy;
                if (distance < nearestDistance) {
                    nearest = camera;
                    nearestDistance = distance;
                }
            }
            if (nearest) {
                event.preventDefault();
                event.stopPropagation();
                event.stopImmediatePropagation();
                this.select(nearest.id);
            }
        };
        scene.canvas.addEventListener('pointerdown', pickCamera, true);
        this.notify();
    }

    private resizeGizmos() {
        const { camera, canvas } = this.scene;
        const size = camera.ortho
            ? 1125 / Math.max(1, canvas.clientHeight)
            : 1200 / Math.max(1, canvas.clientWidth, canvas.clientHeight);
        this.translate.size = size;
        this.rotate.size = size;
    }

    private snapshot(): CameraSnapshot {
        return { cameras: cloneCameras(this.cameras), selectedId: this.selectedId };
    }

    private recordEdit(name: string, change: () => void) {
        const before = this.snapshot();
        change();
        const after = this.snapshot();
        if (JSON.stringify(before) !== JSON.stringify(after)) {
            this.notify();
            this.events.fire(
                'edit.add',
                new VirtualCameraEditOp(name, (snapshot) => this.replace(snapshot), before, after),
                true
            );
        }
    }

    private notify() {
        this.syncEntity();
        this.events.fire('virtualCameras.changed', this.snapshot());
        this.scene.forceRender = true;
    }

    private replace(snapshot: CameraSnapshot) {
        this.cameras = cloneCameras(snapshot.cameras);
        this.selectedId = this.cameras.some((camera) => camera.id === snapshot.selectedId) ? snapshot.selectedId : null;
        this.notify();
    }

    private select(id: string | null) {
        const selectedId = this.cameras.some((camera) => camera.id === id) ? id : null;
        if (selectedId === this.selectedId) return;
        this.selectedId = selectedId;
        this.syncEntity();
        this.events.fire('virtualCameras.changed', this.snapshot());
        this.scene.forceRender = true;
    }

    private selectedCamera() {
        return this.cameras.find((camera) => camera.id === this.selectedId) ?? null;
    }

    private syncEntity() {
        const camera = this.selectedCamera();
        this.translate.detach();
        this.rotate.detach();
        if (!camera) return;
        this.entity.setPosition(camera.position[0], camera.position[1], camera.position[2]);
        this.entity.setLocalEulerAngles(camera.rotation[0], camera.rotation[1], camera.rotation[2]);
        (this.mode === 'translate' ? this.translate : this.rotate).attach([this.entity]);
    }

    private captureEntity() {
        const camera = this.selectedCamera();
        if (!camera) return;
        const position = this.entity.getPosition();
        const rotation = this.entity.getLocalEulerAngles();
        camera.position = [position.x, position.y, position.z];
        camera.rotation = [rotation.x, rotation.y, rotation.z];
        this.events.fire('virtualCameras.changed', this.snapshot());
        this.scene.forceRender = true;
    }

    private commitTransform() {
        const before = this.transformBefore;
        this.transformBefore = null;
        if (!before || JSON.stringify(before) === JSON.stringify(this.snapshot())) return;
        this.events.fire(
            'edit.add',
            new VirtualCameraEditOp(
                'transformVirtualCamera',
                (snapshot) => this.replace(snapshot),
                before,
                this.snapshot()
            ),
            true
        );
    }

    private add() {
        const pose = this.events.invoke('camera.getPose');
        const rotation = this.scene.camera.viewRotation;
        const distance = Math.max(
            0.01,
            Math.hypot(
                pose.target.x - pose.position.x,
                pose.target.y - pose.position.y,
                pose.target.z - pose.position.z
            )
        );
        const cameraNumber = this.nextId++;
        const camera: VirtualCameraData = {
            id: `camera-${cameraNumber}`,
            name: `Camera ${cameraNumber}`,
            position: [pose.position.x, pose.position.y, pose.position.z],
            rotation: [rotation.x, rotation.y, rotation.z],
            fov: pose.fov,
            distance
        };
        this.recordEdit('addVirtualCamera', () => {
            this.cameras.push(camera);
            this.selectedId = camera.id;
        });
    }

    private updateSelected(update: VirtualCameraUpdate) {
        const camera = this.selectedCamera();
        if (!camera) return;
        this.recordEdit('updateVirtualCamera', () => {
            if (update.position?.every(Number.isFinite)) camera.position = [...update.position];
            if (update.rotation?.every(Number.isFinite)) camera.rotation = [...update.rotation];
            if (Number.isFinite(update.fov)) camera.fov = Math.max(1, Math.min(179, update.fov));
        });
    }

    private deleteSelected() {
        if (!this.selectedCamera()) return;
        this.recordEdit('deleteVirtualCamera', () => {
            this.cameras = this.cameras.filter((camera) => camera.id !== this.selectedId);
            this.selectedId = this.cameras.at(-1)?.id ?? null;
        });
    }

    private setMode(mode: 'translate' | 'rotate') {
        if (mode !== 'translate' && mode !== 'rotate') return;
        this.mode = mode;
        this.syncEntity();
        this.events.fire('virtualCameras.modeChanged', mode);
    }

    private focusSelected() {
        const camera = this.selectedCamera();
        if (!camera) return false;
        this.scene.camera.fov = camera.fov;
        this.scene.camera.setViewRotation(new Vec3(...camera.rotation));
        this.scene.camera.setViewPosition(new Vec3(...camera.position));
        this.scene.camera.onUpdate(0);
        this.scene.forceRender = true;
        return true;
    }

    private gizmoData() {
        return this.cameras.map((camera) => {
            const rotation = new Quat().setFromEulerAngles(...camera.rotation);
            const forward = rotation.transformVector(Vec3.FORWARD, new Vec3());
            const position = new Vec3(...camera.position);
            const target = position.clone().addScaled(forward, camera.distance);
            return { id: camera.id, position, target, selected: camera.id === this.selectedId };
        });
    }

    private project(position: number[]) {
        this.scene.camera.worldToScreen(new Vec3(...position), this.screen);
    }

    private deserialize(value: unknown[]) {
        const cameras = Array.isArray(value) ? value.filter(validCamera) : [];
        this.cameras = cloneCameras(cameras);
        this.nextId = this.cameras.reduce((next, camera) => {
            const match = /^camera-(\d+)$/.exec(camera.id);
            return match ? Math.max(next, Number(match[1]) + 1) : next;
        }, 1);
        this.selectedId = null;
        this.saved = JSON.stringify(this.cameras);
        this.notify();
    }
}

export { VirtualCameras };
export type { VirtualCameraData, VirtualCameraUpdate };
