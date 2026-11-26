import { Button, NumericInput, SelectInput, VectorInput } from '@playcanvas/pcui';
import { Vec3 } from 'playcanvas';

import type { Events } from '../events';

import { i18n } from './localization';
import { PanelSection } from './panel-section';

class CameraSection extends PanelSection {
    constructor(events: Events) {
        super({ id: 'scene-camera', icon: '', localeKey: 'panel.scene.camera' });
        const position = new VectorInput({ precision: 3, dimensions: 3, placeholder: ['X', 'Y', 'Z'], value: [0, 0, 0] });
        const target = new VectorInput({ precision: 3, dimensions: 3, placeholder: ['X', 'Y', 'Z'], value: [0, 0, 0] });
        const fov = new NumericInput({ precision: 1, min: 10, max: 120, value: 60 });
        this.addRow('panel.scene.camera.position', position);
        this.addRow('panel.scene.camera.target', target);
        this.addRow('panel.scene.camera.fov', fov);

        const views = new SelectInput({ options: [] });
        const save = new Button();
        i18n.bindText(save, 'panel.scene.camera.save');
        this.addRow('panel.scene.camera.views', views);
        this.content.append(save);

        let updating = false;
        let ready = false;
        const refresh = () => {
            if (!ready) return;
            if (this.dom.contains(document.activeElement)) return;
            const pose = events.invoke('camera.getPose');
            if (!pose) return;
            updating = true;
            position.value = [pose.position.x, pose.position.y, pose.position.z];
            target.value = [pose.target.x, pose.target.y, pose.target.z];
            fov.value = pose.fov;
            updating = false;
        };
        const apply = () => {
            if (updating) return;
            events.fire('camera.setPose', {
                position: new Vec3(...position.value as [number, number, number]),
                target: new Vec3(...target.value as [number, number, number]),
                fov: fov.value
            }, 0);
        };
        [position.inputs, target.inputs, fov].flat().forEach((input) => input.on('change', apply));
        views.on('change', (value: string | number) => {
            const index = Number(value);
            if (Number.isInteger(index) && index >= 0) events.invoke('camera.views.apply', index);
        });
        save.on('click', () => {
            const list = events.invoke('camera.views') as { name: string }[];
            const name = window.prompt('Camera view name', `View ${list.length + 1}`);
            if (name?.trim()) events.invoke('camera.views.add', name.trim());
        });
        const refreshViews = () => {
            const options = [{ v: '', t: i18n.t('panel.scene.camera.choose-view') }, ...(events.invoke('camera.views') as { name: string }[]).map((v, i) => ({ v: String(i), t: v.name }))];
            views.options = options;
            views.value = '';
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
