import type { AnimTrack } from './anim-track';
import { AnimTrackEditOp } from './edit-ops';
import type { Events } from './events';

// The timeline UI selects a track. Programmatic camera APIs keep their own track.
const registerTrackManagerEvents = (events: Events) => {
    let active = 'camera';
    events.function('track.active', () => active);
    events.on('track.setActive', (value: string) => {
        if (value !== 'camera' && value !== 'pointCloud') return;
        if (active === value) return;
        active = value;
        events.fire('track.active', active);
        events.fire('track.keysLoaded');
    });
    const getActiveTrack = (): AnimTrack | null =>
        events.invoke(active === 'pointCloud' ? 'pointCloud.animTrack' : 'camera.animTrack') ?? null;

    // Helper: execute an edit on the active track wrapped in undo.
    // The editFn must return true if it modified the track, false if it was a no-op.
    const trackEdit = (name: string, editFn: (track: AnimTrack) => boolean) => {
        const track = getActiveTrack();
        if (!track) return;
        const before = track.snapshot();
        if (!editFn(track)) return;
        const after = track.snapshot();
        events.fire('edit.add', new AnimTrackEditOp(name, track, before, after), true);
    };

    // Get keys from active track
    events.function('track.keys', () => {
        const track = getActiveTrack();
        return track ? track.keys : [];
    });

    // Add key to active track
    events.on('track.addKey', (frame?: number) => {
        const keyFrame = frame ?? events.invoke('timeline.frame');
        trackEdit('addKey', (track) => track.addKey(keyFrame));
    });

    // Remove key from active track
    events.on('track.removeKey', (frame?: number) => {
        const keyFrame = frame ?? events.invoke('timeline.frame');
        trackEdit('removeKey', (track) => track.removeKey(keyFrame));
    });

    // Move key in active track
    events.on('track.moveKey', (fromFrame: number, toFrame: number) => {
        trackEdit('moveKey', (track) => track.moveKey(fromFrame, toFrame));
    });

    // Copy key in active track
    events.on('track.copyKey', (fromFrame: number, toFrame: number) => {
        trackEdit('copyKey', (track) => track.copyKey(fromFrame, toFrame));
    });
};

export { registerTrackManagerEvents };
