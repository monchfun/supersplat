import type { Container } from '@playcanvas/pcui';
import { ASPECT_MANUAL, CameraGizmo, Color, Entity, Quat, RotateGizmo, TranslateGizmo, Vec3, math } from 'playcanvas';

import type { Events } from './events';
import type { Scene } from './scene';
import type { Tool } from './tools/tool-manager';
import type { Tooltips } from './ui/tooltips';
import { VirtualCameraPanel } from './ui/virtual-camera-panel';

type VirtualCameraData = {
    id: string;
    name: string;
    position: [number, number, number];
    rotation: [number, number, number];
    fov: number;
    distance: number;
    frustumSize: [number, number, number];
};

type VirtualCameraUpdate = Partial<Pick<VirtualCameraData, 'position' | 'rotation' | 'fov' | 'frustumSize'>>;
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
        rotation: [...camera.rotation],
        frustumSize: normalizeFrustumSize(camera)
    }));

const normalizeFrustumSize = (camera: Partial<VirtualCameraData>): [number, number, number] => {
    const size = camera.frustumSize as number[] | undefined;
    if (size?.length === 3 && size.every((value) => Number.isFinite(value) && value > 0)) {
        return [size[0], size[1], size[2]];
    }
    const distance = Number.isFinite(camera.distance) && camera.distance > 0 ? camera.distance : 1;
    const legacyScale = (camera as { frustumScale?: number }).frustumScale;
    const depth = distance * (Number.isFinite(legacyScale) && legacyScale > 0 ? legacyScale : 1);
    const fov = Number.isFinite(camera.fov) ? camera.fov : 60;
    const height = 2 * depth * Math.tan((fov * math.DEG_TO_RAD) / 2);
    return [height, height, depth];
};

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
        camera.distance > 0 &&
        ((camera.frustumSize as number[] | undefined) === undefined ||
            (Array.isArray(camera.frustumSize) &&
                camera.frustumSize.length === 3 &&
                camera.frustumSize.every((size) => Number.isFinite(size) && size > 0))) &&
        ((camera as { frustumScale?: number }).frustumScale === undefined ||
            (Number.isFinite((camera as { frustumScale?: number }).frustumScale) &&
                (camera as { frustumScale: number }).frustumScale > 0))
    );
};

class VirtualCameras implements Tool {
    private cameras: VirtualCameraData[] = [];
    private selectedId: string | null = null;
    private nextId = 1;
    private saved = '[]';
    private readonly scene: Scene;
    private readonly events: Events;
    private readonly entity: Entity;
    private readonly cameraGizmo: CameraGizmo;
    private readonly translate: TranslateGizmo;
    private readonly rotate: RotateGizmo;
    private mode: 'translate' | 'rotate' = 'translate';
    private transformBefore: CameraSnapshot | null = null;
    private readonly toolbar: VirtualCameraPanel;
    active = false;

    constructor(events: Events, scene: Scene, canvasContainer: Container, tooltips: Tooltips) {
        this.events = events;
        this.scene = scene;
        this.entity = new Entity('virtualCamera');
        this.entity.addComponent('camera', { enabled: false });
        scene.app.root.addChild(this.entity);

        this.cameraGizmo = new CameraGizmo(scene.camera.camera, scene.gizmoLayer);
        this.cameraGizmo.handles = false;
        this.cameraGizmo.icon = false;
        this.cameraGizmo.lineThickness = 1.2;
        this.cameraGizmo.setTheme({ base: new Color(0.7, 0.7, 0.7, 1), occluded: new Color(0.7, 0.7, 0.7, 0.25) });

        this.translate = new TranslateGizmo(scene.camera.camera, scene.gizmoLayer);
        this.rotate = new RotateGizmo(scene.camera.camera, scene.gizmoLayer);
        this.rotate.rotationMode = 'orbit';
        this.translate.on('transform:start', () => {
            this.transformBefore = this.snapshot();
        });
        this.rotate.on('transform:start', () => {
            this.transformBefore = this.snapshot();
        });
        const setCoordSpace = (space: 'local' | 'world') => {
            this.translate.coordSpace = space;
            this.rotate.coordSpace = space;
            scene.forceRender = true;
        };
        setCoordSpace(events.invoke('tool.coordSpace'));
        events.on('tool.coordSpace', setCoordSpace);
        for (const gizmo of [this.translate, this.rotate]) {
            gizmo.on('render:update', () => {
                scene.forceRender = true;
            });
            gizmo.on('transform:move', () => this.captureEntity());
            gizmo.on('transform:end', () => this.commitTransform());
        }
        this.resizeGizmos();
        this.toolbar = new VirtualCameraPanel(events, tooltips);
        canvasContainer.append(this.toolbar);
        this.toolbar.hidden = true;
        events.on('camera.resize', () => this.resizeGizmos());
        events.on('camera.ortho', () => this.resizeGizmos());
        events.on('timeline.playing', (playing: boolean) => {
            if (playing && this.active && events.invoke('track.active') === 'camera') {
                events.fire('tool.deactivate');
            }
        });
        const leaveToolForCameraAnimation = () => {
            if (this.active && events.invoke('camera.animTrack').keys.length > 0) {
                events.fire('tool.deactivate');
            }
        };
        events.on('timeline.frame', leaveToolForCameraAnimation);
        events.on('timeline.time', leaveToolForCameraAnimation);

        events.function('virtualCameras.list', () => cloneCameras(this.cameras));
        events.function('virtualCameras.selected', () => this.selectedId);
        events.function('virtualCameras.mode', () => this.mode);
        events.function('virtualCameras.active', () => this.active);
        events.function('virtualCameras.serialize', () => cloneCameras(this.cameras));
        events.function('virtualCameras.dirty', () => JSON.stringify(this.cameras) !== this.saved);
        events.function('virtualCameras.focusSelected', () => this.focusSelected());
        events.on('virtualCameras.update', (update: VirtualCameraUpdate) => this.updateSelected(update));
        events.on('virtualCameras.captureView', () => this.add());
        events.on('virtualCameras.select', (id: string) => this.select(id));
        events.on('virtualCameras.delete', (id: string) => this.delete(id));
        events.on('virtualCameras.setMode', (mode: 'translate' | 'rotate') => this.setMode(mode));
        events.function('docDeserialize.virtualCameras', (value: unknown[] = []) => this.deserialize(value));
        events.on('doc.saved', () => {
            this.saved = JSON.stringify(this.cameras);
        });
        events.on('scene.clear', () => {
            if (this.active) events.fire('tool.deactivate');
            this.replace({ cameras: [], selectedId: null });
            this.saved = JSON.stringify(this.cameras);
        });
        this.notify();
    }

