


















































export const R = 6378137;

export const FRAME = Object.freeze({
	ax: 0.001193597703758483,
	bx: 28671.638727892387,
	ay: 0.0011895558227040508,
	by: 22297.686861079936,
});








export const PIN_TIP_DX = 0.130;
export const PIN_TIP_DY = 0.434;


export function mercatorX(lon) {
	return R * lon * Math.PI / 180;
}


export function mercatorY(lat) {
	return R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
}


export function lonLatToXY(lon, lat) {
	return {
		x: FRAME.ax * mercatorX(lon) + FRAME.bx,
		y: FRAME.by - FRAME.ay * mercatorY(lat),
	};
}







export function metresPerUnit(lat) {
	return Math.cos(lat * Math.PI / 180) / FRAME.ax;
}


export function accuracyRadius(metres, lat) {
	return metres / metresPerUnit(lat);
}


export function mapDistanceMetres(from, to, lat) {
	const dx = (to.x - from.x) / FRAME.ax;
	const dy = (to.y - from.y) / FRAME.ay;
	return Math.hypot(dx, dy) * Math.cos(lat * Math.PI / 180);
}













export function ringsOfPath(d, scale = 1) {
	const tokens = [];
	
	
	
	const re = /([A-Za-z])|(-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
	let match;
	while ((match = re.exec(d)) !== null)
		tokens.push(match[1] === undefined ? Number(match[2]) : match[1]);

	const rings = [];
	let i = 0, cmd = null, x = 0, y = 0, ring = null;
	const num = () => {
		if (typeof tokens[i] !== 'number')
			throw new Error(`path: expected a number, found "${tokens[i]}"`);
		return tokens[i++];
	};
	while (i < tokens.length)
	{
		if (typeof tokens[i] === 'string')
		{
			cmd = tokens[i++];
			continue;
		}
		if (cmd === null)
			throw new Error('path: number without a command');
		if (cmd === 'Z' || cmd === 'z')
		{
			if (ring !== null)
				rings.push(ring);
			ring = null;
			cmd = null;
			continue;
		}
		const rel = cmd !== cmd.toUpperCase();
		const upper = cmd.toUpperCase();
		let nx, ny;
		if (upper === 'M' || upper === 'L')
		{
			const a = num(), b = num();
			nx = rel ? x + a : a;
			ny = rel ? y + b : b;
		}
		else if (upper === 'H')
		{
			const a = num();
			nx = rel ? x + a : a;
			ny = y;
		}
		else if (upper === 'V')
		{
			const b = num();
			nx = x;
			ny = rel ? y + b : b;
		}
		else
			throw new Error(`path: unsupported command ${cmd} (only M/L/H/V/Z lines flatten safely)`);
		x = nx;
		y = ny;
		if (upper === 'M')
		{
			ring = [[x, y]];
			
			cmd = rel ? 'l' : 'L';
		}
		else
		{
			if (ring === null)
				throw new Error('path: segment before a move');
			ring.push([x, y]);
		}
	}
	if (ring !== null)
		rings.push(ring);
	return scale === 1 ? rings : rings.map(ring2 => ring2.map(([px, py]) => [px * scale, py * scale]));
}










export function bboxOfRings(rings) {
	let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
	for (const ring of rings)
		for (const [x, y] of ring)
		{
			if (x < minX) minX = x;
			if (x > maxX) maxX = x;
			if (y < minY) minY = y;
			if (y > maxY) maxY = y;
		}
	return [minX, minY, maxX, maxY];
}









export function shortlistByBbox(x, y, bboxes) {
	const hits = [];
	for (const id in bboxes)
	{
		const box = bboxes[id];
		if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])
			hits.push(id);
	}
	return hits;
}















export function parishChain(record, countryById, manifest) {
	const chain = [];
	let cursor = record;
	let countryId = null;
	while (cursor !== undefined)
	{
		chain.unshift(cursor.Id_Child);
		const parent = countryById.get(cursor.Id_Parent);
		if (parent === undefined)
		{
			
			countryId = cursor.Id_Parent;
			break;
		}
		cursor = parent;
	}
	if (countryId === null)
		throw new Error('the parish has no country in its parent chain');
	const country = manifest.find(element => element.Id_Child === countryId);
	if (country === undefined)
		throw new Error(`no manifest record for ${countryId}`);
	const world = manifest.find(element => parseInt(element.AdminLevel_Child) === 0);
	if (world === undefined)
		throw new Error('no world record in the manifest');
	
	const continentId = String(country.Id_Parent).split(', ')[0];
	chain.unshift(countryId);
	chain.unshift(world.Id_Child, continentId);
	return chain;
}








export function pointInRings(x, y, rings) {
	let inside = false;
	for (const ring of rings)
	{
		for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		{
			const [xi, yi] = ring[i], [xj, yj] = ring[j];
			if (((yi > y) !== (yj > y)) && x < (xj - xi) * (y - yi) / (yj - yi) + xi)
				inside = !inside;
		}
	}
	return inside;
}








export function segmentDistance(px, py, ax, ay, bx, by) {
	const dx = bx - ax, dy = by - ay;
	const lengthSquared = dx * dx + dy * dy;
	const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSquared));
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}


export function nearestRingDistance(x, y, rings) {
	let best = Infinity;
	for (const ring of rings)
	{
		for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		{
			const distance = segmentDistance(x, y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]);
			if (distance < best)
				best = distance;
		}
	}
	return best;
}
