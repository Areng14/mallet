/** The parts tool descriptions are made of. Also used outside the window, so nothing here may need a page. */
export interface Schema { type?: string | string[]; description?: string; enum?: unknown[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; minItems?: number; maxItems?: number; minimum?: number; maximum?: number; additionalProperties?: boolean | Schema }
export interface ToolInfo { name: string; title: string; description: string; input: Schema; /** Only looks, never changes the map. */ reads?: boolean }

const told = (description?: string) => (description ? { description } : {});
export const s = (description: string, more: Partial<Schema> = {}): Schema => ({ type: 'string', ...told(description), ...more });
export const n = (description: string, more: Partial<Schema> = {}): Schema => ({ type: 'number', ...told(description), ...more });
export const b = (description: string): Schema => ({ type: 'boolean', ...told(description) });
export const list = (items: Schema, description: string, maxItems = 500): Schema => ({ type: 'array', items, ...told(description), minItems: 1, maxItems });
export const obj = (properties: Record<string, Schema>, required: string[] = [], description?: string): Schema => ({ type: 'object', properties, required, additionalProperties: false, ...told(description) });
/** A point or direction, [x, y, z]. */
export const vec = (description: string): Schema => ({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, ...told(description) });
/** One or more objects. How they are named is told once, at `in` of find and in ABOUT, because every word here is sent dozens of times. */
export const ref = (description: string): Schema => ({ type: ['string', 'number', 'array', 'object'], items: {}, ...told(description) });
export const place = (description: string): Schema => ({ type: ['array', 'string', 'number'], items: { type: 'number' }, description: (description ? description + ' ' : '') + '[x, y, z] or an object.' });
export const keys = (description: string): Schema => ({ type: 'object', additionalProperties: { type: ['string', 'number', 'boolean', 'null'] }, description });
/** A schema as it is sent to the apps: without limits that go without saying, as all of them travel with every request. `wrong` still checks everything. */
export function lean(x: Schema): object {
  const { required, additionalProperties: more, minItems, minimum, maximum, maxItems, properties, items, description, ...rest } = x, m = /^Default (\S+)\.$/.exec(description ?? '')?.[1], usual = m === undefined ? undefined : x.enum?.includes(m) ? m : /^(-?\d+(\.\d+)?|true|false)$/.test(m) ? JSON.parse(m) as unknown : undefined;
  return { ...rest, ...(usual !== undefined ? { default: usual } : told(description)), ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, lean(v)])) } : {}), ...(items ? { items: lean(items) } : {}), ...(required?.length ? { required } : {}), ...(typeof more === 'object' ? { additionalProperties: lean(more) } : {}), ...(minItems !== undefined && minItems > 1 ? { minItems } : {}), ...(maxItems !== undefined && maxItems !== minItems && maxItems < 60 ? { maxItems } : {}),
    ...(minimum !== undefined && minimum !== 0 && minimum !== 1 ? { minimum } : {}), ...(maximum !== undefined ? { maximum } : {}) };
}
