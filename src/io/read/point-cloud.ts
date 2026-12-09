import type {
    ChunkLayer,
    ChunkSource,
    ChunkSourceMetadata,
    ReadRequest,
    ReadSource
} from '@playcanvas/splat-transform';
import { Transform } from '@playcanvas/splat-transform';

import { BlobReadSource } from './file-systems';

// An extra column survives project resource saves and marks the render type.
const POINT_CLOUD_COLUMN = 'supersplat_point_cloud';
const CHUNK_SIZE = 65536;
const SH_C0 = 0.28209479177387814;
const POINT_GEOMETRY = new Float32Array([1, 0, 0, 0, -6.907755, -6.907755, -6.907755, 1]);

type Property = {
    name: string;
    offset: number;
    size: number;
    get: (view: DataView, offset: number, little: boolean) => number;
};
const types: Record<string, Pick<Property, 'size' | 'get'>> = {
    char: { size: 1, get: (v, o) => v.getInt8(o) },
    uchar: { size: 1, get: (v, o) => v.getUint8(o) },
    short: { size: 2, get: (v, o, l) => v.getInt16(o, l) },
    ushort: { size: 2, get: (v, o, l) => v.getUint16(o, l) },
    int: { size: 4, get: (v, o, l) => v.getInt32(o, l) },
    uint: { size: 4, get: (v, o, l) => v.getUint32(o, l) },
    float: { size: 4, get: (v, o, l) => v.getFloat32(o, l) },
    double: { size: 8, get: (v, o, l) => v.getFloat64(o, l) }
};
Object.assign(types, {
    int8: types.char,
    uint8: types.uchar,
    int16: types.short,
    uint16: types.ushort,
    int32: types.int,
    uint32: types.uint,
    float32: types.float,
    float64: types.double
});

const readBytes = async (source: ReadSource, start: number, end?: number) => {
    const stream = source.read(start, end);
    try {
        return await stream.readAll();
    } finally {
        stream.close();
    }
};

// Binary PLY stays on disk. Gather reads each occupied block once, even
// when the editor's Morton permutation requests rows in arbitrary order.
class PointCloudSource implements ChunkSource {
    readonly meta: ChunkSourceMetadata;
    private closed = false;

    constructor(
        private source: ReadSource,
        count: number,
        private start: number,
        private stride: number,
        private properties: Property[],
        private little: boolean,
        private colorDivisor = 255
    ) {
        this.meta = {
            numGaussians: count,
            numLods: 1,
            lodCounts: [count],
            chunkSize: CHUNK_SIZE,
            numChunks: [Math.ceil(count / CHUNK_SIZE)],
            shBands: 0,
            model: 'default',
            transform: Transform.PLY,
            extraColumns: [{ name: POINT_CLOUD_COLUMN, type: 'float32' }],
            availableLayers: new Set<ChunkLayer>(['position', 'geometric', 'color', 'other']),
            layouts: {
                position: { stride: 12, fields: { position: { byteOffset: 0, components: 3, type: 'float32' } } },
                geometric: {
                    stride: 32,
                    fields: {
                        rotation: { byteOffset: 0, components: 4, type: 'float32' },
                        scale: { byteOffset: 16, components: 3, type: 'float32' },
                        opacity: { byteOffset: 28, components: 1, type: 'float32' }
                    }
                },
                color: { stride: 12, fields: { dc: { byteOffset: 0, components: 3, type: 'float32' } } },
                other: {
                    stride: 4,
                    fields: { [POINT_CLOUD_COLUMN]: { byteOffset: 0, components: 1, type: 'float32' } }
                }
            }
        };
    }

    async read(request: ReadRequest) {
        if (this.closed) throw new Error('Point cloud source has been closed');
        const target = request.position ?? request.geometric ?? request.color ?? request.other;
        if (!target) return;
        const positions = request.position && new Float32Array(request.position.data);
        const geometry = request.geometric && new Float32Array(request.geometric.data);
        const colors = request.color && new Float32Array(request.color.data);
        const other = request.other && new Float32Array(request.other.data);
        const fields = new Map(this.properties.map((p) => [p.name, p]));
        const xyz = ['x', 'y', 'z'].map((name) => fields.get(name));
        const rgb = ['red', 'green', 'blue'].map((name) => fields.get(name));
        const groups = new Map<number, { row: number; output: number }[]>();
        for (let i = 0; i < target.count; i++) {
            const row =
                'indices' in request ? request.indices[request.indexOffset + i] : request.chunkIndex * CHUNK_SIZE + i;
            if (row >= this.meta.numGaussians) throw new Error('Point cloud index out of range');
            const block = Math.floor(row / CHUNK_SIZE);
            if (!groups.has(block)) groups.set(block, []);
            groups.get(block).push({ row, output: i });
        }
        for (const [block, rows] of groups) {
            const first = block * CHUNK_SIZE;
            const count = Math.min(CHUNK_SIZE, this.meta.numGaussians - first);
            const bytes = await readBytes(
                this.source,
                this.start + first * this.stride,
                this.start + (first + count) * this.stride
            );
            if (bytes.byteLength !== count * this.stride) throw new Error('Truncated point cloud data');
            const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
            for (const { row, output } of rows) {
                const offset = (row - first) * this.stride;
                for (let axis = 0; axis < 3; axis++) {
                    const p = xyz[axis];
                    const value = p.get(view, offset + p.offset, this.little);
                    if (!Number.isFinite(value)) throw new Error('Invalid point coordinate at row ' + (row + 1));
                    if (positions) positions[output * 3 + axis] = value;
                    if (colors) {
                        const c = rgb[axis];
                        const color = c ? c.get(view, offset + c.offset, this.little) / this.colorDivisor : 0.75;
                        if (!Number.isFinite(color)) throw new Error('Invalid point color at row ' + (row + 1));
                        colors[output * 3 + axis] = (Math.max(0, Math.min(1, color)) - 0.5) / SH_C0;
                    }
                }
                if (geometry) geometry.set(POINT_GEOMETRY, output * 8);
                if (other) other[output] = 1;
            }
        }
    }