    activate() {
        if (this.events.invoke('timeline.playing') && this.events.invoke('track.active') === 'camera') {
            this.events.fire('timeline.setPlaying', false);
        }
        this.active = true;
        if (this.cameras.length === 0) this.add();
        else if (!this.selectedCamera()) this.select(this.cameras[0].id);
        this.toolbar.hidden = false;
        this.syncEntity();
        this.events.fire('virtualCameras.toolActivated');
        this.scene.forceRender = true;
    }

    deactivate() {
        this.active = false;
        this.toolbar.hidden = true;
        this.translate.detach();
        this.rotate.detach();
        this.cameraGizmo.detach();
        this.events.fire('virtualCameras.toolDeactivated');
        this.scene.forceRender = true;
    }

    setTransformMode(mode: 'translate' | 'rotate' | 'scale') {
        if (mode !== 'scale') this.setMode(mode);
        return true;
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
        if (!camera || !this.active) return;
        this.entity.setPosition(camera.position[0], camera.position[1], camera.position[2]);
        this.entity.setLocalEulerAngles(camera.rotation[0], camera.rotation[1], camera.rotation[2]);
        const [width, height, depth] = camera.frustumSize;
        this.entity.camera.horizontalFov = true;
        this.entity.camera.aspectRatioMode = ASPECT_MANUAL;
        this.entity.camera.aspectRatio = width / height;
        this.entity.camera.fov = 2 * Math.atan(width / (2 * depth)) * math.RAD_TO_DEG;
        this.entity.camera.nearClip = Math.min(0.1, depth * 0.01);
        this.entity.camera.farClip = depth;
        this.cameraGizmo.detach();
        this.cameraGizmo.attach([this.entity]);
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
        const frustumHeight = 2 * distance * Math.tan((pose.fov * math.DEG_TO_RAD) / 2);
        const frustumWidth = frustumHeight * Math.max(0.01, this.scene.camera.camera.aspectRatio);
        const camera: VirtualCameraData = {
            id: `camera-${cameraNumber}`,
            name: `Camera ${cameraNumber}`,
            position: [pose.position.x, pose.position.y, pose.position.z],
            rotation: [rotation.x, rotation.y, rotation.z],
            fov: pose.fov,
            distance,
            frustumSize: [frustumWidth, frustumHeight, distance]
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
            if (update.frustumSize?.length === 3 && update.frustumSize.every(Number.isFinite)) {
                camera.frustumSize = update.frustumSize.map((size) => Math.max(0.01, Math.min(1e6, size))) as [
                    number,
                    number,
                    number
                ];
            }
        });
    }

    private delete(id: string) {
        const index = this.cameras.findIndex((camera) => camera.id === id);
        if (index < 0) return;
        this.recordEdit('deleteVirtualCamera', () => {
            this.cameras.splice(index, 1);
            if (this.selectedId === id) {
                this.selectedId = this.cameras[Math.min(index, this.cameras.length - 1)]?.id ?? null;
            }
        });
        if (this.active && this.cameras.length === 0) this.events.fire('tool.deactivate');
    }

    private setMode(mode: 'translate' | 'rotate') {
        if (mode !== 'translate' && mode !== 'rotate') return;
        this.mode = mode;
        this.syncEntity();
        this.events.fire('virtualCameras.modeChanged', mode);
        this.scene.forceRender = true;
    }

    private focusSelected() {
        const camera = this.selectedCamera();
        if (!camera) return false;
        const rotation = new Quat().setFromEulerAngles(...camera.rotation);
        const forward = rotation.transformVector(Vec3.FORWARD, new Vec3());
        const position = new Vec3(...camera.position);
        const target = position.clone().addScaled(forward, camera.distance);
        this.events.fire('camera.setPose', { position, target, fov: camera.fov, roll: camera.rotation[2] }, 0);
        this.scene.camera.onUpdate(0);
        this.scene.forceRender = true;
        return true;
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
