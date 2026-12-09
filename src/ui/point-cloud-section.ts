import { BooleanInput, SelectInput, SliderInput } from '@playcanvas/pcui';

import type { Events } from '../events';
import type { PointCloudSettings } from '../point-cloud';

import { i18n } from './localization';
import { PanelSection } from './panel-section';
import centersSvg from './svg/centers.svg';

class PointCloudSection extends PanelSection {
    constructor(events: Events) {
        super({ id: 'scene-point-cloud', icon: centersSvg, localeKey: 'panel.point-cloud' });
        const enabled = new BooleanInput({ value: false });
        const size = new SliderInput({ min: 1, max: 20, precision: 1, value: 2 });
        const opacity = new SliderInput({ min: 0, max: 1, precision: 2, value: 1 });
        const color = new SelectInput({ value: 'rgb', options: [] });
        const heightAxis = new SelectInput({
            value: 'y',
            options: [
                { v: 'x', t: 'X' },
                { v: 'y', t: 'Y' },
                { v: 'z', t: 'Z' }
            ]
        });
        i18n.bindOptions(color, () => [
            { v: 'rgb', t: i18n.t('panel.point-cloud.rgb') },
            { v: 'height', t: i18n.t('panel.point-cloud.height') }
        ]);
        this.addRow('panel.point-cloud.enabled', enabled);
        this.addRow('panel.point-cloud.size', size);
        this.addRow('panel.point-cloud.opacity', opacity);
        this.addRow('panel.point-cloud.color', color);
        this.addRow('panel.point-cloud.height-axis', heightAxis);
        let refreshing = false;
        const refresh = (settings: PointCloudSettings) => {
            refreshing = true;
            enabled.value = settings.enabled;
            size.value = settings.size;
            opacity.value = settings.opacity;
            color.value = settings.color;
            heightAxis.value = settings.heightAxis;
            heightAxis.enabled = settings.color === 'height';
            refreshing = false;
        };
        const update = () => {
            if (!refreshing)
                events.fire('pointCloud.set', {
                    enabled: enabled.value,
                    size: size.value,
                    opacity: opacity.value,
                    color: color.value,
                    heightAxis: heightAxis.value
                });
        };
        for (const input of [enabled, size, opacity, color, heightAxis]) input.on('change', update);
        events.on('pointCloud.changed', refresh);
        refresh(events.invoke('pointCloud.settings'));
    }
}

export { PointCloudSection };
