import { Button, Container, Label, NumericInput, VectorInput } from '@playcanvas/pcui';

import type { Events } from '../events';

import { i18n } from './localization';
import type { Tooltips } from './tooltips';

class VirtualCameraPanel extends Container {
    constructor(events: Events, tooltips: Tooltips) {
        super({ class: ['select-toolbar', 'virtual-camera-toolbar'], hidden: true });

        ['pointerdown', 'pointerup', 'pointermove', 'wheel', 'dblclick'].forEach((name) => {
            this.dom.addEventListener(name, (event) => event.stopPropagation());
        });

        const translate = new Button({ class: 'select-toolbar-mode', icon: 'E111' });
        const rotate = new Button({ class: 'select-toolbar-mode', icon: 'E113' });
        const updateModeLabels = () => {
            translate.dom.setAttribute('aria-label', i18n.t('virtual-camera.translate'));
            rotate.dom.setAttribute('aria-label', i18n.t('virtual-camera.rotate'));
        };
        i18n.onChange(updateModeLabels, translate);
        updateModeLabels();
        const modes = new Container({ class: 'toolbar-well' });
        modes.append(translate);
        modes.append(rotate);
        this.append(modes);
        this.append(new Container({ class: 'select-toolbar-separator' }));

        const positionLabel = new Label({ class: 'select-toolbar-label' });
        i18n.bindText(positionLabel, 'virtual-camera.position');
        const position = new VectorInput({
            class: 'select-toolbar-vector',
            dimensions: 3,
            precision: 2,
            placeholder: ['X', 'Y', 'Z'],
            value: [0, 0, 0]
        });
        const rotationLabel = new Label({ class: 'select-toolbar-label' });
        i18n.bindText(rotationLabel, 'virtual-camera.rotation');
        const rotation = new VectorInput({
            class: 'select-toolbar-vector',
            dimensions: 3,
            precision: 1,
            placeholder: ['X', 'Y', 'Z'],
            value: [0, 0, 0]
        });
        const frustumScaleLabel = new Label({ class: 'select-toolbar-label' });
        i18n.bindText(frustumScaleLabel, 'virtual-camera.frustum-size');
        const frustumScale = new NumericInput({
            class: 'virtual-camera-frustum-size',
            min: 0.1,
            max: 10,
            precision: 1,
            value: 1
        });
        const saveView = new Button({ class: 'select-toolbar-button' });
        i18n.bindText(saveView, 'virtual-camera.save-view');
        this.append(positionLabel);
        this.append(position);
        this.append(rotationLabel);
        this.append(rotation);
        this.append(frustumScaleLabel);
        this.append(frustumScale);
        this.append(saveView);

        let updating = false;
        const sync = () => {
            if (!events.functions.has('virtualCameras.list')) return;
            const cameras = events.invoke('virtualCameras.list');
            const selected = cameras.find((camera) => camera.id === events.invoke('virtualCameras.selected'));
            const mode = events.invoke('virtualCameras.mode');
            updating = true;
            if (selected) {
                position.value = [...selected.position];
                rotation.value = [...selected.rotation];
                frustumScale.value = selected.frustumScale;
            }
            position.enabled = rotation.enabled = !!selected;
            frustumScale.enabled = !!selected;
            positionLabel.hidden = position.hidden = mode !== 'translate';
            rotationLabel.hidden = rotation.hidden = mode !== 'rotate';
            translate.class[mode === 'translate' ? 'add' : 'remove']('active');
            rotate.class[mode === 'rotate' ? 'add' : 'remove']('active');
            translate.dom.setAttribute('aria-pressed', String(mode === 'translate'));
            rotate.dom.setAttribute('aria-pressed', String(mode === 'rotate'));
            updating = false;
        };

        translate.on('click', () => {
            events.fire('virtualCameras.setMode', 'translate');
        });
        rotate.on('click', () => {
            events.fire('virtualCameras.setMode', 'rotate');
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
        frustumScale.on('change', (value: number) => {
            if (!updating && Number.isFinite(value)) {
                events.fire('virtualCameras.update', { frustumScale: value });
            }
        });
        saveView.on('click', () => events.fire('virtualCameras.captureView'));
        tooltips.register(translate, () => i18n.t('virtual-camera.translate'), 'top');
        tooltips.register(rotate, () => i18n.t('virtual-camera.rotate'), 'top');
        events.on('virtualCameras.changed', sync);
        events.on('virtualCameras.modeChanged', sync);
        events.on('virtualCameras.toolActivated', sync);
        sync();
    }
}

export { VirtualCameraPanel };
