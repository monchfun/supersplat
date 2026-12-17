import { Button, Container, Label, NumericInput, SelectInput, VectorInput } from '@playcanvas/pcui';
import type { Element } from '@playcanvas/pcui';

import type { Events } from '../events';
import type { VirtualCameraData } from '../virtual-cameras';

import { i18n } from './localization';

class VirtualCameraPanel extends Container {
    constructor(events: Events) {
        super({ class: 'virtual-camera-panel', hidden: true });
        this.dom.addEventListener('pointerdown', (event) => event.stopPropagation());

        const title = new Label({ class: 'virtual-camera-title' });
        i18n.bindText(title, 'virtual-camera.title');

        const camera = new SelectInput({ options: [] });
        const position = new VectorInput({
            dimensions: 3,
            precision: 2,
            placeholder: ['X', 'Y', 'Z'],
            value: [0, 0, 0]
        });
        const rotation = new VectorInput({
            dimensions: 3,
            precision: 1,
            placeholder: ['X', 'Y', 'Z'],
            value: [0, 0, 0]
        });
        const fov = new NumericInput({ min: 1, max: 179, precision: 1, value: 60 });
        const move = new Button({ class: 'virtual-camera-mode' });
        const rotate = new Button({ class: 'virtual-camera-mode' });
        const focus = new Button({ class: 'virtual-camera-action', enabled: false });
        const remove = new Button({ class: 'virtual-camera-action', enabled: false });
        i18n.bindText(move, 'virtual-camera.translate');
        i18n.bindText(rotate, 'virtual-camera.rotate');
        i18n.bindText(focus, 'virtual-camera.focus');
        i18n.bindText(remove, 'virtual-camera.delete');

        const row = (key: string, control: Element) => {
            const wrapper = new Container({ class: 'virtual-camera-row' });
            const label = new Label({ class: 'virtual-camera-label' });
            i18n.bindText(label, key);
            wrapper.append(label);
            wrapper.append(control);
            this.append(wrapper);
        };

        this.append(title);
        row('virtual-camera.select', camera);
        row('virtual-camera.position', position);
        row('virtual-camera.rotation', rotation);
        row('virtual-camera.fov', fov);
        const modes = new Container({ class: 'virtual-camera-actions' });
        modes.append(move);
        modes.append(rotate);
        this.append(modes);
        const actions = new Container({ class: 'virtual-camera-actions' });
        actions.append(focus);
        actions.append(remove);
        this.append(actions);

        let updating = false;
        const sync = () => {
            if (!events.functions.has('virtualCameras.list')) return;
            const cameras = events.invoke('virtualCameras.list') as VirtualCameraData[];
            const selectedId = events.invoke('virtualCameras.selected');
            const selected = cameras.find((item) => item.id === selectedId);
            updating = true;
            camera.options = [
                { v: '', t: i18n.t('virtual-camera.none') },
                ...cameras.map((item) => ({ v: item.id, t: item.name }))
            ];
            camera.value = selectedId ?? '';
            if (selected) {
                position.value = [...selected.position];
                rotation.value = [...selected.rotation];
                fov.value = selected.fov;
            }
            position.enabled = rotation.enabled = fov.enabled = !!selected;
            focus.enabled = remove.enabled = !!selected;
            const mode = events.invoke('virtualCameras.mode');
            move.class[mode === 'translate' ? 'add' : 'remove']('active');
            rotate.class[mode === 'rotate' ? 'add' : 'remove']('active');
            updating = false;
        };

        camera.on('change', (value: string) => {
            if (!updating) events.fire('virtualCameras.select', value || null);
        });
        position.on('change', (value: number[]) => {
            if (!updating && value.length === 3 && value.every(Number.isFinite)) {
                events.fire('virtualCameras.update', { position: value });
            }
        });
        rotation.on('change', (value: number[]) => {
            if (!updating && value.length === 3 && value.every(Number.isFinite)) {
                events.fire('virtualCameras.update', { rotation: value });
            }
        });
        fov.on('change', (value: number) => {
            if (!updating && Number.isFinite(value)) events.fire('virtualCameras.update', { fov: value });
        });
        move.on('click', () => events.fire('virtualCameras.setMode', 'translate'));
        rotate.on('click', () => events.fire('virtualCameras.setMode', 'rotate'));
        focus.on('click', () => events.invoke('virtualCameras.focusSelected'));
        remove.on('click', () => events.fire('virtualCameras.deleteSelected'));
        events.on('virtualCameras.changed', sync);
        events.on('virtualCameras.modeChanged', sync);
        sync();
    }
}

export { VirtualCameraPanel };
