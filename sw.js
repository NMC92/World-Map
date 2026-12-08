
























const SHELL = [
	'./',
	'index.html',
	'Earth.js',
	'gps-frame.js',
	'geometry-fetch.js',
	'Earth.css',
	'Earth.svg',
	'jquery-3.5.1.min.js',
	'papaparse.min.js',
	'Loading.gif',
	'manifest.json',
	'icon-192.png',
	'icon-512.png',
];
const PLANE = new Set([
	'AuxFiles/Earth+Continents+Countries.json',
	
	'AuxFiles/Continents+Countries.txt',
	'AuxFiles/Continents+Countries.txt.gz',
	'AuxFiles/Pins.json',
]);
const SHELL_PREFIX = 'mappu-shell-';
const DATA_PREFIX = 'mappu-data-';
const PLANE_CACHE = 'mappu-plane';


async function buildName()
{
	try
	{
		const response = await fetch('Earth.js', { cache: 'reload' });
		const match = (await response.text()).match(/__mappuBuild = '([^']+)'/);
		if (match !== null)
			return match[1];
	}
	catch (error) {  }
	return 'unknown';
}

self.addEventListener('install', event =>
{
	event.waitUntil((async () =>
	{
		const cache = await caches.open(SHELL_PREFIX + await buildName());
		
		
		await cache.addAll(SHELL.map(url => new Request(url, { cache: 'reload' })));
		await self.skipWaiting();
	})());
});

self.addEventListener('activate', event =>
{
	event.waitUntil((async () =>
	{
		const current = SHELL_PREFIX + await buildName();
		for (const name of await caches.keys())
		{
			if (name.startsWith(SHELL_PREFIX) && name !== current && current !== SHELL_PREFIX + 'unknown')
				await caches.delete(name);
		}
		await self.clients.claim();
	})());
});


function countryOf(pathname)
{
	const at = pathname.indexOf('/AuxFiles/');
	if (at === -1)
		return null;
	const match = pathname.slice(at).match(/^\/AuxFiles\/([A-Z]{2})\/(geom\/[^/]+|[^/]+\.json)$/);
	if (match === null)
		return null;
	const file = match[2];
	
	
	if (file.startsWith('geom/') || file === 'Pins.json' || file === `${match[1]}.json`)
		return match[1];
	return null;
}

async function remember(request, response)
{
	const path = new URL(request.url).pathname;
	const country = countryOf(path);
	if (country !== null)
	{
		await (await caches.open(DATA_PREFIX + country)).put(request, response);
		
		for (const name of await caches.keys())
		{
			if (name.startsWith(DATA_PREFIX) && name !== DATA_PREFIX + country)
				await caches.delete(name);
		}
	}
	else
		await (await caches.open(PLANE_CACHE)).put(request, response);
}





function cacheable(pathname)
{
	if (countryOf(pathname) !== null)
		return true;
	const at = pathname.indexOf('/AuxFiles/');
	return at !== -1 && PLANE.has(pathname.slice(at + 1));
}

self.addEventListener('fetch', event =>
{
	const request = event.request;
	if (request.method !== 'GET')
		return;
	if (new URL(request.url).origin !== self.location.origin)
		return; 
	event.respondWith((async () =>
	{
		try
		{
			const response = await fetch(request);
			
			
			if (response.ok && cacheable(new URL(request.url).pathname))
				event.waitUntil(remember(request, response.clone()).catch(() => {  }));
			return response;
		}
		catch (error)
		{
			const cached = await caches.match(request, { ignoreSearch: true });
			if (cached !== undefined)
				return cached;
			if (request.mode === 'navigate')
			{
				const shell = await caches.match('index.html');
				if (shell !== undefined)
					return shell;
			}
			return new Response('Offline, and this file was not cached.', {
				status: 503,
				headers: { 'Content-Type': 'text/plain; charset=utf-8' },
			});
		}
	})());
});
