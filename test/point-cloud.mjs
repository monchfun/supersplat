import assert from 'node:assert/strict';
import { createChunkDataPool, MemoryFileSystem, writeSource } from '@playcanvas/splat-transform';

import { BlobReadSource, MappedReadFileSystem } from './.build/src/io/read/file-systems.js';
import { loadSplatSource, PermutedChunkSource } from './.build/src/io/read/loader.js';
import { readPlyPointCloud, POINT_CLOUD_COLUMN } from './.build/src/io/read/point-cloud.js';
import { registerPointCloudEvents } from './.build/src/point-cloud.js';
import { registerTimelineEvents } from './.build/src/timeline.js';
import { registerTrackManagerEvents } from './.build/src/track-manager.js';
import { Events } from './.build/src/events.js';

const ascii = (rows, properties = ['float x', 'float y', 'float z', 'uchar red', 'uchar green', 'uchar blue']) =>
    new Blob([['ply', 'format ascii 1.0', 'element vertex ' + rows.length,
        ...properties.map(p => 'property ' + p), 'end_header', ...rows, ''].join('\n')]);

const open = async (blob) => {
    const fs = new MappedReadFileSystem();
    fs.addFile('cloud.ply', blob);
    return (await loadSplatSource('cloud.ply', fs)).source;
};

const materialize = async (source, indices) => {
    const count = indices?.length ?? source.meta.numGaussians;
    const pool = createChunkDataPool({ chunkSize: Math.max(count, source.meta.chunkSize) });
    const layers = Object.fromEntries(Object.entries(source.meta.layouts).map(([name, layout]) =>
        [name, pool.acquire(name, layout, count)]));
    try {
        await source.read(indices ? { ...layers, indices: new Uint32Array(indices), indexOffset: 0, count } : { ...layers, chunkIndex: 0 });
        return Object.fromEntries(Object.entries(layers).map(([name, chunk]) =>
            [name, Array.from(new Float32Array(chunk.data, 0, count * chunk.stride / 4))]));
    } finally {
        Object.values(layers).forEach(chunk => chunk.release());
        pool.destroy();
    }
};

