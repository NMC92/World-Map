




















export async function fetchGeometryText(url)
{
	const gz = await fetch(`${url}.gz`);
	if (gz.ok && gz.body !== null)
	{
		
		
		
		if (/gzip/i.test(gz.headers.get('content-encoding') || ''))
			return gz.text();
		if (typeof DecompressionStream === 'undefined')
			throw new Error('this browser cannot read the map geometry: no DecompressionStream');
		return new Response(gz.body.pipeThrough(new DecompressionStream('gzip'))).text();
	}
	const plain = await fetch(url);
	if (!plain.ok)
		throw new Error(`geometry ${url}: ${plain.status} plain, ${gz.status} gzipped`);
	return plain.text();
}
