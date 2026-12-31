import { type ToolInfo, b, list, n, obj, place, ref, s, vec } from '../schema';

const SIX = ['top', 'bottom', 'north', 'south', 'east', 'west'];
export const shapesTools: ToolInfo[] = [
  { name: 'cut', title: 'Cut brushes', description: 'Cuts brushes along a plane, given by axis, points or normal, and keeps both parts, one, or equal slices. For bevels, slanted ends and splitting. The biggest part keeps the number.', input: obj({
    target: ref(''), axis: s('Straight across this axis.', { enum: ['x', 'y', 'z'] }), at: n('With axis: where. Default the middle.'), points: list(vec(''), 'Three points on the plane.', 3), normal: vec('The direction the plane faces.'), through: vec('With normal: a point on the plane. Default the middle.'),
    keep: s('Default both. higher is towards + of the axis, or where normal points.', { enum: ['both', 'higher', 'lower'] }), pieces: n('Cut into this many equal slices instead.', { minimum: 2, maximum: 64 }), material: s('Of the new faces.') }, ['target']) },
  { name: 'cut_hole', title: 'Cut a hole', description: 'Cuts a door, window or pit out of brushes, or takes other brushes out of them. The rest is split as needed and keeps textures and overlays. To go all the way through, min and max must reach both sides of the wall.', input: obj({
    target: ref(''), min: vec(''), max: vec(''), shape: s('', { enum: ['box', 'wedge', 'cylinder', 'spike', 'sphere'] }), sides: n('Round holes. Default 8.', { minimum: 3, maximum: 32 }), axis: s('Round holes: the way they go. Default z.', { enum: ['x', 'y', 'z'] }), facing: s('Wedge: the way it rises.', { enum: ['east', 'north', 'west', 'south'] }), material: s('Inside of the hole. Default the look of the wall.'),
    by: ref('Instead of min and max: brushes to cut with.'), delete_cutter: b('Remove the by brushes afterwards.') }, ['target']) },
  { name: 'reshape', title: 'Reshape brushes', description: 'corners: moves corners to exact places; every given brush with a corner there follows, so they stay joined. push_face: moves one face in or out. hollow: turns brushes into walls. merge: makes one brush of several.', input: obj({
    target: ref(''), action: s('', { enum: ['corners', 'push_face', 'hollow', 'merge'] }),
    moves: list(obj({ from: vec('Where the corner is, from inspect.'), to: vec(''), by: vec('Instead of to.') }, ['from']), 'corners.', 64), add: list(vec(''), 'corners: new corners, outside one brush.', 32),
    face: { type: ['string', 'number'], description: 'push_face: side number or name, such as top.' }, by: n('push_face: how far out. Negative goes in.'), to: n('push_face, instead of by: the coordinate it ends up at.'),
    wall: n('hollow: thickness.', { minimum: 1 }), outside: b('hollow: walls around the brush, not inside it.'), open: list(s('', { enum: SIX }), 'hollow: sides without a wall, such as both ends of a pipe.', 6),
    any_that_fit: b('merge: join those that fit and leave the rest. Otherwise all must become one.'), ignore_materials: b('merge: also when a face loses its own look.') }, ['target', 'action']) },
  { name: 'arrange', title: 'Line up or space out', description: 'Lines things up on one axis, or spaces them. A group counts as one thing.', input: obj({
    target: ref(''), axis: s('', { enum: ['x', 'y', 'z'] }), line_up: s('This side of them.', { enum: ['low', 'middle', 'high'] }), to: place('With line_up: with this, which stays put. Default the outermost of them.'), even_gaps: b('Equal gaps. First and last stay.'), gap: n('Units between each. The first stays.') }, ['target', 'axis']) },
  { name: 'let_fall', title: 'Let things fall', description: 'Simulates gravity until props or brushes come to rest, tipping and piling up. To only lower things use rest_on in transform.', input: obj({ target: ref('') }, ['target']) },
];
