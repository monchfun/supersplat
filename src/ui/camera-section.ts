import { Button, NumericInput, SelectInput, VectorInput } from '@playcanvas/pcui';
import { Vec3 } from 'playcanvas';

import type { Events } from '../events';

import { i18n } from './localization';
import { PanelSection } from './panel-section';

class CameraSection extends PanelSection {
    constructor(events: Events) {
        super({ id: 'scene-camera', icon: '', localeKey: 'panel.scene.camera' });
        const position = new VectorInput({ precision: 3, dimensions: 3, placeholder: ['X', 'Y', 'Z'], value: [0, 0, 0] });
        const rotation = new VectorInput({ precision: 2, dimensions: 3, placeholder: ['X', 'Y', 'Z'], value: [0, 0, 0] });
        const fov = new NumericInput({ precision: 1, min: 10, max: 120, value: 60 });
        this.addRow('panel.scene.camera.position', position);
        this.addRow('panel.scene.camera.rotation', rotation);
        this.addRow('panel.scene.camera.fov', fov);

        const views = new SelectInput({ options: [] });
        views.placeholder = i18n.t('panel.scene.camera.choose-view');
        const save = new Button();
        i18n.bindText(save, 'panel.scene.camera.save');
        this.addRow('panel.scene.camera.views', views);
        this.content.append(save);

        let updating = false;
        let ready = false;
        let dragging = false;
        const inputs = [...position.inputs, ...rotation.inputs, fov];
        const refresh = () => {
            if (!ready || dragging || inputs.some((input) => input.dom.contains(document.activeElement))) return;
            const pose = events.invoke('camera.getPose');
            const angles = events.invoke('camera.viewRotation');
            updating = true;
            position.value = [pose.position.x, pose.position.y, pose.position.z];
            rotation.value = [angles.x, angles.y, angles.z];
            fov.value = pose.fov;
            updating = false;
        };
        const canEdit = () => ready && !updating;
        position.on('change', (value: number[]) => {
            if (canEdit() && value.every(Number.isFinite)) events.fire('camera.setViewPosition', new Vec3(value));
        });
        rotation.on('change', (value: number[]) => {
            if (canEdit() && value.every(Number.isFinite)) events.fire('camera.setViewRotation', new Vec3(value));
        });
        fov.on('change', (value: number) => {
            if (canEdit() && Number.isFinite(value)) events.fire('camera.setFov', value);
        });
        inputs.forEach((input) => {
            input.on('slider:mousedown', () => { dragging = true; });
            input.on('slider:mouseup', () => { dragging = false; });
        });
        views.on('change', (value: string | number) => {
            if (!ready || value === '' || value == null) return;
            const index = Number(value);
            if (Number.isInteger(index) && index >= 0) events.invoke('camera.views.apply', index);
        });
        save.on('click', () => {
            if (!ready) return;
            const list = events.invoke('camera.views') as { name: string }[];
            const name = window.prompt('Camera view name', `View ${list.length + 1}`);
            if (name?.trim()) events.invoke('camera.views.add', name.trim());
        });
        const refreshViews = () => {
            const options = (events.invoke('camera.views') as { name: string }[]).map((v, i) => ({ v: String(i), t: v.name }));
            views.options = options;
            views.value = null;
        };
        i18n.onChange(refreshViews, views);
        events.on('camera.views.changed', refreshViews);
        events.on('prerender', refresh);
        events.on('camera.fov', refresh);
        events.on('camera.poseReady', () => {
            ready = true;
            refresh();
        });
        refreshViews();
    }
}

export { CameraSection };