    async close() {
        if (this.closed) return;
        this.closed = true;
        this.source.close();
    }
}

const readPlyPointCloud = async (source: ReadSource): Promise<ChunkSource | null> => {
    // Bound header discovery and leave the large binary body untouched.
    const bytes = await readBytes(source, 0, Math.min(source.size ?? 1048576, 1048576));
    const text = new TextDecoder().decode(bytes);
    const end = /(?:^|\n)end_header\r?\n/.exec(text);
    if (!end || !text.startsWith('ply')) throw new Error('Invalid PLY header');
    const header = text.substring(0, end.index + end[0].length);
    const start = new TextEncoder().encode(header).length;
    const lines = header
        .trim()
        .split(/\r?\n/)
        .map((line) => line.trim().split(/\s+/));
    const vertex = lines.findIndex((line) => line[0] === 'element' && line[1] === 'vertex');
    if (vertex < 0) return null;
    const propertyLines: string[][] = [];
    for (let i = vertex + 1; i < lines.length && lines[i][0] !== 'element'; i++) {
        if (lines[i][0] === 'property') propertyLines.push(lines[i]);
    }
    // Let the existing loader handle gaussian and compressed PLY.
    if (propertyLines.some((line) => ['scale_0', 'rot_0', 'packed_position'].includes(line[2]))) return null;
    if (lines.slice(0, vertex).some((line) => line[0] === 'element' && Number(line[2]) > 0)) {
        throw new Error('Point cloud PLY must store vertices before other elements');
    }
    const count = Number(lines[vertex][2]);
    if (!Number.isSafeInteger(count) || count <= 0) throw new Error('PLY has no valid points');
    let stride = 0;
    const properties = propertyLines.map((line) => {
        const type = types[line[1]];
        if (!type) throw new Error('Unsupported PLY vertex property type: ' + line[1]);
        const result = { name: line[2], offset: stride, ...type };
        stride += type.size;
        return result;
    });
    if (!['x', 'y', 'z'].every((name) => properties.some((p) => p.name === name)))
        throw new Error('Point cloud PLY needs x, y and z');
    const format = lines.find((line) => line[0] === 'format')?.[1];
    const rgb = properties.filter((p) => ['red', 'green', 'blue'].includes(p.name));
    if (rgb.length > 0 && rgb.length !== 3) throw new Error('PLY color needs red, green and blue');
    const divisor = rgb.every((p) => p.size === 2) ? 65535 : rgb.every((p) => p.size >= 4) ? 1 : 255;
    if (format === 'ascii') {
        const body = new TextDecoder().decode(await readBytes(source, start));
        const rows = body.trim().split(/\r?\n/);
        if (rows.length < count) throw new Error('Truncated ASCII PLY');
        const values = new Float32Array(count * properties.length);
        for (let i = 0; i < count; i++) {
            const row = rows[i].trim().split(/\s+/);
            if (row.length !== properties.length) throw new Error('Invalid ASCII PLY row ' + (i + 1));
            for (let j = 0; j < row.length; j++) values[i * properties.length + j] = Number(row[j]);
        }
        const normalized = properties.map((p, i) => ({ name: p.name, offset: i * 4, ...types.float }));
        const result = new PointCloudSource(
            new BlobReadSource(new Blob([values.buffer])),
            count,
            0,
            properties.length * 4,
            normalized,
            true,
            divisor
        );
        source.close();
        return result;
    }
    if (format !== 'binary_little_endian' && format !== 'binary_big_endian')
        throw new Error('Unsupported PLY format: ' + format);
    if (source.size !== undefined && start + stride * count > source.size) throw new Error('Truncated binary PLY');
    return new PointCloudSource(source, count, start, stride, properties, format === 'binary_little_endian', divisor);
};

export { POINT_CLOUD_COLUMN, readPlyPointCloud };
