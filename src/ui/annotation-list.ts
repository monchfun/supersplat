import { Container, Element as PcuiElement, Label } from '@playcanvas/pcui';

import type { Events } from '../events';

import deleteSvg from './svg/delete.svg';
import hiddenSvg from './svg/hidden.svg';
import shownSvg from './svg/shown.svg';

const createSvg = (svgString: string) => {
    const decodedStr = decodeURIComponent(svgString.substring('data:image/svg+xml,'.length));
    return new DOMParser().parseFromString(decodedStr, 'image/svg+xml').documentElement;
};

type AnnotationListItem = { index: number; text: string; visible?: boolean };

class AnnotationList extends Container {
    constructor(events: Events, args = {}) {
        super({ ...args, class: 'annotation-list' });

        const render = () => {
            this.clear();
            const items = events.invoke<AnnotationListItem[]>('annotations.list') ?? [];
            items.forEach((item) => {
                const row = new Container({ class: 'annotation-list-item' });
                if (item.visible === false) row.class.add('hidden');
                const label = new Label({ class: 'annotation-list-text', text: item.text });
                const visibility = new PcuiElement({
                    dom: createSvg(item.visible === false ? hiddenSvg : shownSvg),
                    class: 'annotation-list-action'
                });
                visibility.dom.setAttribute('role', 'button');
                visibility.dom.setAttribute('aria-label', item.visible === false ? '显示标签' : '隐藏标签');
                visibility.dom.title = item.visible === false ? '显示标签' : '隐藏标签';
                visibility.dom.addEventListener('click', (event) => {
                    event.stopPropagation();
                    events.invoke('annotations.setVisible', item.index, item.visible === false);
                });

                const remove = new PcuiElement({ dom: createSvg(deleteSvg), class: 'annotation-list-delete' });
                remove.dom.setAttribute('role', 'button');
                remove.dom.setAttribute('aria-label', '删除标签');
                remove.dom.title = '删除标签';
                remove.dom.addEventListener('click', (event) => {
                    event.stopPropagation();
                    events.invoke('annotations.remove', item.index);
                });

                row.append(label);
                row.append(visibility);
                row.append(remove);
                this.append(row);
            });
        };

        events.on('annotations.changed', render);
    }
}

export { AnnotationList };
