import type { AnimTrack } from './anim-track';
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

type PointCloudKey = { frame: number; settings: PointCloudSettings };
type PointCloudDocument = { settings: PointCloudSettings; keys: PointCloudKey[] };

const registerPointCloudEvents = (events: Events) => {
    let base = normalizePointCloudSettings();
    let settings = { ...base };
    let keys: PointCloudKey[] = [];
    const serialize = (): PointCloudDocument => ({ settings: { ...base }, keys: structuredClone(keys) });
    let saved = JSON.stringify(serialize());
    const update = (value: PointCloudSettings) => {
        if (JSON.stringify(settings) !== JSON.stringify(value)) {
            settings = { ...value };
            events.fire('pointCloud.changed', { ...settings });
        }
    };
    const evaluate = (frame = events.invoke('timeline.frame') ?? 0) => {
        const frames = events.invoke('timeline.frames') ?? Infinity;
        const active = keys.filter((key) => key.frame < frames);
        if (!active.length) {
            update(base);
            return;
        }
        const right = active.findIndex((key) => key.frame > frame);
        const left = active[Math.max(0, right < 0 ? active.length - 1 : right - 1)];
        const next = active[right] ?? left;
        const t = next.frame === left.frame ? 0 : Math.max(0, (frame - left.frame) / (next.frame - left.frame));
        update({
            ...left.settings,
            size: left.settings.size + (next.settings.size - left.settings.size) * t,
            opacity: left.settings.opacity + (next.settings.opacity - left.settings.opacity) * t
        });
    };
    const normalizeKeys = (value: PointCloudKey[]) => {
        const unique = new Map<number, PointCloudKey>();
        for (const key of value) {
            if (Number.isInteger(key.frame) && key.frame >= 0) {
                unique.set(key.frame, { frame: key.frame, settings: normalizePointCloudSettings(key.settings) });
            }
        }
        return [...unique.values()].sort((a, b) => a.frame - b.frame);
    };
    const changed = () => {
        events.fire('track.keysLoaded');
        evaluate();
    };
    const track: AnimTrack = {
        get keys() {
            return keys.map((key) => key.frame);
        },
        addKey(frame) {
            if (!Number.isInteger(frame) || frame < 0) return false;
            keys = normalizeKeys([...keys, { frame, settings: { ...settings } }]);
            changed();
            return true;
        },
        removeKey(frame) {
            if (!keys.some((key) => key.frame === frame)) return false;
            keys = keys.filter((key) => key.frame !== frame);
            changed();
            return true;
        },
        moveKey(from, to) {
            if (from === to || !Number.isInteger(to) || to < 0) return false;
            const key = keys.find((key) => key.frame === from);
            if (!key) return false;
            keys = normalizeKeys([...keys.filter((key) => key.frame !== from), { frame: to, settings: key.settings }]);
            changed();
            return true;
        },
        copyKey(from, to) {
            if (from === to || !Number.isInteger(to) || to < 0) return false;
            const key = keys.find((key) => key.frame === from);
            if (!key) return false;
            keys = normalizeKeys([...keys, { frame: to, settings: key.settings }]);
            changed();
            return true;
        },
        clear() {
            keys = [];
            changed();
        },
        snapshot() {
            return structuredClone(keys);
        },
        restore(snapshot) {
            keys = normalizeKeys(snapshot as PointCloudKey[]);
            changed();
        }
    };
    events.function('pointCloud.animTrack', () => track);
    events.function('pointCloud.settings', () => ({ ...settings }));
    events.function('docSerialize.pointCloud', serialize);
    events.function('pointCloud.dirty', () => JSON.stringify(serialize()) !== saved);
    events.on('pointCloud.set', (value: Partial<PointCloudSettings>) => {
        base = normalizePointCloudSettings({ ...settings, ...value });
        // Editing a point-cloud control while the point-cloud track is active
        // updates the key at the playhead. This keeps the visible control and
        // the authored key in sync instead of letting evaluation overwrite it.
        const activeTrack = events.functions.has('track.active') ? events.invoke('track.active') : null;
        const frame = events.invoke('timeline.frame');
        const key = activeTrack === 'pointCloud' ? keys.find((entry) => entry.frame === frame) : null;
        if (key) {
            key.settings = { ...base };
            keys = normalizeKeys(keys);
        }
        update(base);
        if (key) events.fire('track.keyUpdated', frame);
    });
    events.on('timeline.frame', evaluate);
    events.on('timeline.time', evaluate);
    events.on('timeline.frames', () => evaluate());
    events.function('docDeserialize.pointCloud', (value?: PointCloudDocument | Partial<PointCloudSettings>) => {
        const document: { settings?: Partial<PointCloudSettings>; keys?: PointCloudKey[] } =
            value && 'settings' in value
                ? (value as PointCloudDocument)
                : { settings: value as Partial<PointCloudSettings> };
        base = normalizePointCloudSettings(document.settings);
        keys = normalizeKeys(document.keys ?? []);
        changed();
        saved = JSON.stringify(serialize());
    });
    events.on('doc.saved', () => {
        saved = JSON.stringify(serialize());
    });
    events.on('scene.clear', () => {
        base = normalizePointCloudSettings();
        keys = [];
        changed();
        saved = JSON.stringify(serialize());
    });
};

export { normalizePointCloudSettings, registerPointCloudEvents };
export type { PointCloudSettings, PointCloudDocument };
