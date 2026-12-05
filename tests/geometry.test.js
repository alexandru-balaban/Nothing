import test from 'node:test';
import assert from 'node:assert/strict';
import {insidePolygon} from '../src/geometry.js';

test('polygon membership preserves half-open edges and vertices in either winding', () => {
    const square = [[0, 0], [10, 0], [10, 10], [0, 10]];
    for (const ring of [square, square.slice().reverse(), [...square, square[0]]]) {
        assert.equal(insidePolygon(5, 5, ring), true);
        assert.equal(insidePolygon(-0.001, 5, ring), false);
        assert.equal(insidePolygon(0, 5, ring), true);
        assert.equal(insidePolygon(10, 5, ring), false);
        assert.equal(insidePolygon(5, 0, ring), true);
        assert.equal(insidePolygon(5, 10, ring), false);
        assert.equal(insidePolygon(0, 0, ring), true);
        assert.equal(insidePolygon(10, 10, ring), false);
    }
});

test('concave footprints exclude their notch rather than accepting the bounding box', () => {
    const ring = [[0, 0], [6, 0], [6, 6], [3, 3], [0, 6]];
    assert.equal(insidePolygon(3, 2, ring), true);
    assert.equal(insidePolygon(1, 4, ring), true);
    assert.equal(insidePolygon(5, 4, ring), true);
    assert.equal(insidePolygon(3, 5, ring), false);
    assert.equal(insidePolygon(3, 3, ring), true);
    assert.equal(insidePolygon(3, 3.001, ring), false);
});
