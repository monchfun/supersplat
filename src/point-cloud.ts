import type { Events } from './events';

type PointCloudSettings = {
    enabled: boolean;
    size: number;
    opacity: number;
    color: 'rgb' | 'height';
    heightAxis: 'x' | 'y' | 'z';
};

const normalizePointCloudSettings = (value: Partial<PointCloudSettings> = {}): PointCloudSettings => ({
    enabled: value.enabled === true,
    size: Number.isFinite(value.size) ? Math.max(1, Math.min(20, value.size)) : 2,
    opacity: Number.isFinite(value.opacity) ? Math.max(0, Math.min(1, value.opacity)) : 1,
    color: value.color === 'height' ? 'height' : 'rgb',
    heightAxis: value.heightAxis === 'x' || value.heightAxis === 'z' ? value.heightAxis : 'y'
});

const registerPointCloudEvents = (events: Events) => {
    let settings = normalizePointCloudSettings();
    let saved = JSON.stringify(settings);
    events.function('pointCloud.settings', () => ({ ...settings }));
    events.function('pointCloud.dirty', () => JSON.stringify(settings) !== saved);
    const update = (value: Partial<PointCloudSettings>) => {
        settings = normalizePointCloudSettings(value);
        events.fire('pointCloud.changed', settings);
    };
    events.on('pointCloud.set', (value: Partial<PointCloudSettings>) => update({ ...settings, ...value }));
    events.function('docDeserialize.pointCloud', (value?: Partial<PointCloudSettings>) => {
        update(value ?? {});
        saved = JSON.stringify(settings);
    });
    events.on('doc.saved', () => {
        saved = JSON.stringify(settings);
    });
    events.on('scene.clear', () => {
        update({});
        saved = JSON.stringify(settings);
    });
};

export { normalizePointCloudSettings, registerPointCloudEvents };
export type { PointCloudSettings };