const pointCloudChecks = {
    async 'ordinary ASCII PLY loads with RGB and supports permuted and repeated gathers'() {
        const source = await open(ascii(['1 2 3 255 0 0', '4 5 6 0 255 0', '7 8 9 0 0 255']));
        try {
            const data = await materialize(new PermutedChunkSource(source, new Uint32Array([2, 0, 1])), [0, 1, 0]);
            assert.deepEqual(data.position, [7, 8, 9, 1, 2, 3, 7, 8, 9]);
            assert.deepEqual(data.other, [1, 1, 1]);
            assert.deepEqual(data.geometric.slice(0, 4), [1, 0, 0, 0]);
            const rgb = data.color.map(v => Math.max(0, Math.round((v * 0.28209479177387814 + 0.5) * 255)));
            assert.deepEqual(rgb, [0, 0, 255, 255, 0, 0, 0, 0, 255]);
        } finally { await source.close(); }
    },

    async 'binary point clouds read both endian formats and 16-bit colors'() {
        for (const little of [true, false]) {
            const header = ['ply', 'format binary_' + (little ? 'little' : 'big') + '_endian 1.0',
                'element vertex 1', 'property double z', 'property float x', 'property float y',
                'property ushort blue', 'property ushort red', 'property ushort green', 'end_header', ''].join('\r\n');
            const body = new DataView(new ArrayBuffer(22));
            body.setFloat64(0, 3, little);
            body.setFloat32(8, 1, little);
            body.setFloat32(12, 2, little);
            body.setUint16(16, 0, little);
            body.setUint16(18, 65535, little);
            body.setUint16(20, 32768, little);
            const source = await open(new Blob([header, body.buffer]));
            try {
                const data = await materialize(source);
                assert.deepEqual(data.position, [1, 2, 3]);
                assert.ok(Math.abs(data.color[1]) < 0.0001);
            } finally { await source.close(); }
        }
    },

    async 'point cloud resource saves retain its type and positions on reopen'() {
        const source = await open(ascii(['1 2 3', '4 5 6'], ['float x', 'float y', 'float z']));
        const pool = createChunkDataPool({ chunkSize: source.meta.chunkSize });
        const fs = new MemoryFileSystem();
        let reopened;
        try {
            await writeSource({ filename: 'cloud.ply', outputFormat: 'ply', source, pool, options: {} }, fs);
            reopened = await open(new Blob([fs.results.get('cloud.ply')]));
            assert.ok(reopened.meta.extraColumns.some(column => column.name === POINT_CLOUD_COLUMN));
            assert.deepEqual((await materialize(reopened)).position, [1, 2, 3, 4, 5, 6]);
        } finally {
            await source.close();
            await reopened?.close();
            pool.destroy();
        }
    },

    async 'malformed point clouds reject truncated bodies missing coordinates and non-finite values'() {
        await assert.rejects(open(ascii(['1 2'], ['float x', 'float y'])), /x, y and z/);
        await assert.rejects(open(ascii(['1 2 3'], ['list uchar int indices'])), /Unsupported/);
        const invalid = await open(ascii(['NaN 2 3'], ['float x', 'float y', 'float z']));
        try { await assert.rejects(materialize(invalid), /Invalid point coordinate/); }
        finally { await invalid.close(); }
        const source = new BlobReadSource(new Blob(['ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nproperty float y\nproperty float z\nend_header\n']));
        try { await assert.rejects(readPlyPointCloud(source), /Truncated/); }
        finally { source.close(); }
    },

    'point display track interpolates numeric controls and steps display and color during playback'() {
        const events = new Events();
        registerTimelineEvents(events);
        registerPointCloudEvents(events);
        const track = events.invoke('pointCloud.animTrack');
        events.fire('pointCloud.set', { enabled: false, size: 2, opacity: 1 });
        track.addKey(0);
        events.fire('timeline.setFrame', 10);
        events.fire('pointCloud.set', { enabled: true, size: 10, opacity: 0, color: 'height', heightAxis: 'z' });
        track.addKey(10);
        events.fire('doc.saved');
        events.fire('timeline.setFrame', 5);
        assert.deepEqual(events.invoke('pointCloud.settings'), {
            enabled: false, size: 6, opacity: 0.5, color: 'rgb', heightAxis: 'y'
        });
        events.fire('timeline.setFrameRate', 1);
        events.fire('timeline.setPlaying', true);
        events.fire('update', 0.5);
        assert.equal(events.invoke('pointCloud.settings').size, 6.4);
        events.fire('timeline.setPlaying', false);
        events.fire('timeline.setFrame', 10);
        assert.equal(events.invoke('pointCloud.settings').enabled, true);
        assert.equal(events.invoke('pointCloud.settings').heightAxis, 'z');
        assert.equal(events.invoke('pointCloud.dirty'), false);
        // Video rendering evaluates the same fractional time event.
        events.fire('timeline.time', 2.5);
        assert.equal(events.invoke('pointCloud.settings').size, 4);
        assert.equal(events.invoke('pointCloud.dirty'), false);
    },

    'point display track edits use active timeline keys and support undo redo independently of camera'() {
        const events = new Events();
        registerTimelineEvents(events);
        registerPointCloudEvents(events);
        registerTrackManagerEvents(events);
        const camera = { keys: [7] };
        events.function('camera.animTrack', () => camera);
        const history = [];
        events.on('edit.add', op => history.push(op));
        assert.deepEqual(events.invoke('track.keys'), [7]);
        events.fire('track.setActive', 'pointCloud');
        events.fire('track.addKey', 0);
        events.fire('pointCloud.set', { size: 8 });
        events.fire('track.addKey', 10);
        events.fire('track.copyKey', 10, 20);
        events.fire('track.moveKey', 20, 30);
        assert.deepEqual(events.invoke('track.keys'), [0, 10, 30]);
        history.at(-1).undo();
        assert.deepEqual(events.invoke('track.keys'), [0, 10, 20]);
        history.at(-1).do();
        events.fire('track.removeKey', 10);
        assert.deepEqual(events.invoke('track.keys'), [0, 30]);
        history.at(-1).undo();
        assert.deepEqual(events.invoke('track.keys'), [0, 10, 30]);
        assert.deepEqual(camera.keys, [7]);
        events.fire('track.setActive', 'camera');
        assert.deepEqual(events.invoke('track.keys'), [7]);
    },

    'point display controls update the active key at the playhead'() {
        const events = new Events();
        registerTimelineEvents(events);
        registerPointCloudEvents(events);
        registerTrackManagerEvents(events);
        events.function('camera.animTrack', () => ({ keys: [] }));
        events.fire('track.setActive', 'pointCloud');
        events.fire('track.addKey', 0);
        events.fire('pointCloud.set', { enabled: true, size: 7, opacity: 0.4, color: 'height', heightAxis: 'z' });
        assert.deepEqual(events.invoke('pointCloud.settings'), {
            enabled: true, size: 7, opacity: 0.4, color: 'height', heightAxis: 'z'
        });
        events.fire('timeline.setFrame', 10);
        assert.equal(events.invoke('pointCloud.settings').enabled, true);
        assert.equal(events.invoke('pointCloud.settings').size, 7);
        events.fire('pointCloud.set', { enabled: false, size: 3 });
        events.fire('track.addKey');
        events.fire('timeline.setFrame', 5);
        assert.equal(events.invoke('pointCloud.settings').enabled, true);
        assert.equal(events.invoke('pointCloud.settings').size, 5);
        events.fire('timeline.setFrame', 10);
        assert.equal(events.invoke('pointCloud.settings').enabled, false);
        assert.equal(events.invoke('pointCloud.settings').size, 3);
    },

    'point display scene round trip restores animation at the saved playhead and clears keys'() {
        const events = new Events();
        registerTimelineEvents(events);
        registerPointCloudEvents(events);
        const track = events.invoke('pointCloud.animTrack');
        track.addKey(0);
        events.fire('pointCloud.set', { enabled: true, size: 12, opacity: 0.2 });
        track.addKey(10);
        events.fire('timeline.setFrame', 5);
        const expected = events.invoke('pointCloud.settings');
        const document = JSON.parse(JSON.stringify(events.invoke('docSerialize.pointCloud')));
        const timeline = events.invoke('docSerialize.timeline');
        events.fire('scene.clear');
        assert.deepEqual(track.keys, []);
        events.invoke('docDeserialize.timeline', timeline);
        events.invoke('docDeserialize.pointCloud', document);
        assert.deepEqual(events.invoke('pointCloud.settings'), expected);
        assert.deepEqual(track.keys, [0, 10]);
        assert.equal(events.invoke('pointCloud.dirty'), false);
        // Returned documents and snapshots must not alias live key data.
        document.keys[0].settings.size = 20;
        const snapshot = track.snapshot();
        snapshot[0].settings.size = 19;
        assert.equal(events.invoke('docSerialize.pointCloud').keys[0].settings.size, 2);
        events.fire('timeline.setFrames', 5);
        assert.equal(events.invoke('pointCloud.settings').size, 2);
        events.invoke('docDeserialize.pointCloud');
        assert.deepEqual(track.keys, []);
        assert.equal(events.invoke('pointCloud.settings').enabled, false);
    },

    'point display settings save restore reset and clamp invalid inputs'() {
        const events = new Events();
        registerTimelineEvents(events);
        registerPointCloudEvents(events);
        assert.equal(events.invoke('pointCloud.dirty'), false);
        events.fire('pointCloud.set', { enabled: true, size: 4, opacity: 0.5, color: 'height' });
        const saved = events.invoke('pointCloud.settings');
        assert.equal(events.invoke('pointCloud.dirty'), true);
        events.fire('doc.saved');
        assert.equal(events.invoke('pointCloud.dirty'), false);
        events.fire('scene.clear');
        assert.equal(events.invoke('pointCloud.settings').enabled, false);
        events.invoke('docDeserialize.pointCloud', saved);
        assert.deepEqual(events.invoke('pointCloud.settings'), saved);
        assert.equal(events.invoke('pointCloud.dirty'), false);
        events.fire('pointCloud.set', { size: Infinity, opacity: -1 });
        assert.equal(events.invoke('pointCloud.settings').size, 2);
        assert.equal(events.invoke('pointCloud.settings').opacity, 0);
    }
};

export { pointCloudChecks };
