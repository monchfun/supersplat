import { Container, Element as PcuiElement, Label } from '@playcanvas/pcui';

import type { Events } from '../events';
import type { VirtualCameraData } from '../virtual-cameras';

import { i18n } from './localization';
import { PanelSection } from './panel-section';
import cameraPanelSvg from './svg/camera-panel-header.svg';
import deleteSvg from './svg/delete.svg';
import type { Tooltips } from './tooltips';

const createSvg = (svgString: string) => {
    const decodedStr = decodeURIComponent(svgString.substring('data:image/svg+xml,'.length));
    return new DOMParser().parseFromString(decodedStr, 'image/svg+xml').documentElement;
};

class VirtualCameraList extends PanelSection {
    constructor(events: Events, tooltips: Tooltips) {
        super({
            id: 'scene-virtual-cameras',
            icon: cameraPanelSvg,
            localeKey: 'panel.scene.cameras',
            collapsed: false
        });

        const list = new Container({ class: 'virtual-camera-list' });
        this.content.append(list);

        const render = () => {
            if (!events.functions.has('virtualCameras.list')) return;
            const cameras = events.invoke('virtualCameras.list') as VirtualCameraData[];
            const selectedId = events.invoke('virtualCameras.selected');
            const rows: Container[] = [];
            cameras.forEach((camera, index) => {
                const row = new Container({
                    class:
                        camera.id === selectedId ? ['virtual-camera-list-item', 'selected'] : 'virtual-camera-list-item'
                });
                const name = new Label({
                    class: 'virtual-camera-list-name',
                    text: camera.name || `Camera ${index + 1}`
                });
                const remove = new PcuiElement({
                    dom: createSvg(deleteSvg),
                    class: 'virtual-camera-list-delete'
                });
                const updateRemoveLabel = () => remove.dom.setAttribute('aria-label', i18n.t('virtual-camera.delete'));
                i18n.onChange(updateRemoveLabel, remove);
                updateRemoveLabel();
                remove.dom.setAttribute('role', 'button');
                remove.dom.setAttribute('tabindex', '0');
                tooltips.register(remove, () => i18n.t('virtual-camera.delete'), 'top');
                row.append(name);
                row.append(remove);
                row.on('click', () => {
                    events.fire('virtualCameras.select', camera.id);
                    if (events.invoke('tool.active') !== 'virtualCamera') {
                        events.fire('tool.virtualCamera');
                    }
                });
                remove.dom.addEventListener('click', (event) => {
                    event.stopPropagation();
                    events.fire('virtualCameras.delete', camera.id);
                });
                remove.dom.addEventListener('keydown', (event: KeyboardEvent) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        event.stopPropagation();
                        events.fire('virtualCameras.delete', camera.id);
                    }
                });
                rows.push(row);
            });
            list.clear();
            rows.forEach((row) => list.append(row));
            if (cameras.length === 0) {
                const empty = new Label({ class: 'virtual-camera-list-empty' });
                i18n.bindText(empty, 'virtual-camera.list-empty');
                list.append(empty);
            }
        };

        events.on('virtualCameras.changed', render);
        render();
    }
}

export { VirtualCameraList };
