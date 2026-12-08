// Bumped whenever Earth.js changes, so the console can prove which build is
// running. A stale cached bundle has already cost one round of debugging.
window.__mappuBuild = '2026-12-08-compass-follow';

// The lat/lon → map-frame maths, the parish point-in-polygon and the click chain
// are in their own module so node can check them: tools/test-gps-frame.mjs. See
// gps-frame.js for the fit constants and their residuals.
import { lonLatToXY, accuracyRadius, mapDistanceMetres, ringsOfPath, pointInRings, nearestRingDistance, parishChain, shortlistByBbox, PIN_TIP_DX, PIN_TIP_DY } from './gps-frame.js';
// Geometry is gzipped on the published site (the site has to stay under 1 GB) and
// plain in the workbench; this asks for the .gz and falls back.
import { fetchGeometryText } from './geometry-fetch.js';

let CC = '';

// Where pin images are served from: the bucket in the published copy, "same directory" in the
// workbench, which keeps AuxFiles/imgs/ on disk.
//
// DERIVED, NOT SET AT DEPLOY TIME. This was a literal that differed between the two copies, and
// publishing the workbench file silently reset it to '' - so every pin picture on the live site
// became a 404 the moment the app was redeployed. Deriving it from the page's origin makes the
// same file correct in both places, which is the only version of this that cannot rot.
const IMG_ROOT = (typeof location === 'undefined'
	|| location.protocol === 'file:'
	|| /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname || ''))
	? ''
	: 'https://storage.googleapis.com/bucket-wm8/';

// Pin graphics are stored at ONE fixed size, tuned against Portuguese parishes. That is ~3% of
// the view at click-zoom there, but 0.2% in a Finnish municipality, so the same pin looked 15x
// smaller in Alavus. showRegionPins scales each pin about its tip to keep the Portuguese
// proportion: the reference is the median bbox height of the PT level-8 parishes, and the cap
// stops a country-sized element from drawing pins that cover everything.
const PIN_SIZE_REFERENCE_HEIGHT = 8.8;
const PIN_SCALE_MAX = 40;

// Test hooks, off unless the page is opened as index.html?proto=1 (see MANUAL-TESTS.md):
// &fix=lat,lon feeds a synthetic fix through the same code path as the Locate button,
// and &fix2=lat,lon sends a second, forced one once the first navigation has settled —
// the cross-branch case (open a Faro parish, then a Lisbon one). The animated viewBox
// and the nearest-pin link are NOT test-only; they run always.
const PROTO_TEST = new URLSearchParams(window.location.search).has('proto');
const protoFix = name =>
{
	if(!PROTO_TEST) return null;
	const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(new URLSearchParams(window.location.search).get(name) || '');
	return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
};
const PROTO_FIX = protoFix('fix');
// ?heading=<degrees> gives the synthetic fix a direction, so the cone can be tested:
// a stationary phone reports heading null, so real fixes cannot exercise it.
// Number(null) is 0, so a missing parameter used to mean "heading 0" - a cone
// pointing north on every proto run. Only a present, numeric value counts.
const PROTO_HEADING_RAW = PROTO_TEST ? new URLSearchParams(window.location.search).get('heading') : null;
const PROTO_HEADING = PROTO_HEADING_RAW !== null && PROTO_HEADING_RAW.trim() !== '' && Number.isFinite(Number(PROTO_HEADING_RAW))
	? Number(PROTO_HEADING_RAW) : NaN;
if(PROTO_FIX !== null && Number.isFinite(PROTO_HEADING)) PROTO_FIX.heading = PROTO_HEADING;
// ?compass=<deg> pretends the device compass is running, so the compass branch can be
// exercised without a phone: no test can dispatch a real deviceorientation event.
const PROTO_ACCURACY_RAW = PROTO_TEST ? new URLSearchParams(window.location.search).get('accuracy') : null;
const PROTO_ACCURACY = PROTO_ACCURACY_RAW !== null && PROTO_ACCURACY_RAW.trim() !== '' && Number.isFinite(Number(PROTO_ACCURACY_RAW))
	? Number(PROTO_ACCURACY_RAW) : null;
const PROTO_COMPASS_RAW = PROTO_TEST ? new URLSearchParams(window.location.search).get('compass') : null;
const PROTO_COMPASS = PROTO_COMPASS_RAW !== null && PROTO_COMPASS_RAW.trim() !== '' && Number.isFinite(Number(PROTO_COMPASS_RAW))
	? Number(PROTO_COMPASS_RAW) : null;
const PROTO_FIX2 = protoFix('fix2');
// How long to wait before the second fix (the cross-branch / nearest-pin regression test).
const PROTO_FIX2_DELAY = Math.max(1000, Number(new URLSearchParams(window.location.search).get('fix2delay') || 7000));
const PROTO_REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

$(function()
{
	$('#span').hide();
	if(CC !== '' && CC !== undefined)
	{
		//alert("!");
		//Operations.sortJsonCountry(CC);
		//Operations.sortGlobalJson();
		//Operations.sortTxtCountry(CC);
		//Operations.compareJsonTxt(CC);
	}
	
	/**
	 * Sort key that keeps an accented letter immediately after its plain form:
	 * "A" before "Á" before "B". NFD splits a letter into base + combining marks;
	 * a low sentinel after each letter's marks makes the plain letter win at that
	 * position, and the next letter still decides between two plain (or two
	 * accented) letters. A localeCompare cannot do this: it compares the whole
	 * word's base letters first, so "Águas" would sort before "Amoreira".
	 */
	function accentSortKey(name)
	{
		const key = [];
		let cluster = '';
		for (const ch of name.normalize('NFD').toLowerCase())
		{
			if (ch >= '\u0300' && ch <= '\u036f')
			{
				cluster += ch;
				continue;
			}
			if (cluster !== '')
				key.push(cluster, '\u0001');
			cluster = ch;
		}
		if (cluster !== '')
			key.push(cluster, '\u0001');
		return key.join('');
	}

	function orderPins(pins)
	{
		let auxPins = [];
		for(let i = 0; i < pins.length; i++)
			auxPins.push(pins[i]);
		
		auxPins.sort(function(a, b)
		{
			const ka = accentSortKey(a.Name), kb = accentSortKey(b.Name);
			if(ka < kb)
				return -1;
			if(ka > kb)
				return 1;
			return 0;
		});
		return auxPins;
	}
		
	function now()
	{
		return typeof window.performance !== 'undefined'
		? window.performance.now()
		: 0;
	}
	
	$('#svg-map').on('load', function(a) 
	{
		const txt1 = 'AuxFiles/', txt2 = 'Continents+Countries', txt3 = '.txt', txt4 = '.json', txt5 = 'imgs/', txt6 = '.png', txt7='Earth+Continents+Countries',txt8='/Pins', $map = $(a.target.contentDocument), $paths = $map.find('path'), pathsAsValues = Object.values($paths).slice(0,1),
		mapSvg = $map[0].children[0], mapWidth = $map[0].children[0].getBBox().width, mapHeight = $map[0].children[0].getBBox().height, htmlPaths = $map[0].querySelector('svg');
		
		// Pins live in their own layer, kept ABOVE the geometry by moving it to the end after any
		// child paths are appended. A parent that keeps its fill draws its pins, and for an unsplit
		// country the children are appended while that same click is still being handled - so the
		// villages were landing on top of the pins. The layer fixes the order once, for every level.
		const pinLayer = $map[0].createElementNS("http://www.w3.org/2000/svg", "g");
		pinLayer.setAttributeNS(null, "id", "pin-layer");
		htmlPaths.appendChild(pinLayer);
		
		// ---------------------------------------------------------------------------------------
		// PAN AND PINCH.
		//
		// The visible region IS the inner SVG's viewBox, and until now the app only ever moved it
		// by clicking a region. A fitted world map is letterboxed on a phone, so in landscape the
		// spare width could not be used at all. These handlers move the viewBox directly - no
		// animation, because that would lag the finger - and they hand taps through to the click
		// handlers untouched: a gesture only counts once the finger has travelled DRAG_SLOP px.
		//
		// Coordinate maths comes from the same getScreenCTM().inverse() the click code uses, so it
		// is expressed in map units and needs no knowledge of where the object sits on the page.
		// ---------------------------------------------------------------------------------------
		const mapRoot = $map[0].documentElement;
		const GESTURE_MIN_VIEW = 0.35;   // about the tightest zoom a pin highlight uses
		const GESTURE_SLOP = 8;          // client px before a touch stops being a tap
		const gesture = { pointers: new Map(), lastDist: 0, lastMid: null, down: null, moved: 0, suppressClick: false };
		
		/** The current viewBox as [x, y, width, height], falling back to the whole map. */
		function readViewBox()
		{
			const box = String(mapRoot.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
			if(box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0)
				return [0, 0, mapWidth, mapHeight];
			return box;
		}
		
		/** A client point in map units. Falls back to 1:1 when there is no usable CTM (tests). */
		function gesturePoint(clientX, clientY)
		{
			try
			{
				const pt = mapRoot.createSVGPoint();
				pt.x = clientX;
				pt.y = clientY;
				const matrix = mapRoot.getScreenCTM();
				const inverse = matrix && typeof matrix.inverse === 'function' ? matrix.inverse() : null;
				if(inverse && typeof pt.matrixTransform === 'function')
				{
					const out = pt.matrixTransform(inverse);
					if(Number.isFinite(out.x) && Number.isFinite(out.y))
						return out;
				}
			}
			catch(error) { /* fall through */ }
			return { x: clientX, y: clientY };
		}
		
		/**
		 * Apply a viewBox, clamped to the map. Zooming out stops at the whole canvas, zooming in at
		 * GESTURE_MIN_VIEW, and the view never leaves [0, mapWidth] x [0, mapHeight] - without that,
		 * a drag could put the map off screen with no way back except Reset.
		 */
		function setViewBoxClamped(x, y, width, height)
		{
			let w = Math.min(Math.max(width, GESTURE_MIN_VIEW), mapWidth);
			let h = Math.min(Math.max(height, GESTURE_MIN_VIEW), mapHeight);
			// Keep the aspect the gesture started with; the clamp above can break it at the edges.
			const aspect = width / height;
			if(w / h > aspect)
				w = h * aspect;
			else
				h = w / aspect;
			x = Math.min(Math.max(x, 0), mapWidth - w);
			y = Math.min(Math.max(y, 0), mapHeight - h);
			mapRoot.setAttribute('viewBox', `${x} ${y} ${w} ${h}`);
		}
		
		function pointerMidpoint()
		{
			const points = Array.from(gesture.pointers.values());
			// Zero pointers is a real state: endGesture runs after the last pointer is deleted, and
			// reading points[0].x there threw a TypeError out of the pointerup handler on EVERY
			// click. Callers that can see an empty gesture ask for null and keep their old value.
			if(points.length === 0)
				return null;
			if(points.length === 1)
				return { x: points[0].x, y: points[0].y };
			return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
		}
		
		function pointerDistance()
		{
			const points = Array.from(gesture.pointers.values());
			if(points.length < 2)
				return 0;
			return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
		}
		
		mapRoot.style.touchAction = 'none';   // the browser must not pan or zoom the page for us
		
		mapRoot.addEventListener('pointerdown', function(event)
		{
			if(event.pointerType === 'mouse' && event.button !== 0)
				return;
			gesture.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
			gesture.moved = 0;
			gesture.lastMid = pointerMidpoint();
			gesture.lastDist = pointerDistance();
			if(gesture.pointers.size === 1)
			{
				gesture.suppressClick = false;
				gesture.down = { x: event.clientX, y: event.clientY };
			}
			// NO pointer capture here. Capturing on pointerdown retargets the pointerup, and the
			// browser then fires `click` at the capturing element instead of at the parish path the
			// finger landed on - so every tap on a region became a no-op. Capture is taken in
			// pointermove, at the moment a drag actually starts; a tap never needs it.
		});
		
		mapRoot.addEventListener('pointermove', function(event)
		{
			if(!gesture.pointers.has(event.pointerId))
				return;
			gesture.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
			if(gesture.down !== null)
				gesture.moved = Math.max(gesture.moved,
					Math.abs(event.clientX - gesture.down.x) + Math.abs(event.clientY - gesture.down.y));
			if(gesture.moved > GESTURE_SLOP)
				gesture.suppressClick = true;
			if(gesture.moved > GESTURE_SLOP && typeof mapRoot.setPointerCapture === 'function')
			{
				// Capture only once this is a drag, never on a tap: capturing earlier retargets the
				// pointerup and the browser fires `click` at mapRoot, so region taps stop working.
				for(const capturedId of gesture.pointers.keys())
				{
					try { mapRoot.setPointerCapture(capturedId); } catch(error) { /* not capturable */ }
				}
			}
			if(gesture.moved <= GESTURE_SLOP && gesture.pointers.size < 2)
				return;   // still a tap
			
			const mid = pointerMidpoint();
			const view = readViewBox();
			// Both ends of the movement are converted with the CURRENT viewBox, so the difference is
			// the finger's travel in map units - no need to know where the object sits on the page.
			const before = gesturePoint(gesture.lastMid.x, gesture.lastMid.y);
			const after = gesturePoint(mid.x, mid.y);
			let x = view[0] - (after.x - before.x);
			let y = view[1] - (after.y - before.y);
			let width = view[2], height = view[3];
			
			const distance = pointerDistance();
			if(gesture.pointers.size >= 2 && gesture.lastDist > 0 && distance > 0)
			{
				// Pinch: scale the view about the map point under the fingers, so that point stays
				// under them. Fingers apart means the view shrinks (zoom in).
				const factor = gesture.lastDist / distance;
				width = view[2] * factor;
				height = view[3] * factor;
				const anchor = after;
				x = anchor.x - (anchor.x - view[0]) * factor;
				y = anchor.y - (anchor.y - view[1]) * factor;
			}
			
			setViewBoxClamped(x, y, width, height);
			gesture.lastMid = mid;
			gesture.lastDist = distance;
		});
		
		function endGesture(event)
		{
			gesture.pointers.delete(event.pointerId);
			// Keep the last known midpoint/distance when the gesture ends: with no pointers left,
			// there is nothing to compute, and asking for it crashed the handler (see pointerMidpoint).
			const mid = pointerMidpoint();
			if(mid !== null)
				gesture.lastMid = mid;
			gesture.lastDist = pointerDistance();
			if(gesture.pointers.size === 0)
			{
				gesture.down = null;
				// The browser may or may not send a click after the drag; if it does, swallow exactly
				// one and then let real taps through again.
				if(gesture.suppressClick)
					setTimeout(function() { gesture.suppressClick = false; }, 250);
			}
		}
		mapRoot.addEventListener('pointerup', endGesture);
		mapRoot.addEventListener('pointercancel', endGesture);
		mapRoot.addEventListener('pointerleave', endGesture);
		
		// Capture phase: runs before the region paths' own click listeners, which are on the targets.
		mapRoot.addEventListener('click', function(event)
		{
			if(!gesture.suppressClick)
				return;
			event.stopPropagation();
			event.preventDefault();
		}, true);
		let global = [], clicked = [], childrenElements = [], filterElems = [], jsonCountry = [], loaded = [], txtSorted  = [], txtAux = [], parsed = [], loadedPins = [], jsonLoaded = {CC: '', Id: undefined, JsonData: undefined, Name: ''}, txtLoaded = {CC: '', Id: undefined, Name: '', TxtData: undefined}, loadedBuckets = {}, countryElementById = {}, 
		transContinental = ['AM', 'AZ', 'CY', 'EG', 'GE', 'ID', 'KZ', 'RU', 'TR'],
		emptyCountries = ['AI', 'IO', 'PN', 'VA'],		smallC = ['AD', 'GI', 'LI', 'MC', 'SM', 'VA'],
		start, end, globalJson, countryCode = '', second = '', diffCCode = false, loader = false, progressBar = document.getElementById("progress-bar"), progressValue = document.getElementById("progress-value"), zooming = false, pinClicked = false, focusedPin = null, containerLoaded = false, resizeVar = 60;
		// A region click that arrived while `loader` was true, kept so it can be replayed once the
		// load finishes instead of being dropped (which looked like "the first click does nothing").
		let pendingClick = null;
		
		/**
		 * Where a pin's image lives.
		 *
		 * PREFERRED: the path stored on the pin record itself. tools/add-pin-images.mjs
		 * derives it from the imgs/ tree and verifies every one resolves, so a pin now
		 * resolves the same way however you reach it.
		 *
		 * FALLBACK: the original route-based path, built from the click chain. Kept for
		 * pins that predate the field and for the 413 pins that genuinely have no image,
		 * which store Image: "" - so nothing that worked before can break.
		 *
		 * Why this matters: Morocco sits in two continents and several elements have two
		 * parents, so the same pin can be reached by different routes. The old path
		 * depended on the route, so the image 404'd unless you arrived the expected way.
		 *
		 * The result is relative to the site while IMG_ROOT is empty (the workbench);
		 * the published copy prefixes the bucket root, whose keys drop AuxFiles/imgs/.
		 */
		function buildPathImgs(globEl, foundPin)
		{
			let strPath;
			if(foundPin.Image !== undefined && foundPin.Image !== null && foundPin.Image !== '')
				strPath = foundPin.Image;
			else
			{
				strPath = txt1 + txt5;
				for(let i = 0; i < clicked.length; i++)
					strPath += clicked[i].Element.Id + '/';
				strPath += `${foundPin.Id}${txt6}`;
			}
			return IMG_ROOT === '' ? strPath : IMG_ROOT + strPath.replace(/^AuxFiles\/imgs\//, '');
		}

		/**
		 * "Hide pins without pictures" toggle.
		 *
		 * A pin has a picture when its record carries a non-empty Image, which is the
		 * same test buildPathImgs uses before falling back to the route-based path.
		 * A first visit opens with the picture-less backlog hidden, so the published
		 * map shows the finished set; a stored choice always wins, and unticking the
		 * box is how the backlog is worked through on site.
		 */
		const HIDE_NO_IMAGE_KEY = 'mappu.hidePinsWithoutImages';
		let hidePinsWithoutImages = true;
		try
		{
			const stored = window.localStorage.getItem(HIDE_NO_IMAGE_KEY);
			if(stored !== null)
				hidePinsWithoutImages = stored === '1';
		}
		catch (e) { /* storage can be blocked; keep the default */ }

		function pinHasImage(foundPin)
		{
			return foundPin.Image !== undefined && foundPin.Image !== null && foundPin.Image !== '';
		}

		/**
		 * "Only pins without pictures" toggle — the photo-hunting view.
		 *
		 * The inverse of the toggle above: it shows the backlog and nothing else, so a
		 * walk through a parish is a list of places still to photograph. It cannot be on
		 * at the same time as "Hide pins without pictures" — the two views are opposites —
		 * so ticking one unticks the other. Like the others, the choice is remembered.
		 */
		const ONLY_NO_IMAGE_KEY = 'mappu.onlyPinsWithoutImages';
		let onlyPinsWithoutImages = false;
		try { onlyPinsWithoutImages = window.localStorage.getItem(ONLY_NO_IMAGE_KEY) === '1'; }
		catch (e) { /* storage can be blocked; keep the default */ }

		/**
		 * "Highlights only" toggle.
		 *
		 * A pin is a highlight unless its record carries Highlight: false. Only the
		 * service/institution pins are marked that way; every pin with a picture is a
		 * highlight by construction, and the image-less highlights are the photo
		 * backlog. The filter stacks with the picture filter, so together they give:
		 * pictures only, highlights (with or without pictures), or everything. The
		 * choice is remembered per browser; the default is to show every pin.
		 */
		const HIGHLIGHTS_ONLY_KEY = 'mappu.highlightsOnly';
		let highlightsOnly = false;
		try { highlightsOnly = window.localStorage.getItem(HIGHLIGHTS_ONLY_KEY) === '1'; }
		catch (e) { /* storage can be blocked; keep the default */ }

		function pinIsHighlight(foundPin)
		{
			return foundPin.Highlight !== false;
		}

		function pinIsVisible(foundPin)
		{
			return (!hidePinsWithoutImages || pinHasImage(foundPin))
				&& (!onlyPinsWithoutImages || !pinHasImage(foundPin))
				&& (!highlightsOnly || pinIsHighlight(foundPin));
		}
		
		function showLoader()
		{
			loader = true;
			$("#reset" ).prop("disabled", true);
			$("#back" ).prop("disabled", true);
			$("#span").hide();
			$("#loader").show();
			$("#progress-bar").show();
			progressBar.value = 0;
			$("#progress-value").show();
			progressValue.innerHTML = "0%";
		}

		function hideLoader()
		{
			$("#loader").hide();
			$("#progress-bar").hide();
			$("#progress-value").hide();
			$("#reset" ).prop("disabled", false);
			$("#back" ).prop("disabled", false);
			$("#span").show();
			if(!zooming)
			{
				$("#reset" ).prop("disabled", false);
				$("#back" ).prop("disabled", false);
			}
			loader = false;
			// Replay a click that arrived mid-load: it was kept instead of dropped, and the app is
			// now ready to act on it. Only the most recent one is kept, so a burst cannot cascade.
			if(pendingClick !== null)
			{
				const replay = pendingClick;
				pendingClick = null;
				try
				{
					replay.target.dispatchEvent(new MouseEvent('click', {
						bubbles: true, cancelable: true, view: window,
						clientX: replay.clientX, clientY: replay.clientY,
					}));
				}
				catch(error) { /* replay is a courtesy; never let it break the load */ }
			}
		}
		
		function binarySearchGlobal(array, targetValue)
		{
			let min = 0, max = array.length - 1, guess, guessValue;

			while(min <= max)
			{
				guess = Math.floor((max + min) / 2);
				guessValue = parseInt(array[guess].Element.Id);

				if(guessValue === targetValue)
					return array[guess];
				else if(guessValue < targetValue)
					min = guess + 1;
				else
					max = guess - 1;
			}
			return -1;
		}
		
		function binarySearch(array, targetValue)
		{
			let min = 0, max = array.length - 1, guess, guessValue;

			while(min <= max)
			{
				guess = Math.floor((max + min) / 2);
				guessValue = array[guess];
				
				if(guessValue === targetValue)
					return array[guess];
				else if(guessValue < targetValue)
					min = guess + 1;
				else
					max = guess - 1;
			}
			return -1;
		}

		function copyToClipboard(text) 
		{
			function success(value)
			{
				//alert('Copied!');
				console.log('Copied!');
				//console.log('Resolved: ', value);
			}
			function error(err)
			{
				//alert('Error: ' + err);
				console.error('Error: ', err);
			}
			
			if(navigator.clipboard)
			{ 	// default: modern asynchronous API
				console.log('Attempting to copy:');
				console.log(text);
				return navigator.clipboard.writeText(text).then(success, error).catch(error);
			}
			else if(window.clipboardData && window.clipboardData.setData)
			{ 	// for IE11
				window.clipboardData.setData('Text', text);
				return Promise.resolve();
			}
			else
			{
				// workaround: create dummy input
				const input = h('input', { type: 'text' });
				input.value = text;
				document.body.append(input);
				input.focus();
				input.select();
				document.execCommand('copy');
				input.remove();
				return Promise.resolve();
			}
		}

		function cloneArray(sourceArray)
		{
			return(JSON.parse(JSON.stringify(sourceArray)));
		}
		
		function naturalSort(array)
		{
			const rx = /(\d+)|(\D+)/g;
			const rd = /\d+/;
			return array.sort(function (as, bs)
			{
				let a = String(as).toLowerCase().match(rx);
				let b = String(bs).toLowerCase().match(rx);
				while (a.length && b.length)
				{
					const a1 = a.shift();
					const b1 = b.shift();
					if (rd.test(a1) || rd.test(b1))
					{
						if (!rd.test(a1)) return 1;
						if (!rd.test(b1)) return -1;
						if (a1 != b1) return a1 - b1;
					}
					else if (a1 != b1)
					{
						return a1 > b1 ? 1 : -1;
					}
				}
				return a.length - b.length;
			});
		}

		function updateProgressBar(cur, tot)
		{
			let value = Math.floor(cur * 100 / tot);
			if(value > 100)
				value = 100;
		    progressBar.value = value;
		    progressValue.innerHTML = `${value}%(${cur}/${tot})`;
		}
		
		function onlyUnique(value, index, self) 
		{
			return self.indexOf(value) === index;
		}

		function nonUnique(value, index, self) 
		{
			return self.indexOf(value) !== index;
		}
	
		/**
		 * The country code an element belongs to, found by walking up its parent chain.
		 *
		 * MEASURED HOT SPOT, and the second half of the ~17.8 s stall on re-clicking a
		 * loaded bottom element. A Chrome call tree showed findCountryCode at 13.2 s
		 * (67.6%) of the click, with the $(el.Path).attr('d') reads inside applyEvList
		 * adding another ~1.4 s.
		 *
		 * The cost is the same shape as hidePath's: this function is RECURSIVE, and
		 * every level re-runs a `global.filter` over the whole `global` array - 21,568
		 * records for GB - to find the next parent. Depth times length, on every click.
		 *
		 * The fix is memoisation, which is sound here because the answer for a given
		 * element is a pure function of the hierarchy: the chain from an element to its
		 * country does not depend on which other elements happen to be loaded. So a
		 * result, once computed, stays correct.
		 *
		 * The memo is keyed by the element it was REQUESTED for, and the walk records
		 * the answer for every element it passes through on the way up - so the first
		 * deep lookup makes all shorter lookups on the same chain free.
		 *
		 * Invalidation: `global` is rebuilt wholesale when a country is (re)loaded, and
		 * that is the only thing that can change an element's chain. Keying the cache on
		 * global.length catches every rebuild, since reloading a country always changes
		 * how many records are registered. The resolved code is also stored with the
		 * element's own id so a stale entry cannot be returned for a different element.
		 */
		let fccMemo = { len: -1, byId: Object.create(null) };
		function findCountryCode(element, _memoKey)
		{
			if(element === undefined)
				return countryCode;
			const selfId = element.Element && element.Element.Id_Child;
			if(_memoKey === undefined)
				_memoKey = selfId;
			if(global.length !== fccMemo.len)
				fccMemo = { len: global.length, byId: Object.create(null) };
			if(selfId !== undefined && fccMemo.byId[selfId] !== undefined)
				return fccMemo.byId[selfId];
			const remember = value =>
			{
				if(_memoKey !== undefined)
					fccMemo.byId[_memoKey] = value;
				return value;
			};
			if(parseInt(element.Element.AdminLevel_Child) < 2)
				return remember('');
			if(element.Element.CountryCode_Child !== undefined && element.Element.CountryCode_Child !== '' && parseInt(element.Element.AdminLevel_Child) === 2)
				return remember(element.Element.CountryCode_Child);
			let parentEl = global.filter(el => 
			{
				// An entry with no Element cannot be a parent. `global` is meant to hold
				// { Element, Path, D, Parents, Children } records, but anything pushed
				// without an Element makes this callback throw
				// "Cannot read properties of undefined (reading 'Id_Child')".
				if(el === null || el === undefined || el.Element === undefined)
					return false;
				return el.Element.Id_Child === element.Element.Id_Parent || element.Element.Id_Parent.split(', ').find(el2 => el2 === el.Element.Id_Child);
			});
			if(parentEl.length > 1)
				return remember(findCountryCode(parentEl[parentEl.length-1], _memoKey));

			// When the global chain does not contain this element's parent, fall back to
			// the country file, which has the whole hierarchy. Without this, parentEl is
			// empty, parentEl[0] is undefined, and the recursive call dereferences
			// .Element on undefined - "Cannot read properties of undefined (reading
			// 'Element')" at line 222.
			//
			// This happens deep in a split country: an intermediate element such as an
			// L7 municipality may never have been drawn, so it is absent from global,
			// and the walk cannot climb past it.
			if(parentEl.length === 0)
			{
				// Climb through the country file rather than global.
				//
				// The chain ends at the COUNTRY relation itself - Queluz e Belas ->
				// Sintra -> Lisboa -> relation/295480 - and that last one is a level-2
				// record, which lives in the MANIFEST, not in the country file. So the
				// walk cannot stop on "AdminLevel === 2"; it has to recognise the
				// country relation and return its code. Stopping on level 2 alone never
				// terminates, because the country file holds only levels 4 and deeper.
				const climb = node =>
				{
					const seen = new Set();
					while(node && node.Element && !seen.has(node.Element.Id_Child))
					{
						seen.add(node.Element.Id_Child);
						if(parseInt(node.Element.AdminLevel_Child) === 2)
							return node.Element.CountryCode_Child;
						const parentId = (node.Element.Id_Parent || '').split(', ')[0];
						if(parentId === '')
							break;
						const parent = countryElementById[parentId];
						if(parent !== undefined)
						{
							node = parent;
							continue;
						}
						// Not in the country file: it should be the country relation.
						const country = globalJson.find(g => g.Id_Child === parentId);
						if(country !== undefined)
							return country.CountryCode_Child;
						break;
					}
					return '';
				};
				return remember(climb(global.find(g => g.Element.Id_Child === element.Element.Id_Child) || element));
			}

			return remember(findCountryCode(parentEl[0], _memoKey));
		}
		
		function bringToTop(targetElement)
		{
		  let parent = targetElement.parentNode;
		  parent.appendChild(targetElement);
		}

		function pinsForCurrentRegion(element)
		{
			// The clicked region unless a caller names one - the Back handler returns to the
			// parent's pins before the clicked stack is rewound.
			const region = element === undefined ? clicked.at(-1).Element : element;
			return loadedPins.filter(pin => String(pin.Element_Id) === String(region.Id));
		}

		function setOtherPinsVisible(keepPin, visible)
		{
			pinsForCurrentRegion()
			.filter(pin => pin !== keepPin)
			.forEach(pin =>
			{
				if(visible && pinIsVisible(pin))
				{
					$(pin.Path).show();
					$(pin.Img).show();
				}
				else
				{
					$(pin.Path).hide();
					$(pin.Img).hide();
				}
			});
		}

		function syncPinSelect(keepPin)
		{
			// The options carry the pin Id as their value, so select by value rather
			// than by a position in a differently-ordered list. Falls back to the
			// positional lookup if the value is not found.
			const sel = $(document).find('select')[0];
			if(sel === undefined)
				return;
			const wanted = String(keepPin.Id);
			let at = -1;
			for(let i = 0; i < sel.options.length; i++)
			{
				if(String(sel.options[i].value) === wanted)
				{
					at = i;
					break;
				}
			}
			if(at === -1)
				at = orderPins(pinsForCurrentRegion()).indexOf(keepPin) + 1;
			sel.options.selectedIndex = at;
		}

		function onPinHoverIn(keepPin)
		{
			if(!pinClicked)
				setOtherPinsVisible(keepPin, false);
		}

		function onPinHoverOut(keepPin)
		{
			if(!pinClicked)
				setOtherPinsVisible(keepPin, true);
		}

		function onPinClick(keepPin, zoomTarget)
		{
			if(pinClicked)
			{
				setOtherPinsVisible(keepPin, true);
				pinClicked = false;
				focusedPin = null;
			}
			else
			{
				setOtherPinsVisible(keepPin, false);
				pinClicked = true;
				focusedPin = keepPin;
			}
			syncPinSelect(keepPin);
			zoomOnElement(zoomTarget, a.target.contentDocument);
			span.innerHTML = `Highlight selected: ${keepPin.Name}`;
		}
		
		// Countries whose pin file request has settled (success or failure). The GPS
		// click path needs this to know that the app has listed every pin it will ever
		// have for PT: clicking a parish before that would take the no-pins branch and
		// show the municipality even for a parish that has pins.
		const pinsLoadedFor = new Set();

		/**
		 * Load the pins for the region currently being shown.
		 *
		 * Declared here, alongside applyEvList, rather than inside it: both
		 * applyEvList (via the legacy country-file path) and
		 * renderChildrenFromGeometry call it, so it has to be in their shared scope.
		 *
		 * The path depends on the level: a country's pins live in
		 * AuxFiles/<CC>/Pins.json, while the world and the continents use the single
		 * AuxFiles/Pins.json. Only two countries currently ship a Pins.json, so the
		 * other 212 produce a 404 and log "No pins in <name>...".
		 */
		function loadPins(globEl)
		{
			let pinsPath = parseInt(globEl.Element.AdminLevel_Child) > 1
			? `${txt1}${countryCode}${txt8}${txt4}`
			: `${txt1}${txt8}${txt4}`;
			$.getJSON(pinsPath, function($pinsFile)
			{
				if($pinsFile.length > 0)
					$pinsFile.forEach((pin) =>
					{
						// Deduplicate by VALUE, not by identity.
						//
						// This used to be loadedPins.includes(pin), which compares object
						// references. $.getJSON builds a fresh object graph on every call, so
						// no reference ever matched and the same pins were appended again on
						// every drill-down - three clicks meant every pin appeared three
						// times in the dropdown.
						//
						// A pin's identity is its parent element plus its own id, which is
						// also what the image path uses.
						if(parseInt(pin.Element_Id) === -1)
							return;
						if(loadedPins.some(seen => String(seen.Element_Id) === String(pin.Element_Id)
							&& String(seen.Id) === String(pin.Id)))
							return;
						loadedPins.push(pin);
					});
			})
			.fail(function()
			{
				console.log(`No pins in ${globEl.Element.Name_Child}...`);
			})
			.always(function()
			{
				pinsLoadedFor.add(globEl.Element.CountryCode_Child || '');
			});
		}

		// Announce the build once, unprompted. It is also readable as
		// window.__mappuBuild, but a silent marker is no use when the question is
		// "which build am I running?" - and a stale cached bundle already cost a round
		// of debugging once.
		console.log(`[mappu] build ${window.__mappuBuild}`);

		// Report every uncaught error with where it came from. The browser's own
		// console shows only the innermost frame plus a minified-ish stack, which
		// twice sent us looking at the wrong function. This prints the chain and the
		// build marker so we always know which code is actually running.
		function describeError(e)
		{
			const err = e.error || e.reason || e;
			const parts = [];
			parts.push(`build=${window.__mappuBuild || '(none)'}`);
			parts.push(`message=${e.message || (err && err.message) || String(err)}`);
			if(e.filename !== undefined)
				parts.push(`at=${e.filename}:${e.lineno}:${e.colno}`);
			parts.push(`countryCode=${countryCode}`);
			// globEl is NOT in scope here - it is a parameter of several inner
			// functions, and referring to it here threw "globEl is not defined"
			// inside the error handler itself, so nothing was ever reported.
			// Reach the same information through variables that ARE in scope.
			let current = null;
			try { current = clicked.length ? clicked[clicked.length - 1].Element : null; } catch (ignored) { current = null; }
			parts.push(`current=${current ? `${current.Id_Child} L${current.AdminLevel_Child} "${current.Name_Child}"` : '(none)'}`);
			try { parts.push(`clicked=${clicked.map(c => c.Element.Id_Child).join('>') || '(none)'}`); } catch (ignored) { /* keep going */ }
			parts.push(`global=${global.length}`);
			try
			{
				const broken = global.filter(g => !g || !g.Element).length;
				parts.push(`globalMissingElement=${broken}`);
			} catch (ignored) { /* keep going */ }
			parts.push(`pathsAsValues=${pathsAsValues.length}`);
			try
			{
				const broken = pathsAsValues.filter(p => !p || p.id === undefined).length;
				parts.push(`pathsAsValuesBroken=${broken}`);
			} catch (ignored) { /* keep going */ }

			console.error('=== uncaught error ===');
			for (const p of parts) console.error('  ' + p);
			if(err && err.stack)
			{
				console.error('  stack:');
				for (const f of String(err.stack).split('\n').slice(0, 8)) console.error('    ' + f.trim());
			}
		}
		window.addEventListener('error', describeError);
		window.addEventListener('unhandledrejection', describeError);

		/**
		 * The shared tail of all three loading paths.
		 *
		 * NEXT-STEPS.md item A. These three used to carry their own near-identical
		 * copy of this loop, which is why `loadPins` was fixed in one copy and not
		 * another and why the pathsAsValues guard had to be applied at three sites.
		 * The copies diverged four times before this consolidation; they cannot now.
		 *
		 *   A  the cached branch                 (children from ChildrenIndexes, rows from txtLoaded.TxtData)
		 *   B  loadLegacyWholeCountryFile        (children from ChildrenIndexes, rows from the fetched <CC>.txt)
		 *   C  renderChildrenFromGeometry        (children from the Children id list, geometry by relation id)
		 *
		 * The paths already exist in the SVG by the time this runs; what they were
		 * built from is the caller's business. `geometryOf(globEl, foundChild)` is the
		 * single injected difference, and it returns the geometry string to draw or
		 * undefined to skip. Each caller passes its own, because the lookups are
		 * genuinely different and one of them carries an offset that the others must
		 * not have (DATA-FORMAT.md section 3.2).
		 *
		 * Options, all defaulting to the B behaviour:
		 *   loadedList      array the newly-loaded ids are pushed to (A/B/C all keep one)
		 *   counter         the array whose length drives the progress bar; A passes a
		 *                   THROWAWAY one, because A's denominator counts "newly
		 *                   created this pass" while B and C count "processed this
		 *                   pass". That asymmetry is real, is asserted by the paths
		 *                   suite, and is preserved here rather than quietly unified.
		 *                   Passing null counts every child, as C does.
		 *   worldZOrder     run the relation/10 + relation/20 bringToTop block
		 *   loadPins        refresh the pin list after registering
		 *   guardMissingGeometry
		 *                   skip a child with no geometry. C's first loop does this
		 *                   today but its second does not, which is latent defect F8 -
		 *                   see the note at the C call site.
		 */
		/**
		 * Builds the SVG paths for a batch of children and appends them.
		 *
		 * This was duplicated verbatim in two places - inside the cached branch and
		 * inside loadLegacyWholeCountryFile - which is exactly the drift NEXT-STEPS.md
		 * warns about. The single real difference is how a row is looked up:
		 *
		 *   A  rowOf(i) -> txtLoaded.TxtData[indexes[i] - rowOffset]
		 *   B  rowOf(i) -> parsedData.data[indexes[i] - planeOffset]
		 *
		 * and which hierarchy array the record comes from.
		 *
		 * FIXED WHILE CONSOLIDATING: this used to pair `jsonData` and `pathData` by a
		 * shared index `i` while filtering them with TWO INDEPENDENT predicates - one
		 * on the record's Id, one on the row's parsed relation id. Those agree only
		 * while `loaded` holds exactly the children already drawn, which stopped being
		 * true once the cached branch began serving the world/continent plane, because
		 * its bulk push adds children that do not have a path yet. The arrays then ran
		 * to different lengths and the load threw with no path drawn.
		 *
		 * The two sides are now computed together, so a record is always paired with
		 * its own row. `loaded` is checked once, on the record, which is the same
		 * predicate the tail uses when deciding whether to register a child.
		 */
		function addToDocumentFragment(globEl, data, indexes, jsonOf, rowOf)
		{
			let fragment = document.createDocumentFragment(), pathData = [];
			// Keep the pair together: a record with no row, or a row with no geometry,
			// drops the whole pair rather than shifting everything after it.
			for (let i = 0; i < indexes.length; i++)
			{
				const record = jsonOf(indexes[i]);
				if(record === undefined || binarySearch(loaded, record.Id) !== -1)
					continue;
				const row = rowOf(i);
				if(row === undefined || row[0] === undefined)
					continue;
				pathData.push(row);
				fragment.appendChild(makeChildPath(record, row[0]));
			}
			htmlPaths.append(fragment);
			htmlPaths.appendChild(pinLayer);
			end = now();
			printStats(`Finished creating Paths for ${globEl.Element.Name_Child}!`);
		}

		/** Creates one child path element. Shared by the fragment builder alone. */
		function makeChildPath(record, d)
		{
			const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
			path.setAttributeNS(null, "d", d);
			path.setAttributeNS(null, "id", record.Id_Child);
			path.setAttributeNS(null, "transform", `scale(${resizeVar}, ${resizeVar})`);
			applyStyle(record, path);
			return path;
		}

		function registerChildren(globEl, children, geometryOf, opts)
		{
			opts = opts || {};
			const loadedList = opts.loadedList;
			// Counter semantics, preserved per caller rather than unified by accident:
			//   counter supplied -> counts children NEWLY created this pass (path A)
			//   counter null     -> counts children PROCESSED this pass (paths B and C)
			// That is why path A's bar reads 0%(0/N) on a re-entry: every child is
			// already in `loaded`, so nothing is newly created. The paths suite asserts
			// this, so do not move the push below out of that block without deciding to
			// change the behaviour deliberately.
			const counter = opts.counter || null;
			const total = children.length;

			start = now();
			let childrenImported = [];
			for(let i = 0; i < children.length; i++)
			{
				let foundChild = children[i], pathTemp = htmlPaths.children.namedItem(foundChild.Id_Child),
				globalElem = binarySearchGlobal(global, foundChild.Id);
				if(globalElem === -1)
				{
					global.push({ Element: foundChild, Path: pathTemp, D: dAttr(pathTemp), Parents: [globEl], Children: []});//Don't forget to push other parents when element has multiple parents
					globalElem = global.at(-1);
					globalElem.Parents[0].Children.push(globalElem);//Don't forget to push Children to other parents
				}
				else
					showPath(globalElem.Path, globalElem.D);
				if(binarySearch(loaded, foundChild.Id) === -1)
				{
					if(opts.guardMissingGeometry && geometryOf(globEl, foundChild, i) === undefined)
						continue;
					if(loadedList)
						loadedList.push(foundChild.Id_Child);
					loaded.push(foundChild.Id);
					// Never store a missing path: namedItem returns null when the element is

					// not in the SVG, and a null here makes every pathsAsValues.find() throw.

					if(pathTemp !== null && pathTemp !== undefined)

						pathsAsValues.push(pathTemp);
					addEvListener(pathTemp, global.length-1);
					if(counter)
						counter.push(foundChild.Id_Child);
				}
				childrenImported.push(foundChild.Id_Child);
				updateProgressBar(counter ? counter.length : childrenImported.length, total);
			}
			if(opts.worldZOrder && globEl.Element.Id === 3)
			{
				bringToTop(htmlPaths.children.namedItem('relation/20'));
				bringToTop(htmlPaths.children.namedItem('relation/10'));
			}
			global = global.sort((a,b) =>  a.Element.Id-b.Element.Id);
			loaded.sort((a,b) =>  a-b);
			end = now();
			printStats(`Finished creating var infos for ${globEl.Element.Name_Child}!`);
			hideLoader();
			span.innerHTML = globEl.Element.Name_Child;
			if(opts.loadPins)
				loadPins(globEl);
		}

		/** A pin's ground point: the teardrop tip. Same constants the app uses to place it. */
		function pinTip(pin)
		{
			return { x: foundPinX(pin) + PIN_TIP_DX, y: foundPinY(pin) + PIN_TIP_DY };
		}
		function foundPinX(pin) { return pin.X; }
		function foundPinY(pin) { return pin.Y; }

		/**
		 * Scale a stored pin path about its tip.
		 *
		 * Every pin path in the data is absolute M/C/Z only (checked across all 1,784 records), so
		 * the numbers alternate x, y and can be scaled pairwise without parsing the curve.
		 */
		function scaledPinPath(d, pin, scale)
		{
			if(scale === 1 || !d)
				return d;
			const tip = pinTip(pin);
			let axis = 0;
			return d.replace(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/g, number =>
			{
				const value = Number(number);
				const out = axis++ % 2 === 0 ? tip.x + (value - tip.x) * scale : tip.y + (value - tip.y) * scale;
				return String(Number(out.toFixed(3)));
			});
		}

		/** Scale one coordinate of a point about the pin's tip (the image's own x or y). */
		function scaledPinAxis(value, pin, scale, isX)
		{
			if(scale === 1)
				return value;
			const tip = pinTip(pin);
			const base = isX ? tip.x : tip.y;
			return base + (value - base) * scale;
		}

		/**
		 * Draw the current region's pins, with the highlight dropdown when there is more than one.
		 *
		 * Extracted from applyEvList's leaf branch so that an element which is BOTH a place and a
		 * parent can have pins. Portugal never exposed the difference - all 3,258 level-8 rows there
		 * are leaves - but 72 of Finland's 308 level-8 rows have village children, and pins on those
		 * municipalities were unreachable: clicking one drilled into the villages and the pin branch
		 * never ran.
		 */
		function showRegionPins(globEl, doc)
		{
			// The pins of the element this was called FOR, not of whatever is on top of the clicked
			// stack: Back calls it for the parent while the child is still the clicked element, and
			// the dropdown listed the child's pins.
			let matchingPins = pinsForCurrentRegion(globEl.Element);
			if(matchingPins.length > 0)
			{
				let fragment = document.createDocumentFragment();
				pinClicked = false;
				
				// A pin's graphic is stored at a fixed size. That size is ~3% of the view when a
				// Portuguese parish is open, but 0.2% of it in a Finnish municipality, so the same
				// pin looked 15x smaller in Alavus than in Queluz. Scale each pin about its tip so
				// it keeps the Portuguese proportion: never smaller than stored, growing with the
				// element it is drawn over. The record is untouched - only the drawn path and image.
				const pinScale = (() =>
				{
					try
					{
						const box = globEl.Path.getBBox();
						if(!box || !(box.height > 0))
							return 1;
						// getBBox returns the path's own user space, which is the STORED (raw) units -
						// the scale(60) sits on the parent group. The reference below is in viewBox
						// units (what the map is actually drawn in), so the measured height has to be
						// lifted by resizeVar first. Dividing a raw height by a viewBox one clamped
						// every element to 1 and nothing ever scaled.
						return Math.min(PIN_SCALE_MAX, Math.max(1, (box.height * resizeVar) / PIN_SIZE_REFERENCE_HEIGHT));
					}
					catch(error) { return 1; }
				})();
				
				matchingPins = orderPins(matchingPins);
				let sel = document.createElement("select"), optionAux = document.createElement("option");
				
				if($('#container').children().length === 0)
				{
					optionAux.value = null;
					optionAux.text = "Please choose an option:";
					sel.appendChild(optionAux);
				}
				
				matchingPins.forEach((foundPin, index) =>
				{
					if($('#container').children().length === 0 && pinIsVisible(foundPin))
					{
						let opt = document.createElement("option");
						opt.value = foundPin.Id;
						opt.text = foundPin.Name;
						sel.appendChild(opt);
					}
					
					if(foundPin.Path === undefined)
					{
						console.log("Pin(s) found!");
						let pathPin = document.createElementNS("http://www.w3.org/2000/svg", "path"), imgPin = document.createElementNS("http://www.w3.org/2000/svg", "image");
						
						pathPin.setAttributeNS(null, "d", scaledPinPath(foundPin.D, foundPin, pinScale));
						pathPin.setAttributeNS(null, "id", `pin/${foundPin.Element_Id}-${foundPin.Id}`);
						pathPin.setAttributeNS(null, "class", `pin`);
						pathPin.setAttributeNS(null, "name", foundPin.Name);
						
						// A pin with no photograph gets the teardrop only. Pointing an <image> at a
						// path that was never uploaded draws the browser's broken-image glyph, which
						// is what the photo backlog looked like with the "hide pins without pictures"
						// toggle off - a grid of torn icons instead of clean, pictureless pins.
						const hasPicture = foundPin.Image !== undefined && foundPin.Image !== null && foundPin.Image !== '';
						const pathImgs = hasPicture ? buildPathImgs(globEl, foundPin) : '';
						if(hasPicture)
						{
							imgPin.setAttributeNS('http://www.w3.org/1999/xlink', "xlink:href", pathImgs);
							imgPin.setAttributeNS(null, "width", Number((foundPin.Width * pinScale).toFixed(4)));
							imgPin.setAttributeNS(null, "height", Number((foundPin.Height * pinScale).toFixed(4)));
							imgPin.setAttributeNS(null, "id", `image/${foundPin.Element_Id}-${foundPin.Id}`);
							imgPin.setAttributeNS(null, "x", Number(scaledPinAxis(foundPin.X, foundPin, pinScale, true).toFixed(3)));
							imgPin.setAttributeNS(null, "y", Number(scaledPinAxis(foundPin.Y, foundPin, pinScale, false).toFixed(3)));
							imgPin.setAttributeNS(null, "class", "img");
						}
						
						pathPin.addEventListener('mouseover', () => onPinHoverIn(foundPin));
						pathPin.addEventListener('mouseout', () => onPinHoverOut(foundPin));
						pathPin.addEventListener('click', () => onPinClick(foundPin, pathPin));
						if(hasPicture)
						{
							imgPin.addEventListener('mouseover', () => onPinHoverIn(foundPin));
							imgPin.addEventListener('mouseout', () => onPinHoverOut(foundPin));
							imgPin.addEventListener('click', () => onPinClick(foundPin, pathPin));
							// A picture whose fetch fails - offline, a flaky link, a stale cached 404 -
							// leaves the browser's torn-image glyph on screen for the rest of the session,
							// because an SVG <image> has no fallback of its own. Drop it and let the pin
							// stand on its teardrop, which is exactly how a pin with no picture looks.
							imgPin.addEventListener('error', () => {
								if(foundPin.Img === imgPin)
									foundPin.Img = pathPin;
								imgPin.remove();
								console.log(`Pin image unavailable: ${foundPin.Element_Id}-${foundPin.Id} ${foundPin.Name}`);
							});
						}
						
						foundPin.Path = pathPin;
						// Hide/show and focus treat .Img as "the other half of the pin". With no
						// picture there is only one element, so it stands in for both.
						foundPin.Img = hasPicture ? imgPin : pathPin;
						
						fragment.appendChild(pathPin);
						if(hasPicture)
							fragment.appendChild(imgPin);
						if(!pinIsVisible(foundPin))
						{
							$(pathPin).hide();
							$(imgPin).hide();
						}
					}
					else
					{
						if(pinIsVisible(foundPin))
						{
							if($(foundPin.Path).css('display') === 'none')
							{
								$(foundPin.Path).show();
								$(foundPin.Img).show();
							}
						}
						else
						{
							$(foundPin.Path).hide();
							$(foundPin.Img).hide();
						}
					}
				});
				if($('#container').children().length === 0)
				{
					let label = document.createElement("label");
					label.innerHTML = "Highlights: "
					$('#container')[0].appendChild(label).appendChild(sel);
					sel.addEventListener("change", op =>
					{
						// Resolve by the option's VALUE, not by its position.
						//
						// This used to be orderPins(pinsForCurrentRegion())[selectedIndex-1],
						// which assumes the options were appended in sorted order. They are
						// appended in file order, so choosing a name selected a DIFFERENT
						// pin whenever the two orders disagreed - e.g. Avenidas Novas, where
						// the first option reads "Estação São Sebastião..." but index 1
						// resolved to "Estação CP Entrecampos".
						//
						// The option value already carries the pin's Id, so use it.
						const wanted = String(op.target.value);
						let selectedPin = pinsForCurrentRegion().find(pin => String(pin.Id) === wanted);
						if(selectedPin === undefined)
							selectedPin = orderPins(pinsForCurrentRegion())[op.target.selectedIndex-1];
						if(selectedPin !== undefined && selectedPin.Id !== undefined)
						{
							setOtherPinsVisible(selectedPin, false);
							pinClicked = true;
							focusedPin = selectedPin;
							$(selectedPin.Path).show();
							$(selectedPin.Img).show();
							zoomOnElement(selectedPin.Path, doc);
							span.innerHTML = `Highlight: ${sel.options[op.target.selectedIndex].innerText}`;
						}
					});
				}
				else
					$(document).find('select')[0].options.selectedIndex = 0;
				
				pinLayer.appendChild(fragment);
				zoomOnElement(globEl, doc);
			}
		}

		function applyEvList(globEl, element)
		{
			// The view being opened decides the stroke weight for everything drawn inside it.
			setStrokeScaleFor(globEl);
			// loadPins used to be declared here. It is now at the same level as
			// applyEvList, because renderChildrenFromGeometry calls it too and a
			// function declared inside applyEvList is not in scope there - the call
			// threw "ReferenceError: loadPins is not defined" at the very end of every
			// split-country load. The paths were already drawn by then, which is why
			// the map still looked correct.
			if(parseInt(globEl.Element.AdminLevel_Child) > 12/*|| childrenElements.length < 1*/)
			{
				span.innerHTML = globEl.Element.Name_Child;
				return;
			}
			clicked.forEach((clk) =>
			{
				if(parseInt(clk.Element.AdminLevel_Child) > parseInt(globEl.Element.AdminLevel_Child))
				{
					loadedPins.filter(pin => pin.Element_Id === clicked.at(-1).Element.Id)
					.forEach(el =>
					{
						$(el.Path).hide();
						$(el.Img).hide();
					});
					clicked.splice(clicked.indexOf(clk, 1));
				}
			});
			if(clicked.length === 0)
				clicked.push(globEl);
			else
			{
				if(globEl.Element.Id_Child !== clicked.at(-1).Element.Id_Child)
				{
					pinClicked = false;
					$(container).text('');
					loadedPins/*.filter(pin => pin.Element_Id === clicked.at(-1).Element.Id)*/
					.forEach(el =>
					{
						$(el.Path).hide();
						$(el.Img).hide();
					});
					if(parseInt(globEl.Element.AdminLevel_Child) === parseInt(clicked.at(-1).Element.AdminLevel_Child))
					{
						clicked.splice(clicked.indexOf(clicked.at(-1)), 1);
						clicked.push(globEl);
					}
					else if(parseInt(globEl.Element.AdminLevel_Child) > parseInt(clicked.at(-1).Element.AdminLevel_Child))
						clicked.push(globEl);
				}
			}
			if(parseInt(globEl.Element.AdminLevel_Child) >= 0 && $('#back').css('display') === 'none')
				$('#back').show();
			
			switch (parseInt(globEl.Element.AdminLevel_Child))
			{
				case 0:
				case 1:
				case 2:
				case 3:
				case 4:
				case 5:
				case 6:
				case 7:
				case 8:
				case 9:
				case 10:
				case 11:
				case 12:
					global.filter(el2 => parseInt(el2.Element.AdminLevel_Child) > parseInt(globEl.Element.AdminLevel_Child)
					&& el2.Element.Id_Parent !== globEl.Element.Id_Parent
					&& dAttr(el2.Path) !== ''
					|| parseInt(el2.Element.AdminLevel_Child) < parseInt(globEl.Element.AdminLevel_Child)//To prevent cases of childless siblings that are visually on top of lower admin parents in the same space
					&& el2.Element.Id_Parent === globEl.Element.Id_Parent).forEach((elem) =>
					{
						hidePath(elem.Path);
					});
					
					global.filter(el2 => el2.Element.Id_Parent === globEl.Element.Id_Parent
					&& parseInt(el2.Element.AdminLevel_Child) >= parseInt(globEl.Element.AdminLevel_Child)
					&& dAttr(el2.Path) === ''
					&& (parseInt(globEl.Element.AdminLevel_Child) !== 2)).forEach((elem) =>
					{
						showPath(elem.Path, elem.D);
					});
					if(childrenElements.length > 0)
					{
						let boundingRect = globEl.Path.getBBox();
						if(parseInt(globEl.Element.AdminLevel_Child) > 1 && boundingRect.width < mapWidth/2 && boundingRect.height < mapHeight/2)
							zoomOnElement(globEl, a.target.contentDocument);
						// A parent that still has pins OF ITS OWN keeps its fill, under its children.
						// Those are the pins that fall outside every child's area: the uncovered parts
						// would otherwise be bare background and the pin would float on it, which is
						// what made Alavus look like open water. A parent with no pins of its own hides
						// as before, so clicking a region still replaces it with its children.
						if(pinsForCurrentRegion().length === 0)
							hidePath(globEl.Path);
						showRegionPins(globEl, a.target.contentDocument);
					}
					else
					{
						hideLoader();
						span.innerHTML = globEl.Element.Name_Child + pinsFilterNote(globEl.Element);
						// No descendants and no pins means there is nothing to show here, so the view
						// stays where it is. The zoom belongs to pins (showRegionPins zooms to them) or
						// to a parent revealing its children; a leaf with nothing in it must not move
						// the map at all.
						if(pinsForCurrentRegion().length > 0)
							showRegionPins(globEl, a.target.contentDocument);
						return;
					}
					let elsLoaded = childrenElements.filter(el => binarySearchGlobal(global, el.Id) !== -1).filter(el => el.CountryCode_Child === globEl.Element.CountryCode_Child);
					if(elsLoaded.length > 0 && elsLoaded[0].Id_Parent.split(', ').length < 1)
					{
						elsLoaded.forEach((el, index) =>
						{
							let pathToShow = binarySearchGlobal(global, el.Id);
							showPath(pathToShow.Path, pathToShow.D);
						});
						if(elsLoaded.length !== childrenElements.length && elsLoaded.find(fNTC => transContinental.find(tCont => tCont !== fNTC.CountryCode_Child) !== undefined))
							alert(`Number of elements loaded from memory is different than number of children! Loaded from memory: ${elsLoaded.length}, number of children(childrenElements.map(childEl => childEl.Id_Child )): ${childrenElements.length}`);
						hideLoader();
						span.innerHTML = globEl.Element.Name_Child;
					}
					// The cached branch below rebuilds the country's rows by position from
					// txtLoaded.TxtData. The split path deliberately leaves TxtData
					// undefined, because it does not build a full row set - so this branch
					// must not be taken for a split country. Without the TxtData check it
					// runs anyway and dies at "data[el][1]" while spreading `undefined`.
					//
					// Regression guard: this branch can only serve a parent whose whole
					// file was loaded, so require the rows to actually be present.
					//
					// It now serves the WORLD/CONTINENT plane as well as countries. Level
					// 0/1 records have CountryCode_Child === '' and index the MANIFEST, so
					// the plane is selected below.
					//
					// A -1 ROW OFFSET IS REQUIRED, and getting it wrong is subtle. `indexes`
					// holds the CHILDREN's indices, and for a level 0/1 parent those are
					// manifest positions. manifest[i]'s geometry is row i-1 of
					// Continents+Countries.txt, which has 224 rows to the manifest's 225
					// records because the world itself (index 0) has no outline. So a child
					// at manifest index 220 needs row 219; using row 220 runs off the end and
					// the load throws. Verified against all 225 records: row[i-1] matches
					// 224, row[i] matches none
					// (tools/harness/verify-plane-offset.cjs).
					else if(txtLoaded.Id !== undefined && txtLoaded.TxtData !== undefined
					&& (globEl.Element.CountryCode_Child === ''
						? txtLoaded.CC === ''
						: globEl.Element.CountryCode_Child === txtLoaded.CC))
					{
						let childrenLoaded = [];
						start = now();
						const isWorldPlane = parseInt(globEl.Element.AdminLevel_Child) < 2;
						const plane = isWorldPlane ? globalJson : jsonCountry;
						const rowOffset = isWorldPlane ? 1 : 0;
						const indexes = childrenElements.map(el => el.Index);
						addToDocumentFragment(globEl, txtLoaded.TxtData, indexes,
							item => plane[item],
							i => txtLoaded.TxtData[indexes[i] - rowOffset]);
						// A is the only caller whose progress denominator counts "newly
						// created this pass", so it passes a throwaway counter. See
						// registerChildren for why that asymmetry is preserved.
						registerChildren(globEl, childrenElements,
							(g, child, i) => txtLoaded.TxtData[indexes[i] - rowOffset],
							{ loadedList: childrenLoaded, counter: [], guardMissingGeometry: true });
						// The world/continent plane DID refresh the pin list because it
						// always went through the live path, which calls loadPins. Now that
						// this branch can serve it, the call has to happen here too or
						// clicking a continent would silently stop loading its pins. This is
						// the F3 asymmetry made real: the cached branch has never called
						// loadPins, and at level 2+ it gets away with it only because the
						// two countries that have pins are both split and take path C.
						if(isWorldPlane)
							loadPins(globEl);
						return;
					}
					else
					{
						let childrenImported = [];
						let fileToLoad = (parseInt(globEl.Element.AdminLevel_Child) < 2) ? `${txt1}${txt2}${txt3}`
						: `${txt1+countryCode}/${countryCode}${txt3}`;

						// Split countries fetch only the files holding the children being drawn.
						// If there is no geom/ folder this calls loadSplitGeometry's fallback,
						// which is the original single-.txt path, unchanged.
						function loadLegacyWholeCountryFile()
						{
						start = now();
						// Geometry is gzipped in the published copy and plain in the
						// workbench; fetchGeometryText asks for the .gz and falls back.
						fetchGeometryText(fileToLoad)
						.then(text =>
						{
							end = now();
							printStats(`Finished loading txt for ${globEl.Element.Name_Child}!`);
							start = now();
							let parsedData = Papa.parse(text, { delimiter: ':' });
							// Retain the row set for the world/continent plane too.
							//
							// This used to run only when AdminLevel_Child === 2, so every
							// Planet and Continent click re-downloaded and re-parsed the whole
							// 8,027,755-byte Continents+Countries.txt - measured at 30.62 MB for
							// four clicks, and a 7-9 ms re-parse even on an immediate re-entry of
							// the continent already open. The file is IDENTICAL every time: both
							// the world and every continent draw from it, with their children
							// resolved from the manifest.
							//
							// CC stays '' at level 0/1 - those records have no country code - and
							// that is what lets the cached branch's guard match them, since it
							// compares jsonLoaded.CC with CountryCode_Child and both are ''.
							[txtLoaded.CC, txtLoaded.Id, txtLoaded.Name, txtLoaded.TxtData] =
								[globEl.Element.CountryCode_Child, globEl.Element.Id, globEl.Element.Name_Child, parsedData.data];
							if(parseInt(globEl.Element.AdminLevel_Child) === 2)
								[jsonLoaded.CC, jsonLoaded.Id, jsonLoaded.JsonData, jsonLoaded.Name] = [txtLoaded.CC, txtLoaded.Id, jsonCountry, txtLoaded.Name];
							const indexes = childrenElements.map(el => el.Index);
							// B keeps the level<2 offset that A must not have, and is the
							// only caller that runs the world z-order block and refreshes the
							// pin list. No counter: B counts children PROCESSED, so
							// registerChildren's internal counter drives the bar.
							const planeOffset = + (parseInt(globEl.Element.AdminLevel_Child) < 2);
							addToDocumentFragment(globEl, parsedData.data, indexes,
								item => (planeOffset ? globalJson : jsonCountry)[item],
								i => parsedData.data[indexes[i] - planeOffset]);
							registerChildren(globEl, childrenElements,
								(g, child, i) => parsedData.data[indexes[i] - planeOffset],
								{ loadedList: childrenImported, worldZOrder: true, loadPins: true,
								  guardMissingGeometry: true });
							return;
						})
						.catch(error => console.error(error));
						}

						// Now decide which path to take. loadSplitGeometry fetches the
						// geom/index.json asynchronously, so it is handed this fallback to
						// run itself when the country has no geom/ folder. Countries under
						// 4 MB were never split, so most countries take the fallback.
						loadSplitGeometry(globEl, loadLegacyWholeCountryFile);
						return;
					}
					break;
				default:
					console.log(`${JSON.stringify(element)}`);
			}
			
		}
			
		/**
		 * Hide a path by clearing its `d`.
		 *
		 * MEASURED HOT SPOT. Clicking an already-loaded bottom element (Planet > Europe
		 * > UK > Northern Ireland > Broughderg > Broughderg) blocked for ~17.5 s, and a
		 * Chrome profile put essentially all of it here: the call tree was
		 * `applyEvList -> hidePath -> $(path).attr -> access -> setAttribute`, sampled
		 * thousands of times, with ZERO Layout and ZERO Recalculate Style.
		 *
		 * Two things were wrong, and both are fixed by not using jQuery:
		 *
		 *   1. `$(path).attr('d', '')` allocates a jQuery object and runs the whole
		 *      `attr` access pipeline (get/set dispatch, hooks, camelCase mapping) to
		 *      perform a single `setAttribute`. Over the loops in applyEvList, which
		 *      scan `global` - 21,568 records for GB - that overhead dominates.
		 *
		 *   2. It is IDEMPOTENT. applyEvList hides every sibling and descendant on each
		 *      click, so most of those writes set `d` to `''` when it is ALREADY `''`.
		 *      A read-then-skip guard turns those into a compare.
		 *
		 * Setting the attribute directly is equivalent - `d` is a plain SVG attribute
		 * with no jQuery normalisation involved - and the guard makes the repeated
		 * calls in those loops nearly free.
		 */
		/**
		 * Read an element's `d` without throwing on a missing path.
		 *
		 * WHY THIS EXISTS. The reads in applyEvList's `global.filter(...)` predicates were
		 * `$(el.Path).attr('d')`, and jQuery's rule is that `$(anything)` never throws:
		 * `$(null)` is an EMPTY COLLECTION, so `.attr('d')` on it returns undefined. That
		 * leniency is load-bearing. In the F8 latent case (a bucket with a missing row)
		 * path C reaches addEvListener with a NULL element, and the original code
		 * survived it: `$(null).attr('d')` yielded undefined, `undefined !== ''` was
		 * true, and hidePath's own guard then no-opped. A bare `el.Path.getAttribute`
		 * throws `Cannot read properties of null` instead, which the harness caught as a
		 * regression the moment the reads were converted.
		 *
		 * So the null tolerance is preserved here rather than at each call site. It
		 * returns undefined for a missing element and null for a missing attribute -
		 * both falsy, and the call sites only ever compare against '' - which makes it
		 * exactly equivalent to the jQuery read while doing no allocation.
		 */
		function dAttr(el)
		{
			return (el === undefined || el === null) ? undefined : el.getAttribute('d');
		}

		function hidePath(path)
		{
			if(path === undefined || path === null)
				return;
			if(path.getAttribute('d') === '')
				return;
			path.setAttribute('d', '');
		}

		function showPath(path, value)
		{
			if(path === undefined || path === null)
				return;
			// Written to match the browser, where an element that has never had a `d`
			// reports `null` from getAttribute. A `null` argument would mean "remove the
			// attribute", which is not what any caller here means, so it is ignored
			// rather than silently emptying the path.
			if(value === undefined || value === null)
				return;
			if(path.getAttribute('d') === value)
				return;
			path.setAttribute('d', value);
		}
		
		function addEvListener(element, index)
		{
			let globEl = global.at(-1);
			
			globEl.Path.addEventListener('click', el =>
			{
				function svgPoint(element, x, y)
				{
					var pt = $map.children()[0].createSVGPoint();
					pt.x = x;
					pt.y = y;
					return pt.matrixTransform(element.getScreenCTM().inverse());
				}

				var t = el.target;
				var x = el.clientX;
				var y = el.clientY;
				var target = $map.children()[0];
				var svgP = svgPoint(target, x, y);
				
				//console.log("The Pixel clicked was: " + svgP.x + ", " + svgP.y);
				
				if(loader)
				{
					// A click that lands while the app is loading used to vanish, which reads as
					// "the first click did nothing and I had to click again". Keep the last one and
					// replay it when the load finishes (see hideLoader).
					pendingClick = { target: el.target, clientX: el.clientX, clientY: el.clientY };
					return;
				}
				if(parseInt(globEl.Element.AdminLevel_Child) === 0)
					$('#reset').show();
				$('#span').show();
				let CC = findCountryCode(globEl);
				countryCode = (CC !== '') ? CC : 'undefined';
				if(parseInt(globEl.Element.AdminLevel_Child) <= 1)
				{
					childrenElements = globEl.Element.ChildrenIndexes.split(", ").map(el => globalJson[el]);
					showLoader();
					applyEvList(globEl, globEl.Path);
				}
				else
				{	
					
					if(emptyCountries.find(elem => elem === globEl.Element.CountryCode_Child) === undefined && globEl.Element.CountryCode_Child !== "")
					{
						// The cache record is created at :43 with the field `CC` and filled in at
						// :614 as `CC` — this guard was reading `CountryCode_Child`, which never
						// exists on it, so the test was always false and this whole branch was
						// dead code: every re-entry re-downloaded and re-parsed the country.
						//
						// It is safe to enable now, and this was NOT true before the data fixes:
						// the branch below indexes the country file directly (jsonCountry[el] and
						// data[el], with no offset), which is only correct because level 2+ uses a
						// single index plane. That has been verified exhaustively — 3,156
						// ChildrenIndexes/child pairs and 690,082 records, all exact — and this
						// branch was shown to produce identical paths and geometry to the live
						// branch across all 1,334 parent elements that can reach it.
						if(jsonLoaded.Id !== undefined && String(jsonLoaded.CC) === String(globEl.Element.CountryCode_Child))
						{
							// WHICH PLANE - the world/continent records index the MANIFEST,
							// level 2+ index the country file. This branch originally assumed
							// jsonCountry always, which is empty at level 0/1, so the plane is
							// selected here. See DATA-FORMAT.md section 3.1.
							const isWorldPlane = parseInt(globEl.Element.AdminLevel_Child) < 2;
							const plane = isWorldPlane ? globalJson : jsonCountry;
							if(parseInt(globEl.Element.AdminLevel_Child) === 2)
							{
								global.filter(el => parseInt(el.Element.AdminLevel_Child) < 3
								&& el.Element.Id_Child !== globEl.Element.Id_Child
								&& dAttr(el.Path) !== '').forEach(elem => hidePath(elem.Path))
							}
							// The guard means "this parent's paths are not registered yet", not
							// "this parent's own record is in `loaded`". Testing the parent was
							// wrong: the world's bulk push over the manifest adds EVERY record,
							// continents included, so by the time a continent was clicked its own
							// id was already in `loaded` and the push was skipped - leaving the
							// continent with no paths registered at all. Measured: Europe drew
							// 0 of its 69 countries. Test the children instead.
							const childrenRegistered = childrenElements.length > 0
								&& binarySearchGlobal(global, childrenElements[0].Id) !== -1;
							if(!childrenRegistered)
							{
								// ------------------------------------------------------------------
								// WHY A SET, AND WHY IT IS NOT JUST AN OPTIMISATION
								//
								// This loop used to test membership with a linear scan PER ELEMENT:
								//
								//     if(path !== undefined && global.find(el => el.Element.Id_Child === path.id) === undefined)
								//         global.push(...);
								//
								// `global` is the accumulated hierarchy - 21,568 records for GB - so
								// that is O(plane x global) on EVERY click, and because the push
								// grows `global` inside the loop it is genuinely quadratic: roughly
								// 4.6e8 comparisons for GB. A Chrome profile measured 13.5 s here
								// (75.7% of the click), attributed to the anonymous callback at this
								// forEach, with `applyEvList` itself only 0.5 ms.
								//
								// A Set of the ids already present gives the same answer in O(1) per
								// element. It is built ONCE from the array BEFORE the loop, and the
								// loop then adds each id to it as it pushes - so the set always
								// reflects what is in `global` at that moment, exactly as the linear
								// scan did.
								//
								// The very first version of this fix added only `registered.add()`
								// on push and forgot to seed the set from the existing contents,
								// which would have re-pushed every element already present. The
								// seed below is the part that makes it equivalent.
								// ------------------------------------------------------------------
								const registered = new Set();
								for(let i = 0; i < global.length; i++)
								{
									const cur = global[i];
									if(cur !== null && cur !== undefined && cur.Element !== undefined)
										registered.add(cur.Element.Id_Child);
								}
								// ==============================================================
								// Index pathsAsValues by id rather than scanning it per row - see
								// the long note below. Measured with a temporary probe: the
								// per-row scan was 21,568 x 6,022 ~ 1.3e8 comparisons per click,
								// 16,220 ms; this Map takes 4-8 ms.
								// ==============================================================
								const pathById = new Map();
								for(let i = 0; i < pathsAsValues.length; i++)
								{
									const pp = pathsAsValues[i];
									if(pp !== null && pp !== undefined && pp.id !== undefined)
										pathById.set(pp.id, pp);
								}
								plane.forEach((element, index) => 
								{	
									const path = pathById.get(element.Id_Child);
									if(path !== undefined && !registered.has(path.id))
									{
										global.push({ Element: element, Index: index, Path: path, D: dAttr(path), Parents: undefined, Children: []});
										registered.add(path.id);
									}
								});
								global = global.sort((a,b) =>  a.Element.Id-b.Element.Id);
							}
							childrenElements = (globEl.Element.ChildrenIndexes !== "") ? globEl.Element.ChildrenIndexes.split(", ").map(el => plane[el]) : "";
							if(childrenElements.length > 0)
								showLoader();
							applyEvList(globEl, globEl.Path);
							return 0;
						}
						else
						{
							$.getJSON(`${txt1}${countryCode}/${countryCode}${txt4}`, function($jsonCountry)
							{
								if(parseInt(globEl.Element.AdminLevel_Child) === 2)
								{
									global.filter(el => parseInt(el.Element.AdminLevel_Child) < 3
									&& el.Element.Id_Child !== globEl.Element.Id_Child
									&& dAttr(el.Path) !== '').forEach(elem => hidePath(elem.Path))
								}
								jsonCountry = $jsonCountry;
								
								if(binarySearch(loaded, globEl.Element.Id) === -1)
								{
									// Same quadratic membership test as the cached branch above -
									// a linear `global.find` per element, with `global` growing
									// inside the loop. Set-seeded once, then maintained on push.
									const registered = new Set();
									for(let i = 0; i < global.length; i++)
									{
										const cur = global[i];
										if(cur !== null && cur !== undefined && cur.Element !== undefined)
											registered.add(cur.Element.Id_Child);
									}
									// Same id->path index as the cached branch (see the note
									// there): the per-row linear scan of pathsAsValues was
									// the quadratic half of this loop.
									const pathById = new Map();
									for(let i = 0; i < pathsAsValues.length; i++)
									{
										const pp = pathsAsValues[i];
										if(pp !== null && pp !== undefined && pp.id !== undefined)
											pathById.set(pp.id, pp);
									}
									jsonCountry.forEach((element, index) => 
									{	
										const path = pathById.get(element.Id_Child);
										if(path !== undefined && !registered.has(path.id))
										{
											global.push({ Element: element, Index: index, Path: path, D: dAttr(path), Parents: undefined, Children: []});
											registered.add(path.id);
											global = global.sort((a,b) =>  a.Element.Id-b.Element.Id);
										}
									});
								}
								childrenElements = (globEl.Element.ChildrenIndexes !== "") ? globEl.Element.ChildrenIndexes.split(", ").map(el => jsonCountry[el]) : "";
								if(childrenElements.length > 0)
									showLoader();
								applyEvList(globEl, globEl.Path);
								return 0;
							})
							.always(function()
							{
								span.innerHTML = globEl.Element.Name_Child;
							});
						}
					}
					else
						span.innerHTML = globEl.Element.Name_Child;
				}
				
			});
		}
		
		/**
		 * Stroke WEIGHT scaled to the country being viewed.
		 *
		 * The CSS gives each admin level one fixed `stroke-width` in MAP UNITS, so a value tuned on
		 * Portugal is wrong everywhere else: Portugal's drawn box is about 3,371 units wide, French
		 * Guiana's is roughly 2,500 and San Marino's a few dozen. A dictionary of widths per country
		 * would be 200+ hand entries that go stale whenever a country is re-cut, so the weight is
		 * derived instead: the square root of the view's drawn width relative to Portugal's, clamped
		 * so a bad measurement can only ever nudge the line, never wreck it.
		 *
		 * The CSS class still owns colour, fill and hover; only the width is overridden, inline.
		 * Calibrate with STROKE_REFERENCE_UNITS: at that width the scale is exactly 1 and Portugal
		 * looks precisely as it does today.
		 */
		const STROKE_REFERENCE_UNITS = 56;   // Portugal's drawn box width, measured, map units
		const STROKE_SCALE_MIN = 0.7, STROKE_SCALE_MAX = 1.4;
		let strokeScale = 1;

		function setStrokeScaleFor(globEl)
		{
			strokeScale = 1;
			// Scale by the COUNTRY this view belongs to, not by the view itself. When a country's
			// own children are being drawn, `clicked` is still [planet, continent] and the country
			// is the element being opened, so it is picked from globEl there and from clicked[2]
			// deeper down. Before a country is open (planet, continents) nothing is scaled.
			const level = parseInt(globEl.Element.AdminLevel_Child);
			if(!(level >= 2))
				return;
			const country = level > 2 && clicked.length > 2 ? clicked[2] : globEl;
			const unit = country !== null && country !== undefined && country.Path !== null && country.Path !== undefined ? country : globEl;
			if(unit === undefined || unit === null || unit.Path === undefined || unit.Path === null)
				return;
			let width = 0;
			try { width = unit.Path.getBBox().width; } catch(error) { return; }
			if(!(width > 0))
				return;
			const raw = Math.sqrt(width / STROKE_REFERENCE_UNITS);
			strokeScale = Math.min(STROKE_SCALE_MAX, Math.max(STROKE_SCALE_MIN, raw));
			console.log(`[stroke] ${unit.Element.Name_Child}: view ${width.toFixed(1)} units -> ${strokeScale.toFixed(2)}x (raw ${raw.toFixed(2)})`);
		}

		function applyStrokeScale(path)
		{
			if(Math.abs(strokeScale - 1) < 0.02 || path === null || path === undefined || !path.ownerDocument)
				return;
			try
			{
				const view = path.ownerDocument.defaultView;
				if(view === null)
					return;
				// Read what the class resolved to, so any CSS tuning stays authoritative.
				const base = parseFloat(view.getComputedStyle(path).strokeWidth);
				if(!Number.isFinite(base) || base <= 0)
					return;
				path.style.strokeWidth = (base * strokeScale).toFixed(5);
			}
			catch(error) { /* a stroke weight is cosmetic; never let it break a draw */ }
		}

		/**
		 * Styles a path for an element. Throws a useful message rather than a bare
		 * "Cannot read properties of undefined" if it is handed nothing - this call
		 * site was reporting exactly that with no clue which argument was at fault.
		 */
		function applyStyle(element, path)
		{
			if(element === undefined || element === null || element.AdminLevel_Child === undefined)
				throw new Error(`applyStyle: element is ${element === null ? 'null' : typeof element} `
					+ `(AdminLevel_Child=${element ? element.AdminLevel_Child : 'n/a'}); `
					+ `path is ${path === undefined ? 'undefined' : typeof path}; `
					+ `countryCode=${countryCode}; chain=${clicked.map(c => c.Element.Id_Child).join(' > ')}`);
			if(path === undefined || path === null)
				throw new Error(`applyStyle: path is ${path === null ? 'null' : typeof path} for ${element.Id_Child} (${element.Name_Child})`);
			// A path that exists but has no classList is not an SVGElement - it is a
			// jQuery object, a collection, or something else passed by mistake. Name it
			// rather than letting classList.add fail further down with no context.
			if(path.classList === undefined)
				throw new Error(`applyStyle: path for ${element.Id_Child} (${element.Name_Child}) has no classList`
					+ ` (constructor ${path.constructor ? path.constructor.name : '?'},`
					+ ` isJQuery ${typeof jQuery !== 'undefined' && path instanceof jQuery},`
					+ ` length ${path.length}, tagName ${path.tagName})`
					+ `; countryCode=${countryCode}; chain=${clicked.map(c => c.Element.Id_Child).join(' > ')}`);
			if(parseInt(element.AdminLevel_Child) === 2 && smallC.find(elem => elem === element.CountryCode_Child) !== undefined)
				path.classList.add('style-8');
			else if(parseInt(element.AdminLevel_Child) >= 4)
			{
				switch(countryCode)
				{
					case 'PT':
						diffCCode = false;
						switch(element.AdminLevel_Child)
						{
							case '4':
							case '6':
								path.classList.add('style-4');
								break;
							case '7':
								path.classList.add('style-6');
								break;
							case '8':
								path.classList.add('style-7');
								break;
							case '10':
								path.classList.add('style-8');
								break;
							default:
								path.classList.add('style-8');
						}
						break;
					case 'AD':
					case 'GI':
					case 'LI':
					case 'MC':
					case 'SM':
						diffCCode = false;
						path.classList.add('style-8');
						break;
					case 'FR':
						if(element.CountryCode_Child === 'GF' || element.CountryCode_Parent === 'NC' || diffCCode)
						{
							if(!diffCCode)
								diffCCode = true;
							path.classList.add('style-5');
						}
						else
						{
							diffCCode = false;
							path.classList.add(`style-${element.AdminLevel_Child}`);
						}
						break;
					default:
						diffCCode = false;
						path.classList.add(`style-${element.AdminLevel_Child}`);
				}
			}
			else
			{
				diffCCode = false;
				path.classList.add(`style-${element.AdminLevel_Child}`);
			}
			applyStrokeScale(path);
			return path;
		}
		
		function lerp(start, end, t) {
		  return start * (1 - t) + end * t;
		}

		// One viewBox transition at a time; a fresh zoom cancels the running one, so two
		// animations never fight over the attribute. Never animated for users who asked
		// their system for reduced motion.
		let zoomAnimation = 0;

		function setViewBoxAnimated(svg, target, duration)
		{
			const root = svg.children[0];
			if(PROTO_REDUCED || duration === undefined)
			{
				root.setAttribute('viewBox', target);
				return;
			}
			if(zoomAnimation)
				cancelAnimationFrame(zoomAnimation);
			const to = target.trim().split(/\s+/).map(Number);
			const from = (root.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
			if(from.length !== 4 || !from.every(Number.isFinite) || !to.every(Number.isFinite))
			{
				root.setAttribute('viewBox', target);
				return;
			}
			const start = performance.now();
			// easeInOutQuad: no visible start/stop, which is what a jump is not.
			const ease = p => p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
			const step = now =>
			{
				const p = Math.min((now - start) / duration, 1);
				const k = ease(p);
				root.setAttribute('viewBox', from.map((v, i) => v + (to[i] - v) * k).join(' '));
				zoomAnimation = p < 1 ? requestAnimationFrame(step) : 0;
			};
			zoomAnimation = requestAnimationFrame(step);
		}

		function zoomOnElement(e, svg)
		{
			zooming = true;
			$("#reset" ).prop("disabled", true);
			$("#back" ).prop("disabled", true);
			let boundingRect;
			// A display:none path reports a zero bbox. Zooming to it would set
			// viewBox="0 0 0 0" and leave nothing but the blue background, so an element
			// that cannot be measured keeps the current view (and the buttons usable).
			const unmeasurable = run =>
			{
				let rect = null;
				try { rect = run(); }
				catch (error) { rect = null; }
				if(rect !== null && rect.width > 0 && rect.height > 0)
					return false;
				console.warn(`[zoom] no bbox for ${e.Element === undefined ? e.getAttribute('name') : e.Element.Name_Child}; keeping the view`);
				$("#reset" ).prop("disabled", false);
				$("#back" ).prop("disabled", false);
				zooming = false;
				return true;
			};
			if(e.classList !== undefined && e.classList.length > 0 && e.classList.contains('pin'))
			{
				if(unmeasurable(() => e.getBBox()))
					return;
				boundingRect = e.getBBox();
				$("#reset" ).prop("disabled", false);
				$("#back" ).prop("disabled", false);
				zooming = false;
				// CENTRE the pin. The bbox corner used to be the viewBox origin, so selecting a pin
				// put it in the top-left corner of the screen with the rest of the view to its right
				// and below. 3.33 keeps the zoom level the corner version used; it is now symmetric.
				const pinViewWidth = boundingRect.width * 3.33;
				const pinViewHeight = boundingRect.height * 3.33;
				const pinCentreX = boundingRect.x + boundingRect.width / 2;
				const pinCentreY = boundingRect.y + boundingRect.height / 2;
				let viewBox = `${pinCentreX - pinViewWidth / 2} ${pinCentreY - pinViewHeight / 2} ${pinViewWidth} ${pinViewHeight}`;
				setViewBoxAnimated(svg, viewBox, 300);
			}
			else
			{
				if(unmeasurable(() => e.Path.getBBox()))
					return;
				boundingRect = e.Path.getBBox();
				if(parseInt(e.Element.AdminLevel_Child) > 1)
				{
					$("#reset" ).prop("disabled", false);
					$("#back" ).prop("disabled", false);
					zooming = false;
					let viewBox = `${boundingRect.x*resizeVar} ${boundingRect.y*resizeVar*0.99998375} ${boundingRect.width*1.08*resizeVar} ${boundingRect.height*1.18*resizeVar}`
					setViewBoxAnimated(svg, viewBox, 300);
				}
				else
				{
					setViewBoxAnimated(svg, `0 0 ${mapWidth} ${mapHeight}`, 300);
					$("#reset" ).prop("disabled", false);
					$("#back" ).prop("disabled", false);
					zooming = false;
				}
			}
			
		}

		function resetZoom(svg)
		{
			$(container).text('');
			clicked = [];
			pinClicked = false
			let pinsToHide = loadedPins.filter(el => dAttr(el.Path) !== '');
			pinsToHide.forEach((pinToHide) => 
			{
				$(pinToHide.Path).hide();
				$(pinToHide.Img).hide();
			});
			loadedPins = [];
			// The pin file must be fetched again after a reset, so the GPS click path
			// cannot treat the old completion as still valid.
			pinsLoadedFor.clear();
			$('#back').hide();
			jsonLoaded = {CC: '', Id: undefined, jsonData: undefined, Name: ''};
			txtLoaded = {CC: '', Id: undefined, Name: '', TxtData: undefined};
			// Release the split-path geometry as well. Reset returns to the world view,
			// so nothing loaded here is still on screen.
			loadedBuckets = {};
			let elsToRemove = global.filter(el2 => parseInt(el2.Element.AdminLevel_Child) > 0 && dAttr(el2.Path) !== '');
			elsToRemove.forEach((elToRemove) => { hidePath(elToRemove.Path); });
			if(elsToRemove.length > 0)
			{
				showPath(global[0].Path, global[0].D);
				svg.children[0].setAttribute(`viewBox`, `0 0 ${mapWidth} ${mapHeight}`);
				$('#reset').hide();
				$('#span').hide();
			}
		}
		
		function printStats(msg)
		{
			if(msg)
				console.log(msg);
			console.log("Time:", (end-start || "(Unknown; your browser does not support the Performance API)"), "ms");
		}

		$('#reset').on('click', function()
		{
			hideLoader();
			resetZoom($map[0]);
		});

		/**
		 * Rebuild the "Highlights" menu from the current parish, keeping only pins the
		 * picture filter allows. Called when the hide/show box changes; the menu is
		 * built filtered when a parish is entered as well.
		 */
		function refreshPinHighlightOptions()
		{
			let containerEl = $('#container')[0];
			let sel = containerEl ? containerEl.querySelector('select') : null;
			if(sel === null)
				return;
			sel.options.length = 0;
			let optionAux = document.createElement("option");
			optionAux.value = null;
			optionAux.text = "Please choose an option:";
			sel.appendChild(optionAux);
			orderPins(pinsForCurrentRegion()).filter(pinIsVisible).forEach(pin =>
			{
				let opt = document.createElement("option");
				opt.value = pin.Id;
				opt.text = pin.Name;
				sel.appendChild(opt);
			});
			sel.selectedIndex = 0;
		}

		/** Apply both pin filters to the current parish and rebuild the Highlights menu. */
		/**
		 * Why the parish looks empty.
		 *
		 * The view never depends on the pins: a parish zoom frames the outline, so
		 * unticking a filter cannot re-zoom and does not need to. What an empty parish
		 * lacks is a reason — with "image pins only" on, Campolide zooms in and shows
		 * nothing at all. This says which of the two situations it is.
		 */
		function pinsFilterNote(element)
		{
			// By record, not by drawn path: this is also called on parish entry, before
			// the parish's pins are drawn, and requiring pin.Path made every parish look
			// empty. pinIsVisible() reads the record only.
			const mine = loadedPins.filter(pin => String(pin.Element_Id) === String(element.Id));
			if(mine.length === 0)
				return ' — no pins here yet';
			return mine.some(pin => pinIsVisible(pin)) ? '' : ' — no pins match the filters';
		}

		function applyPinFilters()
		{
			pinClicked = false;
			let current = clicked.at(-1);
			loadedPins.filter(pin => current !== undefined && pin.Element_Id === current.Element.Id).forEach(pin =>
			{
				if(pin.Path === undefined)
					return;
				if(pinIsVisible(pin))
				{
					$(pin.Path).show();
					$(pin.Img).show();
				}
				else
				{
					$(pin.Path).hide();
					$(pin.Img).hide();
				}
			});
			if(current !== undefined)
				span.innerHTML = current.Element.Name_Child + pinsFilterNote(current.Element);
			refreshPinHighlightOptions();
		}

		$('#hide-no-image').prop('checked', hidePinsWithoutImages);
		$('#hide-no-image').on('change', function()
		{
			hidePinsWithoutImages = this.checked;
			try { window.localStorage.setItem(HIDE_NO_IMAGE_KEY, hidePinsWithoutImages ? '1' : '0'); }
			catch (e) { /* storage can be blocked; the toggle still works this session */ }
			// The opposite view cannot be on at the same time.
			if(hidePinsWithoutImages && onlyPinsWithoutImages)
			{
				onlyPinsWithoutImages = false;
				$('#only-no-image').prop('checked', false);
				try { window.localStorage.setItem(ONLY_NO_IMAGE_KEY, '0'); }
				catch (e) { /* storage can be blocked; the toggle still works this session */ }
			}
			applyPinFilters();
		});

		$('#only-no-image').prop('checked', onlyPinsWithoutImages);
		$('#only-no-image').on('change', function()
		{
			onlyPinsWithoutImages = this.checked;
			try { window.localStorage.setItem(ONLY_NO_IMAGE_KEY, onlyPinsWithoutImages ? '1' : '0'); }
			catch (e) { /* storage can be blocked; the toggle still works this session */ }
			if(onlyPinsWithoutImages && hidePinsWithoutImages)
			{
				hidePinsWithoutImages = false;
				$('#hide-no-image').prop('checked', false);
				try { window.localStorage.setItem(HIDE_NO_IMAGE_KEY, '0'); }
				catch (e) { /* storage can be blocked; the toggle still works this session */ }
			}
			applyPinFilters();
		});

		$('#highlights-only').prop('checked', highlightsOnly);
		$('#highlights-only').on('change', function()
		{
			highlightsOnly = this.checked;
			try { window.localStorage.setItem(HIGHLIGHTS_ONLY_KEY, highlightsOnly ? '1' : '0'); }
			catch (e) { /* storage can be blocked; the toggle still works this session */ }
			applyPinFilters();
		});

		/**
		 * GPS marker — the "you are here" dot (c1), and the nearest pin (c2).
		 *
		 * The dot, the accuracy circle and the parish answer all live in the app's own
		 * frame: the SVG's viewBox units, the latitude/longitude → X/Y fit of
		 * gps-frame.js, and the parish outlines the app itself draws. That matters more
		 * than it sounds — OSM's current boundary sits tens of metres away from the
		 * stored outline (benchmark-boundary.mjs), so a fresh download would answer a
		 * different question than the map on screen.
		 *
		 * The answer covers every one of PT's 3,119 level-8 parishes, not just the 31
		 * with pins: a bbox index (AuxFiles/PT/geom/bbox.json, built by
		 * tools/build-country-bbox.mjs) shortlists the candidates, and only the geometry
		 * bucket holding them is fetched. The frame itself was fitted around
		 * Cascais–Sintra and is only extrapolated elsewhere — see the caveat in
		 * gps-frame.js. An unpinned parish needs no special case here: clicking it
		 * takes the app's own no-pins branch, which shows its parent municipality.
		 *
		 * The position never leaves the browser: no request carries it, and the only
		 * network traffic is the parish data (hierarchy, index, bbox index, the
		 * geometry buckets a fix falls in), which is public and cached after the first
		 * Locate.
		 *
		 * The view is moved by dispatching the same clicks a user would make
		 * (world → continent → country → … → parish), not by setting a viewBox: the app
		 * owns the zoom, the pin list, the Highlights menu and Back, and a hand-made
		 * zoom would leave all four behind. Each click is on an SVG path the app already
		 * registered, so the normal handlers do the work.
		 *
		 * Locate works on a secure context only (Pages over https, or 127.0.0.1): that
		 * is a browser rule, not a choice here.
		 */
		const GPS_FOLLOW_KEY = 'mappu.gpsFollow';
		// The parish lookup used to be Portugal-only, because the frame was fitted around
		// Cascais–Sintra. The frame is a linear fit to Web Mercator, so it holds globally
		// (the Polish cities Warsaw, Kraków, Gdańsk, Opole and Ciechocinek all land inside
		// Poland's master outline through lonLatToXY), and what was really missing was a
		// way to ask "which country is this fix in". AuxFiles/geom-countries.json answers
		// that with one box per country; the country's own index and bbox index are then
		// fetched on demand and cached per country.
		// The dot's radius, in viewBox units: ≈ 65 ground metres at this latitude,
		// a quarter of a pin's 0.2575 width, about 4 screen px at parish zoom.
		const GPS_DOT_R = 0.1;
		// The pin record stores the image's top-left corner; the ground point is the
		// teardrop's tip, PIN_TIP_DX/PIN_TIP_DY in gps-frame.js (shared with the tools).
		// How far outside every outline a fix may still be snapped to the nearest
		// parish, in viewBox units: 0.05 ≈ 33 ground metres here. Parish outlines
		// leave slivers between neighbours — measured 16 m between Venteira and
		// Águas Livres at 38.7456, -9.2332 on 2026-11-24, where a fix inside neither
		// answered "no parish contains it" — so the tolerance is about
		// twice the widest gap seen, and well inside the 65 m dot and one pin width.
		const GPS_NEAREST_PARISH = 0.05;

		let gpsFollow = false;
		try { gpsFollow = window.localStorage.getItem(GPS_FOLLOW_KEY) === '1'; }
		catch (e) { /* storage can be blocked; keep the default */ }
		let gpsWatch = null;       // the geolocation watch, once started
		let gpsFix = null;         // the newest { lat, lon, accuracy }
		let gpsMarker = null;      // { group, halo, cone, dot, fade } in the SVG document
		let gpsHeadingLogged;      // last heading written to the console, for the proto test
		let compassHeading = null; // the device compass, when it is running and trusted
		let compassBound = false;
		let gpsNavigating = false; // the click chain is running
		let gpsForceNext = false;  // the next fix should move the view (a Locate press)
		let gpsParishId = '';     // the parish the view was last sent to
		let gpsNearestPin = null;  // the pin #gps-nearest names and opens
		let gpsOpened = false;    // has a fix ever successfully moved the view
		let gpsCountries = null;   // promise of the country boxes (geom-countries.json)
		let gpsFrames = null;      // promise of the per-country frames (geom-frames.json)
		let gpsFrame = null;       // the frame the current fix is placed with, or null for the default
		const gpsParishes = new Map(); // country code -> promise of { cc, byId, index, bboxes }
		let gpsBuckets = new Map(); // "CC/bucket" -> promise of { numericId -> path }

		/**
		 * The status area: one line of text, and an optional second line under it.
		 *
		 * The nearest pin is the second line so a long pin name never pushes the parish
		 * label off the row. Every other caller passes text only, which clears the
		 * second line — otherwise "Locating…" or an error would sit above a stale pin.
		 */
		function gpsStatus(text, nearest)
		{
			$('#gps-status').text(text);
			$('#gps-nearest').text(nearest === undefined || nearest === null ? '' : nearest);
			markNearestPin(nearest);
		}

		/**
		 * The nearest-pin line as a link. It only turns into a
		 * control when gpsNearestText found a pin and a fix produced it, so the status
		 * line stays plain text in every other state. A real button role plus a tab stop
		 * keeps it usable from the keyboard; the aria-live region still announces it.
		 */
		function markNearestPin(nearest)
		{
			const $nearest = $('#gps-nearest');
			const linked = nearest !== undefined && nearest !== null && gpsNearestPin !== null;
			$nearest.toggleClass('pin-link', linked);
			if(linked)
				$nearest.attr({ role: 'button', tabindex: '0', title: `Open ${gpsNearestPin.Name}` });
			else
				$nearest.removeAttr('role tabindex title');
		}

		/** Open the pin named on the status line: same effect as clicking the pin. */
		function openNearestPin()
		{
			if(gpsNearestPin === null || gpsNearestPin.Path === undefined)
				return;
			const pin = gpsNearestPin;
			pinClicked = true;
			focusedPin = pin;
			// A previous highlight (or a filter) can leave this pin hidden, and a hidden
			// path has no bbox to zoom to — showing it first is what keeps the viewBox
			// from collapsing to 0 0 0 0 when the nearest pin changes under the pointer.
			$(pin.Path).show();
			$(pin.Img).show();
			setOtherPinsVisible(pin, false);
			syncPinSelect(pin);
			zoomOnElement(pin.Path, $map[0]);
			span.innerHTML = `Highlight selected: ${pin.Name}`;
		}

		function gpsFollowLabel()
		{
			$('#gps-follow').text(gpsFollow ? 'Follow: on' : 'Follow: off')
				.attr('aria-pressed', gpsFollow ? 'true' : 'false');
		}

		/** Polls an app state the click path only reaches asynchronously. */
		function gpsWaitFor(test, what, timeout)
		{
			const limit = timeout === undefined ? 20000 : timeout;
			return new Promise((resolve, reject) =>
			{
				const started = now();
				function probe()
				{
					let ready = false;
					try { ready = test(); }
					catch (e) { ready = false; }
					if (ready)
					{
						resolve();
						return;
					}
					if (now() - started > limit)
					{
						reject(new Error(`timed out waiting for ${what}`));
						return;
					}
					window.setTimeout(probe, 100);
				}
				probe();
			});
		}

		/**
		 * Resolves when the app is idle: the loader has been hidden *and* the app's own
		 * `loader` flag is false (the click handler checks the flag, not the element),
		 * for a moment, so a click is not dispatched into a load that is still settling.
		 * Some loads only reveal the loader one round trip after the click, hence the
		 * quiet window rather than a poll.
		 */
		function gpsIdle()
		{
			return new Promise(resolve =>
			{
				const started = now();
				let quietSince = null;
				let warned = false;
				function probe()
				{
					if (loader === false && $('#loader').is(':hidden'))
					{
						if (quietSince === null)
							quietSince = now();
						if (now() - quietSince > 300)
						{
							resolve();
							return;
						}
					}
					else
						quietSince = null;
					// A load that never ends must not hang the navigation silently.
					if (!warned && now() - started > 45000)
					{
						warned = true;
						console.warn('[gps] the map has looked busy for 45 s; clicking anyway');
					}
					window.setTimeout(probe, 100);
				}
				probe();
			});
		}

		function gpsPath(id)
		{
			return $map[0].getElementById(id);
		}

		function gpsClickPath(id)
		{
			const path = gpsPath(id);
			if (path === null)
				throw new Error(`no SVG path for ${id}`);
			const view = $map[0].defaultView;
			path.dispatchEvent(new view.MouseEvent('click', { bubbles: true, cancelable: true, view }));
		}

		/**
		 * One step of the normal click path: click, wait for the app to have opened that
		 * element (`clicked` ends with it, which happens on the loader-free and the
		 * loaded branches alike), then waiting for its child to be drawn.
		 *
		 * A step is retried once: a click can be swallowed by a load that was still
		 * settling even after gpsIdle, and the retry is what makes a second Locate on a
		 * cold tab reliable.
		 */
		async function gpsClickStep(id, nextId)
		{
			const attempt = async () =>
			{
				await gpsIdle();
				// The path must exist (it need not be visible: a hidden ancestor is
				// still a click target — the handler, not the paint, does the work).
				await gpsWaitFor(() => gpsPath(id) !== null, `the map to have ${id}`);
				const path = gpsPath(id);
				console.log(`[gps] click ${id}${nextId === undefined ? '' : ' for ' + nextId}`
					+ ` (path ${path === null ? 'missing' : path.getAttribute('d') === '' ? 'hidden' : 'drawn'},`
					+ ` loader=${loader}, clicked=${clicked.length ? clicked.map(el => el.Element.Id_Child).join(' > ') : '-'})`);
				gpsClickPath(id);
				try
				{
					await gpsWaitFor(() => clicked.length > 0
						&& clicked[clicked.length - 1].Element.Id_Child === id,
						`the map to open ${id}`, 15000);
				}
				catch (error)
				{
					console.warn(`[gps] the click on ${id} did not open it; clicked=${clicked.length ? clicked.map(el => el.Element.Id_Child).join(' > ') : '-'}`);
					throw error;
				}
				if (nextId === undefined)
					return;
				await gpsWaitFor(() =>
				{
					const pathNext = gpsPath(nextId);
					return pathNext !== null && (pathNext.getAttribute('d') || '') !== '';
				}, `the map to draw ${nextId}`);
			};
			try { await attempt(); }
			catch (error) { await attempt(); }
		}

		/**
		 * The per-country lat/lon → map frames, from AuxFiles/geom-frames.json.
		 *
		 * Countries were pasted into the master SVG separately, each with its own scale
		 * and offset, so there is no single global frame: the Portugal fit places a Polish
		 * fix 8 km away from Poland's own geometry. The table carries a pin-fitted frame
		 * where one exists and a box-derived one otherwise; anything missing falls back to
		 * the Portugal FRAME.
		 */
		function loadGpsFrames()
		{
			if (gpsFrames === null)
			{
				gpsFrames = fetch(`${txt1}geom-frames.json`).then(response => response.json())
					.then(data => data.frames)
					.catch(error =>
					{
						gpsFrames = null;   // retryable
						throw error;
					});
			}
			return gpsFrames;
		}

		async function gpsFrameFor(cc)
		{
			if (cc === null)
				return null;
			try
			{
				const frames = await loadGpsFrames();
				return frames[cc] || null;
			}
			catch (error)
			{
				// A missing frame table must not cost the fix: the default frame still answers.
				console.warn('[gps] per-country frames unavailable, using the default frame', error);
				return null;
			}
		}

		/**
		 * The country containing a fix, chosen in LAT/LON — no frame involved.
		 *
		 * AuxFiles/geom-countries.json carries each country's geographic box (OSM relation
		 * bounds) beside its map box. Resolving the country from lat/lon avoids a circular
		 * dependency: testing a map box needs a frame, but which frame to use is the very
		 * thing that differs per country — the Portugal fit put Paris inside the Netherlands.
		 *
		 * The smallest containing box wins, so an enclave answers for itself. A country that
		 * wraps the antimeridian reports minlon > maxlon (Russia, the US, Fiji): a longitude
		 * is then inside when it is beyond minlon OR before maxlon.
		 */
		function gpsCountryAt(lon, lat)
		{
			if (gpsCountries === null)
			{
				gpsCountries = fetch(`${txt1}geom-countries.json`).then(response => response.json())
					.then(data => data.countries)
					.catch(error =>
					{
						// Retryable, like the parish index: a failed fetch must not poison the rest.
						gpsCountries = null;
						throw error;
					});
			}
			return gpsCountries.then(countries =>
			{
				let best = null;
				for (const country of countries)
				{
					const box = country.ll;
					if (!box)
						continue;
					if (lat < box[0] || lat > box[2])
						continue;
					const inside = box[1] <= box[3]
						? lon >= box[1] && lon <= box[3]
						: lon >= box[1] || lon <= box[3];
					if (!inside)
						continue;
					const area = (box[2] - box[0]) * Math.abs(box[3] - box[1] > 0 ? box[3] - box[1] : box[3] + 360 - box[1]);
					if (best === null || area < best.area)
						best = { cc: country.cc, index: country.index !== false, name: country.name || country.cc, area };
				}
				return best === null ? null : { cc: best.cc, index: best.index, name: best.name };
			});
		}

		/**
		 * One country's parish index: `<CC>.json` (names and parent chain),
		 * `geom/index.json` (which bucket holds each outline) and `geom/bbox.json`
		 * (one box per level-8 parish), cached per country code.
		 *
		 * The bbox index makes the answer cheap: shortlist by box, then fetch only the
		 * bucket(s) the shortlist falls in. Written by tools/build-country-bbox.mjs —
		 * re-run that after any geometry change, or the boxes will not match the outlines.
		 */
		function loadGpsParishes(cc)
		{
			if (gpsParishes.has(cc))
				return gpsParishes.get(cc);
			const loading = Promise.all([
				fetch(`${txt1}${cc}/${cc}${txt4}`).then(response => response.json()),
				fetch(`${txt1}${cc}/geom/index.json`).then(response => response.json()),
				fetch(`${txt1}${cc}/geom/bbox.json`).then(response => response.json()),
			]).then(([country, index, bbox]) =>
			{
				const byId = new Map(country.map(record => [record.Id_Child, record]));
				console.log(`[gps] ${cc}: ${Object.keys(bbox.parishes).length} level-8 parishes in the bbox index`);
				return { cc, byId, index, bboxes: bbox.parishes };
			}).catch(error =>
			{
				// A failed lookup must be retryable: forget the promise, report once.
				gpsParishes.delete(cc);
				throw error;
			});
			gpsParishes.set(cc, loading);
			return loading;
		}

		/**
		 * One geometry bucket, parsed once: numeric relation id → geometry string.
		 *
		 * Only the buckets a fix falls in are fetched (a bucket is ~128 KB, the whole
		 * country is ~7 MB). The parsed rows are kept: Follow can deliver a fix every
		 * second, and a walk within one municipality must not re-parse its bucket.
		 */
		function gpsBucket(cc, name)
		{
			const key = `${cc}/${name}`;
			if (!gpsBuckets.has(key))
			{
				gpsBuckets.set(key, fetchGeometryText(`${txt1}${cc}/geom/${name}`)
					.then(text =>
					{
						const rows = new Map();
						for (const line of text.split('\n'))
						{
							const cut = line.lastIndexOf(':');
							if (cut > 0)
								rows.set(line.slice(cut + 1).trim(), line.slice(0, cut));
						}
						console.log(`[gps] geometry bucket ${key} (${rows.size} outlines)`);
						return rows;
					})
					.catch(error =>
					{
						// Keep a failed fetch retryable, like the index above.
						gpsBuckets.delete(key);
						throw error;
					}));
			}
			return gpsBuckets.get(key);
		}

		/**
		 * The level-8 parish containing { x, y } in viewBox units, or null.
		 *
		 * The bbox index shortlists in the stored (raw) units — the fix is divided by
		 * the app's scale — then only the buckets those candidates live in are fetched,
		 * and only the candidate outlines are tested. Overlaps resolve to the smaller
		 * bbox, as before.
		 */
		async function gpsParishAt(cc, x, y)
		{
			if (cc === null)
				return null;
			const data = await loadGpsParishes(cc);
			const shortlist = shortlistByBbox(x / resizeVar, y / resizeVar, data.bboxes);
			if (shortlist.length === 0)
				return null;
			const byBucket = new Map();
			for (const number of shortlist)
			{
				const name = data.index.elements[`relation/${number}`];
				if (name === undefined)
					continue;
				if (!byBucket.has(name))
					byBucket.set(name, []);
				byBucket.get(name).push(number);
			}
			const geometryOf = new Map(await Promise.all(
				[...byBucket.keys()].map(async name => [name, await gpsBucket(cc, name)])));
			let found = null;
			for (const [name, numbers] of byBucket)
			{
				const geometry = geometryOf.get(name);
				for (const number of numbers)
				{
					const d = geometry.get(number);
					if (d === undefined)
						continue;
					const rings = ringsOfPath(d, resizeVar);
					if (!pointInRings(x, y, rings))
						continue;
					const record = data.byId.get(`relation/${number}`);
					if (record === undefined)
						continue;
					const box = data.bboxes[number];
					const area = (box[2] - box[0]) * (box[3] - box[1]);
					if (found === null || area < found.area)
						found = { id: `relation/${number}`, name: record.Name_Child, record, rings, area, cc };
				}
			}
			// Neighbouring outlines do not always meet. Measured on 2026-11-24 at
			// 38.7456, -9.2332 (the Venteira / Águas Livres boundary): 1.2 m outside
			// Venteira's edge and 15 m outside Águas Livres', inside neither. Without
			// this, driving across a boundary answers "no parish contains it" and the
			// Highlights list goes empty. Snap to the closest outline, but only within
			// GPS_NEAREST_PARISH so open water and a country's edge still answer null.
			if (found === null)
				found = await gpsNearestParish(x, y, data, cc);
			return found;
		}

		/**
		 * The parish whose outline is closest to a point that no outline contains.
		 *
		 * Only called when the normal lookup failed, so the full bbox scan costs
		 * nothing on the usual path. Distances are point-to-segment: a long straight
		 * rural edge would otherwise be reported as far away as its nearest vertex.
		 */
		async function gpsNearestParish(x, y, data, cc)
		{
			const pad = GPS_NEAREST_PARISH / resizeVar;
			const cs = x / resizeVar, cy = y / resizeVar;
			const near = [];
			for (const number in data.bboxes)
			{
				const box = data.bboxes[number];
				if (cs >= box[0] - pad && cs <= box[2] + pad && cy >= box[1] - pad && cy <= box[3] + pad)
					near.push(number);
			}
			if (near.length === 0)
				return null;
			const byBucket = new Map();
			for (const number of near)
			{
				const name = data.index.elements[`relation/${number}`];
				if (name === undefined)
					continue;
				if (!byBucket.has(name))
					byBucket.set(name, []);
				byBucket.get(name).push(number);
			}
			const geometryOf = new Map(await Promise.all(
				[...byBucket.keys()].map(async name => [name, await gpsBucket(cc, name)])));
			let best = null;
			for (const [name, numbers] of byBucket)
			{
				const geometry = geometryOf.get(name);
				for (const number of numbers)
				{
					const d = geometry.get(number);
					if (d === undefined)
						continue;
					const closest = nearestRingDistance(x, y, ringsOfPath(d, resizeVar));
					if (closest > GPS_NEAREST_PARISH)
						continue;
					const record = data.byId.get(`relation/${number}`);
					if (record === undefined)
						continue;
					if (best === null || closest < best.closest)
						best = {
							id: `relation/${number}`,
							name: record.Name_Child,
							record,
							rings: ringsOfPath(d, resizeVar),
							area: (data.bboxes[number][2] - data.bboxes[number][0]) * (data.bboxes[number][3] - data.bboxes[number][1]),
							closest,
							cc,
						};
				}
			}
			return best;
		}

		/**
		 * Move the view to a parish along the normal click path.
		 *
		 * Only the steps the app does not already have open are clicked, so going to a
		 * sibling parish is one click rather than a trip back to the world. The parish
		 * click needs the country's pins in memory first: its handler lists them
		 * synchronously, and an empty list takes applyEvList's no-pins branch (which is
		 * the desired view for the 3,088 parishes that have no pins, but the wrong one
		 * for a parish whose pins merely have not arrived yet).
		 *
		 * The chain itself (world → continent → country → … → parish) is built by
		 * parishChain in gps-frame.js, where tools/test-gps-frame.mjs can check it: the
		 * first version of it here put the continent before the world and left the
		 * country out, which clicked Europe (a path that only exists after a world
		 * click) and stalled for the whole timeout.
		 */
		async function gpsOpenParish(parish)
		{
			console.log(`[gps] opening ${parish.name}: manifest ${Array.isArray(globalJson) ? globalJson.length : 'not loaded'},`
				+ ` clicked ${clicked.length}, world path ${gpsPath('relation/3') === null ? 'missing' : 'present'}`);
			await gpsWaitFor(() => Array.isArray(globalJson) && globalJson.length > 0, 'the world manifest');
			const data = await loadGpsParishes(parish.cc);
			const chain = parishChain(parish.record, data.byId, globalJson);
			const open = clicked.map(element => element.Element.Id_Child);
			let from = 0;
			while (from < chain.length && chain[from] === open[from])
				from++;
			console.log(`[gps] ${parish.name}: chain ${chain.join(' > ')}, open ${open.length ? open.join(' > ') : '-'}, from ${from}`);

			if (from === chain.length)
			{
				const current = global.find(element => element.Element.Id_Child === parish.id);
				console.log(`[gps] the view is already at ${parish.name}; ${current === undefined ? 'but its path is not registered' : 're-centring'}`);
				if (current !== undefined)
					zoomOnElement(current, $map[0]);
				return;
			}

			// Start the descent from the LAST common element, the way a user would: going
			// from a Faro parish to a Lisbon one means going back to Portugal first, not
			// clicking the Lisbon district from inside Faro. This is a viewBox change only
			// — the state (`clicked`) is untouched and the click below does the real work.
			// The ancestor's outline is shown for the zoom and hidden again, exactly as the
			// Back handler does it, because a hidden path has no bbox to zoom to.
			if (from > 0)
			{
				const ancestor = global.find(element => element.Element.Id_Child === chain[from - 1]);
				if (ancestor !== undefined)
				{
					console.log(`[gps] showing the common ancestor ${chain[from - 1]} before the descent`);
					showPath(ancestor.Path, ancestor.D);
					zoomOnElement(ancestor, $map[0]);
					hidePath(ancestor.Path);
				}
			}

			for (let i = from; i < chain.length; i++)
			{
				const id = chain[i];
				const next = chain[i + 1];
				if (next === undefined)
				{
					await gpsWaitFor(
						() => pinsLoadedFor.has(parish.cc),
						`the pins of ${parish.cc}`);
					await gpsWaitFor(() =>
					{
						const path = gpsPath(id);
						return path !== null && (path.getAttribute('d') || '') !== '';
					}, `the outline of ${parish.name}`);
				}
				await gpsClickStep(id, next);
				if (next === undefined)
					return;
			}
		}

		/**
		 * Point the cone at the direction the user faces.
		 *
		 * The compass wins over the travel direction the GPS fix carried, because it
		 * works while standing still — which is the whole point of the indicator. With
		 * neither available the cone is hidden rather than guessed.
		 */
		function gpsOrientCone()
		{
			if(gpsMarker === null)
				return;
			const { cone, dot } = gpsMarker;
			const heading = compassHeading !== null ? compassHeading : gpsMarker.travelHeading;
			const x = Number(dot.getAttribute('cx')), y = Number(dot.getAttribute('cy'));
			if(heading === null || heading === undefined || !Number.isFinite(heading) || !Number.isFinite(x))
			{
				cone.setAttribute('display', 'none');
				return;
			}
			const reach = 0.36, spread = 0.145;
			cone.setAttribute('display', 'inline');
			cone.setAttribute('transform', `translate(${x} ${y}) rotate(${heading})`);
			cone.querySelectorAll('path').forEach(layer =>
			{
				const part = Number(layer.getAttribute('data-part'));
				const r = reach * part, w = spread * part;
				layer.setAttribute('d', `M 0,0 L ${-w},${-r * 0.86} Q 0,${-r * 1.12} ${w},${-r * 0.86} Z`);
			});
			if(gpsHeadingLogged === null || Math.abs(heading - gpsHeadingLogged) >= 10)
			{
				console.log(`[gps] heading ${heading.toFixed(0)} deg${compassHeading !== null ? ' (compass)' : ''}`);
				gpsHeadingLogged = heading;
			}
		}

		/**
		 * The compass bearing of the top of the phone, from the full device orientation.
		 *
		 * `alpha` alone is NOT a heading: it is the rotation about the device's own z axis, so it
		 * swings as soon as the phone is tilted. Reading alpha alone is why the cone went haywire
		 * when the phone was leaned forward or backward. Projecting the device frame onto the
		 * horizontal plane (the standard deviceorientation compass) keeps the bearing steady under
		 * tilt, as Google Maps does.
		 *
		 * A phone lying flat has no defined bearing - this returns null there, and the cone falls
		 * back to the direction of travel, exactly as it did before the compass existed.
		 */
		function absoluteCompassHeading(alpha, beta, gamma)
		{
			const deg = Math.PI / 180;
			const b = beta * deg, g = gamma * deg, a = alpha * deg;
			const cX = Math.cos(b), cY = Math.cos(g), cZ = Math.cos(a);
			const sX = Math.sin(b), sY = Math.sin(g), sZ = Math.sin(a);
			// Device axes projected onto the screen plane. Vx/Vy are the components of the
			// device's back-to-front axis seen from above.
			const Vx = -cZ * sY - sZ * sX * cY;
			const Vy = -sZ * sY + cZ * sX * cY;
			if(Math.abs(Vx) < 1e-9 && Math.abs(Vy) < 1e-9)
				return null;                   // flat on a table: no bearing to show
			let heading = Math.atan(Vx / Vy);
			if(Vy < 0)
				heading += Math.PI;
			if(heading < 0)
				heading += 2 * Math.PI;
			// The phone's own rotation (portrait / landscape) turns the screen, so the bearing
			// reported above is the long edge's - correct it to the top of the screen.
			const screenAngle = Number(screen && screen.orientation && screen.orientation.angle) || 0;
			return ((heading / deg) + screenAngle + 360) % 360;
		}

		/**
		 * Bind the device compass, so the cone shows which way the phone points without
		 * the user having to move. iOS needs a user gesture to grant it, so this is
		 * called from the Locate press.
		 */
		function gpsBindCompass()
		{
			if(compassBound || typeof window.DeviceOrientationEvent === 'undefined')
			{
				compassBound = true;
				return;
			}
			compassBound = true;
			const read = event =>
			{
				let degrees = null;
				// iOS: absolute compass heading, valid while standing still.
				if(Number.isFinite(event.webkitCompassHeading))
					degrees = event.webkitCompassHeading;
				else if(event.absolute === true && Number.isFinite(event.alpha) && Number.isFinite(event.beta) && Number.isFinite(event.gamma))
					degrees = absoluteCompassHeading(event.alpha, event.beta, event.gamma);
				if(degrees === null)
					return;
				const next = ((degrees % 360) + 360) % 360;
				// Only skip a re-draw when the change is too small to see. This was 1 degree, which
				// made the cone feel rigid next to Google Maps; 0.5 follows a slow turn without
				// letting compass noise make the arrow twitch.
				if(compassHeading !== null && Math.abs(next - compassHeading) < 0.5)
					return;
				compassHeading = next;
				gpsOrientCone();
			};
			window.addEventListener('deviceorientationabsolute', read, true);
			window.addEventListener('deviceorientation', read, true);
			console.log('[gps] compass listening');
		}

		async function gpsRequestCompass()
		{
			const events = window.DeviceOrientationEvent;
			if(events && typeof events.requestPermission === 'function')
			{
				try
				{
					const granted = await events.requestPermission();
					console.log(`[gps] compass permission ${granted}`);
					if(granted !== 'granted')
						return;
				}
				catch (error)
				{
					console.log('[gps] compass permission refused', error && error.message);
					return;
				}
			}
			gpsBindCompass();
		}

		/** Draw or move the marker, on top of whatever the map has drawn so far. */
		function gpsDrawMarker(fix)
		{
			if (gpsMarker === null)
			{
				const doc = $map[0];
				const ns = 'http://www.w3.org/2000/svg';
				const group = doc.createElementNS(ns, 'g');
				group.setAttribute('id', 'gps-marker');
				group.setAttribute('pointer-events', 'none');
				// Accuracy ring, NOT a filled disc. The filled halo rendered as a huge BLACK
				// disc on the phone even though its attributes were right (verified in the
				// DOM: fill rgb(26,115,232) at 0.15). The map's classes set fill/fill-opacity
				// in CSS, and CSS beats presentation attributes — so anything this marker
				// relies on must be inline styles, and a ring has no fill to be repainted.
				const halo = doc.createElementNS(ns, 'circle');
				halo.style.fill = 'rgba(26, 115, 232, 0.12)';
				halo.style.stroke = 'none';
				const dot = doc.createElementNS(ns, 'circle');
				dot.style.fill = '#1a73e8';
				dot.style.stroke = '#ffffff';
				dot.style.strokeWidth = '0.02';
				// The direction of travel: a soft wedge behind the dot, the cue a phone map
				// gives. NO gradient: an unresolvable url(#...) fill paints BLACK in Chrome,
				// which is what the first version did. Stacking translucent wedges of
				// decreasing length fades outward without any paint server, and cannot fail.
				const cone = doc.createElementNS(ns, 'g');
				cone.setAttribute('id', 'gps-heading');
				cone.setAttribute('display', 'none');
				// Six even steps rather than three: at three the layer edges were visible as
				// bands next to Google's continuous fade. Opacity falls 0.22 -> 0.03 so the
				// stack is strongest at the dot and all but gone at the tip.
				[[0.46, 0.22], [0.57, 0.18], [0.68, 0.14], [0.79, 0.10], [0.90, 0.06], [1, 0.03]]
					.forEach(([part, opacity]) =>
				{
					const layer = doc.createElementNS(ns, 'path');
					layer.style.fill = '#1a73e8';
					layer.style.fillOpacity = String(opacity);
					// Earth.css has a bare `path { stroke: black; pointer-events: all }`.
					// CSS beats presentation attributes, so these wedges were stroked BLACK
					// at the default width of 1 viewBox unit (~655 m) - the black blob - and
					// they also swallowed clicks meant for the pins underneath. Both are
					// inline styles because only those win over that rule.
					layer.style.stroke = 'none';
					layer.style.pointerEvents = 'none';
					layer.setAttribute('data-part', String(part));
					cone.appendChild(layer);
				});
				group.appendChild(halo);
				group.appendChild(cone);
				group.appendChild(dot);
				htmlPaths.appendChild(group);
				gpsMarker = { group, halo, dot, cone };
			}
			const { x, y } = lonLatToXY(fix.lon, fix.lat, gpsFrame || undefined);
			// A circle smaller than the dot could not be read; below that the accuracy
			// is simply "the dot", which is what a map dot means at this zoom anyway.
			const haloR = Math.max(GPS_DOT_R, accuracyRadius(fix.accuracy, fix.lat));
			const { dot, halo, group } = gpsMarker;
			if(gpsHeadingLogged === undefined) gpsHeadingLogged = null;
			dot.setAttribute('cx', x);
			dot.setAttribute('cy', y);
			dot.setAttribute('r', GPS_DOT_R);
			halo.setAttribute('cx', x);
			halo.setAttribute('cy', y);
			halo.setAttribute('r', haloR);
			// The travel direction the fix carried; the compass, when it is running, wins.
			gpsMarker.travelHeading = Number.isFinite(fix.heading) ? ((fix.heading % 360) + 360) % 360 : null;
			if(PROTO_COMPASS !== null && compassHeading === null)
				compassHeading = ((PROTO_COMPASS % 360) + 360) % 360;
			gpsOrientCone();
			htmlPaths.appendChild(group);
			return { x, y };
		}

		/**
		 * Keep the marker above whatever the map drew after it.
		 *
		 * The dot is appended before the click chain runs, so it appears as soon as a
		 * fix arrives. But gpsOpenParish then appends the parish outlines (and, on a
		 * pinned parish, its pins) after it, and an opaque parish fill paints over the
		 * dot: the first Locate showed nothing until a second fix re-appended the marker
		 * (Follow, or a watch update on returning to the tab). Raising it once the
		 * chain has finished is what makes the dot show on the first press.
		 *
		 * The last-child check keeps a fix in the same parish from reparenting the node
		 * on every watch update.
		 */
		function gpsRaiseMarker()
		{
			if (gpsMarker !== null && htmlPaths.lastElementChild !== gpsMarker.group)
				htmlPaths.appendChild(gpsMarker.group);
		}

		/**
		 * The nearest pin of the parish on screen, as the two parts of the status area.
		 *
		 * Returns `{ label, name }`, or null when there is nothing to name. The label
		 * ("nearest pin:") stays on the parish's line and the pin goes on its own line
		 * below it — see gpsStatus — because a long name and a long label on one line
		 * push each other off the row on a phone.
		 *
		 * It walks the pins the filters allow, which is the pairing worth having: with
		 * "only pins without pictures" on, the answer is the nearest place still to
		 * be photographed. No pin is highlighted — the filters own visibility, and a
		 * highlight would undo the view the user chose.
		 */
		function gpsNearestText(fix, parish)
		{
			const current = clicked.length > 0 ? clicked[clicked.length - 1] : undefined;
			if (current === undefined || String(current.Element.Id) !== parish.id.slice('relation/'.length))
			{
				gpsNearestPin = null;
				return null;
			}
			const here = lonLatToXY(fix.lon, fix.lat, gpsFrame || undefined);
			let best = null, bestMetres = Infinity;
			for (const pin of pinsForCurrentRegion().filter(pinIsVisible))
			{
				const tip = { x: Number(pin.X) + PIN_TIP_DX, y: Number(pin.Y) + PIN_TIP_DY };
				const metres = mapDistanceMetres(here, tip, fix.lat);
				if (metres < bestMetres)
				{
					bestMetres = metres;
					best = pin;
				}
			}
			if (best === null)
			{
				gpsNearestPin = null;
				return null;
			}
			gpsNearestPin = best;
			const label = onlyPinsWithoutImages ? 'nearest pin without a picture' : 'nearest pin';
			const distance = bestMetres < 10 ? 'under 10 m' : `${Math.round(bestMetres)} m`;
			return { label, name: `${best.Name} (${distance})` };
		}

		/**
		 * Act on a fix: draw the dot, answer which parish it is in, and move the view
		 * there on the first Locate, on every Locate press, and on a parish change while
		 * Follow is on.
		 */
		async function gpsApplyFix(fix)
		{
			gpsFix = fix;
			gpsDrawMarker(fix);
			const force = gpsForceNext;
			gpsForceNext = false;
			gpsStatus('You are here — matching against the parish outlines…');
			let parish = null;
			let at = null;
			let country = null;
			try
			{
				// Which country first, in lat/lon (frames are per-country, so they cannot be
				// used before the country is known). Then place the fix with that country's OWN
				// frame, which is the one its geometry was drawn in.
				country = await gpsCountryAt(fix.lon, fix.lat);
				if (country === null)
					console.log('[gps] the fix is outside every country outline');
				gpsFrame = await gpsFrameFor(country === null ? null : country.cc);
				at = lonLatToXY(fix.lon, fix.lat, gpsFrame || undefined);
				gpsDrawMarker(fix);   // reposition with the country frame, now that it is known
				// A country with no split geometry has no parish index: skip the lookup entirely
				// rather than requesting files that are not there (the 404 surfaced as a JSON error).
				parish = country === null || country.index === false
					? null
					: await gpsParishAt(country.cc, at.x, at.y);
			}
			catch (error)
			{
				console.error('[gps] parish lookup failed', error);
				gpsStatus('You are here, but the parish outlines could not be loaded.');
				return;
			}
			// Say WHERE the fix landed and how precise it is. A null answer means the fix
			// was outside every country outline (open water), or inside one whose parish
			// outlines do not contain it and whose nearest outline is beyond the snap
			// tolerance. The numbers are the only way to tell those apart.
			const where = `${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)} ±${Math.round(fix.accuracy)} m`;
			if (parish === null)
			{
				// Not resetting gpsParishId here on purpose: this is "outside the
				// parishes", not "no navigation happened yet". Resetting it made the view
				// jump to the next parish entered even with Follow off — e.g. driving out
				// of the area and back in.
				console.log(`[gps] fix ${where} -> map ${at.x.toFixed(1)},${at.y.toFixed(1)}: no level-8 parish`);
				if (country !== null && country.index === false)
					gpsStatus(`You are here (${where}) — no parish index for ${country.name} yet.`);
				else
					gpsStatus(`You are here (${where}) — no parish contains it.`);
				return;
			}
			// One line per parish change, not per fix: a watch can deliver fixes every
			// second, and this is the line that makes a phone test readable.
			if (parish.id !== gpsParishId)
				console.log(`[gps] fix ${where} -> ${parish.name}`);
			// Name the parish the moment it is known, before the click chain runs: the
			// chain can take a second or two (the first one also loads the plane), and
			// the name is the answer that was asked for. The nearest pin is appended
			// once the view has actually moved.
			gpsStatus(parish.name);
			if (gpsNavigating)
				return;
			// A Locate press always opens the view; before the first successful one, a fix
			// opens it too (the press may have found nothing at the time); after that only
			// Follow does, so a walk through three parishes does not yank the map away.
			const shouldOpen = force === true
				|| (parish.id !== gpsParishId && (!gpsOpened || gpsFollow));
			if (shouldOpen)
			{
				gpsNavigating = true;
				try
				{
					await gpsOpenParish(parish);
					gpsParishId = parish.id;
					gpsOpened = true;
				}
				catch (error)
				{
					console.error('[gps] could not open', parish.name, error);
					gpsStatus(`${parish.name} found, but the map could not be opened — press Locate again.`);
					return;
				}
				finally
				{
					gpsNavigating = false;
					gpsRaiseMarker();
				}
			}
			// The click chain can take seconds on a first open, and newer fixes kept
			// arriving while it ran (each one updated the dot and then returned at the
			// gpsNavigating guard above). Use the latest fix, not the one that started
			// the chain, or the nearest pin can name a place already passed.
			const nearest = gpsNearestText(gpsFix ?? fix, parish);
			gpsStatus(nearest === null ? parish.name : `${parish.name} · ${nearest.label}:`,
				nearest === null ? '' : nearest.name);
		}

		function gpsWatchFailed(error)
		{
			const reasons = { 1: 'permission denied', 2: 'position unavailable', 3: 'timed out' };
			gpsStatus(`Location unavailable: ${reasons[error.code] || error.message || 'unknown error'}`);
			console.warn('[gps]', error);
			// Only a denied permission is permanent. A timeout or an "unavailable" is
			// often transient (the provider was restarting, e.g. after a location
			// override), and a later fix from the same watch is worth keeping: press
			// Locate again to restart it and ask for a fresh reading.
			if (gpsWatch !== null && error.code === 1)
			{
				navigator.geolocation.clearWatch(gpsWatch);
				gpsWatch = null;
			}
		}

		function gpsOnPosition(position)
		{
			gpsApplyFix({
				lat: position.coords.latitude,
				lon: position.coords.longitude,
				accuracy: position.coords.accuracy,
				// Browsers report the direction of travel here and set it to null when
				// they cannot tell — standing still, or no compass. Safari also exposes an
				// absolute compass heading under a non-standard name, which is the only
				// one that works while stationary, so use it when present.
				heading: Number.isFinite(position.coords.heading) ? position.coords.heading
					: Number.isFinite(position.coords.webkitCompassHeading) ? position.coords.webkitCompassHeading
					: null,
				speed: Number.isFinite(position.coords.speed) ? position.coords.speed : null,
			});
		}

		$('#locate').on('click', function()
		{
			if (navigator.geolocation === undefined)
			{
				gpsStatus('This browser has no geolocation.');
				return;
			}
			// A press is the gesture iOS wants before it hands over the compass. Fire and
			// forget: geolocation must not wait on a permission prompt.
			gpsRequestCompass();
			// Browsers expose navigator.geolocation on a plain-http page and then deny
			// every request, which reads as "permission denied" when the real answer is
			// "this page is not a secure context". Say the useful thing instead.
			if (window.isSecureContext === false)
			{
				gpsStatus('Location needs a secure page: https, or localhost / 127.0.0.1. This address is plain http.');
				return;
			}
			// Locate means "where am I now", so restart the watch: maximumAge 0 asks for
			// a fresh reading, which also picks up a DevTools location override that
			// changed while the old watch was quiet. One request, not two: running
			// getCurrentPosition alongside the watch made the two race, and a transient
			// POSITION_UNAVAILABLE on either one reported "Location unavailable" while
			// the other had just delivered a perfectly good fix.
			gpsForceNext = true;
			if (gpsWatch !== null)
				navigator.geolocation.clearWatch(gpsWatch);
			gpsStatus('Locating…');
			gpsWatch = navigator.geolocation.watchPosition(gpsOnPosition, gpsWatchFailed,
				{ enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
		});

		$('#gps-follow').on('click', function()
		{
			gpsFollow = !gpsFollow;
			gpsFollowLabel();
			try { window.localStorage.setItem(GPS_FOLLOW_KEY, gpsFollow ? '1' : '0'); }
			catch (e) { /* storage can be blocked; the toggle still works this session */ }
			if (gpsFollow && gpsFix !== null && !gpsNavigating)
				gpsApplyFix(gpsFix);
		});

		gpsFollowLabel();
		if (navigator.geolocation === undefined)
			$('#locate, #gps-follow').prop('disabled', true)
				.attr('title', 'This browser has no geolocation');
		else if (window.isSecureContext === false)
			$('#locate').attr('title', 'Location needs https or localhost — this page is plain http');

		// The nearest-pin line opens that pin, with mouse or keyboard.
		$('#gps-nearest').on('click', openNearestPin);
		$('#gps-nearest').on('keydown', function(e)
		{
			if(e.key === 'Enter' || e.key === ' ')
			{
				e.preventDefault();
				openNearestPin();
			}
		});

		// Test hook (?proto=1&fix=lat,lon[&fix2=lat,lon]): feed synthetic fixes through
		// the same path as the Locate button, so the chain is testable on a desktop with
		// no geolocation. Never runs without ?proto=1.
		if(PROTO_FIX !== null)
		{
			console.log(`[proto] synthetic fix ${PROTO_FIX.lat}, ${PROTO_FIX.lon}`);
			setTimeout(() => gpsApplyFix({ ...PROTO_FIX, accuracy: PROTO_ACCURACY === null ? 20 : PROTO_ACCURACY }), 600);
			if(PROTO_FIX2 !== null)
			{
				// A Locate press forces the view; the second fix does the same, after the
				// first chain has had time to settle.
				console.log(`[proto] second synthetic fix ${PROTO_FIX2.lat}, ${PROTO_FIX2.lon} in ${Math.round(PROTO_FIX2_DELAY / 1000)} s`);
				setTimeout(() =>
				{
					gpsForceNext = true;
					gpsApplyFix({ ...PROTO_FIX2, accuracy: 20 });
				}, PROTO_FIX2_DELAY);
			}
		}


		$('#back').on('click', function()
		{
			// A focused pin is itself a zoom, so Back has to undo it first: it returns to
			// the parish the pin belongs to, not to the municipality above it. Without
			// this, pin → Back skipped the parish entirely and landed on the county.
			if(pinClicked && focusedPin !== null)
			{
				setOtherPinsVisible(focusedPin, true);
				pinClicked = false;
				focusedPin = null;
				const sel = $(document).find('select')[0];
				if(sel !== undefined)
					sel.selectedIndex = 0;
				const glob = clicked.at(-1);
				if(glob !== undefined)
				{
					// Back is returning TO this parish, so its outline must stay drawn.
					// showPath is there because zoomOnElement needs a measurable bbox; the
					// hidePath that used to follow it emptied the parish's `d`, and an empty
					// path draws nothing and catches no clicks - the parish disappeared,
					// leaving the page background showing through and the area unpickable.
					// The parent branch below does show-then-hide because it leaves that
					// level and its children take over; this branch does not.
					showPath(glob.Path, glob.D);
					zoomOnElement(glob, a.target.contentDocument);
					span.innerHTML = glob.Element.Name_Child + pinsFilterNote(glob.Element);
				}
				return;
			}
			if(clicked.length > 1)
			{
				let glob = clicked.at(-1);
				$(container).text('');
				pinClicked = false
				let pinsToHide = loadedPins.filter(el => el.Element_Id === glob.Element.Id && dAttr(el.Path) !== '');
				pinsToHide.forEach((pinToHide) => 
				{
					$(pinToHide.Path).hide();
					$(pinToHide.Img).hide();
				});
				glob.Children.forEach((child, index) => { hidePath(child.Path); });
				let par = clicked.at(-2);
				par.Children.forEach((child) =>
				{
					showPath(child.Path, child.D);
				});
				if(par.Parents !== undefined && parseInt(par.Element.AdminLevel_Child) !== 2)
				{
					par.Parents.forEach((pt2) =>
					{
						pt2.Children.forEach((child2) =>
						{
							showPath(child2.Path, child2.D)
						});
					});
				}
				if(parseInt(glob.Element.AdminLevel_Child) > 1)
				{
					showPath(par.Path, par.D);
					zoomOnElement(par, a.target.contentDocument);
					// Mirror the click rule: a parent that carries pins keeps its fill, or the pins
					// it is about to draw would stand on bare background. Without pins it is cleared
					// as before, because its children take over the view.
					const parPins = pinsForCurrentRegion(par.Element);
					if(parPins.length === 0)
						hidePath(par.Path);
					span.innerHTML = par.Element.Name_Child + pinsFilterNote(par.Element);
					if(parPins.length > 0)
						showRegionPins(par, a.target.contentDocument);
				}
				else
				{
					$map[0].children[0].setAttribute(`viewBox`, `0 0 ${mapWidth} ${mapHeight}`);
					span.innerHTML = glob.Parents[0].Element.Name_Child;
				}
				clicked.splice(clicked.indexOf(glob), 1);
			}
			else
			{
				resetZoom($map[0]);
			}
		});
		
		/**
		 * Load the geometry for the children of globEl, using the split files in
		 * AuxFiles/<CC>/geom/ when they exist. Returns true if it took over the load.
		 *
		 * WHY THIS EXISTS
		 * ---------------
		 * The map used to download and parse ONE file per country containing every
		 * element at every admin level — 66.64 MB for Brazil, whatever the user was
		 * looking at. Every element is drawn exactly once, so the file never needed
		 * duplicating, only splitting. tools/build-geometry.mjs packs each element's
		 * geometry into ~128 KB files plus an index saying which file holds which
		 * element, so a click now fetches only what it is about to draw: Brazil's
		 * first view is 2.19 MB instead of 66.64 MB, and drilling deeper is about
		 * 14 KB per click rather than another whole-country download.
		 *
		 * KEYED BY RELATION ID
		 * --------------------
		 * The split files are keyed by id, so this path does no ChildrenIndexes
		 * position arithmetic at all — the fragility described in DATA-FORMAT.md
		 * section 3 simply does not apply to it. The geometry itself is byte-identical
		 * to the original; only the fetch pattern differs.
		 *
		 * Countries under 4 MB were not split, so this returns false for them and the
		 * caller falls through to the original single-file path, unchanged.
		 *
		 * The return value is synchronous on purpose: the decision "is this country
		 * split?" is settled by whether geom/index.json exists, and the caller needs
		 * that answer immediately to know which path to take.
		 */
		function loadSplitGeometry(globEl, loadFallback)
		{
			if(parseInt(globEl.Element.AdminLevel_Child) < 2)
			{
				loadFallback();
				return;
			}
			if(countryCode === '' || countryCode === 'undefined')
			{
				loadFallback();
				return;
			}

			// Which records are the children being drawn, and where their geometry
			// comes from, DEPENDS ON THE LEVEL — this is the trap that DATA-FORMAT.md
			// section 3 documents:
			//
			//   level 1 (a continent): ChildrenIndexes index the MANIFEST, and the
			//     geometry (each country's outline) is in Continents+Countries.txt
			//   level 2+ (a country):  ChildrenIndexes index the COUNTRY FILE — for
			//     Brasil they are 6990, 7499, ... against a 225-record manifest — and
			//     the geometry is in the country's own files
			//
			// childrenElements as built by the caller is correct only for level 1.
			// See Earth.js:761, which resolves level-2 children against jsonCountry.
			// Resolving them here is what makes the split path work for a country
			// click; using childrenElements directly yields undefined entries.
			let childrenToDraw = childrenElements;
			if(parseInt(globEl.Element.AdminLevel_Child) >= 2)
			{
				// Keyed by relation id, so the plane does not matter at all.
				const byId = {};
				for(let i = 0; i < jsonCountry.length; i++)
					byId[jsonCountry[i].Id_Child] = jsonCountry[i];
				childrenToDraw = (globEl.Element.Children || '').split(', ')
					.map(id => byId[id])
					.filter(el => el !== undefined);

				// Keep the whole country hierarchy addressable for findCountryCode, which
				// otherwise has to walk `global` - and `global` only ever holds elements
				// that have been drawn. An intermediate level that was skipped is absent
				// from it, which broke the walk and threw at findCountryCode's recursion.
				countryElementById = byId;
			}

			// Buckets already parsed, per country. This is the cache for the split
			// path, and it is keyed by country so switching countries can never mix
			// data. Each bucket is fetched at most once per country for the whole
			// session, so going back and re-entering costs nothing.
			if(loadedBuckets[countryCode] === undefined)
				loadedBuckets[countryCode] = { files: {}, geom: {}, index: undefined };
			const cache = loadedBuckets[countryCode];

			// The index itself is worth caching too: it is 0.9-2.1 MB for a large
			// country, and without this every re-entry re-downloaded it.
			//
			// "No geom folder" is cached as `false` for the same reason. 165 of the
			// 214 countries were never split, because they are under 4 MB, so most
			// loads used to begin by requesting a file that does not exist. The 404
			// was handled - it is how "not split" is detected - but it is a wasted
			// round trip and it fills the console with red. Remembering the answer
			// means each country asks at most once per session.
			if(cache.index === false)
			{
				loadFallback();
				return;
			}

			const indexPromise = (cache.index !== undefined)
				? Promise.resolve(cache.index)
				: fetch(`${txt1}${countryCode}/geom/index.json`)
					.then(response => response.ok ? response.json() : false);

			indexPromise
			.then(index =>
			{
				if(index === null || index === undefined || index === false || index.elements === undefined)
				{
					cache.index = false;
					loadFallback();
					return;
				}
				cache.index = index;

				// Only the buckets not already in memory, each fetched at most once.
				const files = [...new Set(
					childrenToDraw.map(el => index.elements[el.Id_Child]).filter(name => name !== undefined)
				)].filter(name => cache.files[name] === undefined);

				return Promise.all(files.map(name =>
					fetchGeometryText(`${txt1}${countryCode}/geom/${name}`)
				))
				.then(texts =>
				{
					for(let i = 0; i < files.length; i++)
					{
						cache.files[files[i]] = true;
						const bucketLines = texts[i].split('\n');
						for(let k = 0; k < bucketLines.length; k++)
						{
							if(bucketLines[k] === '')
								continue;
							const cut = bucketLines[k].lastIndexOf(':');
							if(cut <= 0)
								continue;
							// Stored form is "<geometry>:<numeric id>"; the lookups below use
							// Id_Child, which is "relation/<numeric id>". Normalise to the
							// Id_Child form so both halves agree.
							const rawId = bucketLines[k].slice(cut + 1).trim();
							const key = rawId.startsWith('relation/') ? rawId : 'relation/' + rawId;
							cache.geom[key] = bucketLines[k].slice(0, cut);
						}
					}
					renderChildrenFromGeometry(globEl, childrenToDraw, id => cache.geom[id]);
				});
			})
			.catch(error => { console.error(error); loadFallback(); });
		}

		/**
		 * The shared tail once the geometry for the children is in hand: create the
		 * paths, register them, and update the UI. Mirrors the legacy path exactly,
		 * but looks geometry up by relation id rather than array position.
		 */
		function renderChildrenFromGeometry(globEl, childrenToDraw, geometryOf)
		{
			start = now();
			const fragment = document.createDocumentFragment();

			for(let i = 0; i < childrenToDraw.length; i++)
			{
				const foundChild = childrenToDraw[i];
				if(foundChild === undefined)
				{
					console.warn(`renderChildrenFromGeometry: childrenToDraw[${i}] is undefined`
						+ ` (length ${childrenToDraw.length}, AdminLevel ${globEl.Element.AdminLevel_Child},`
						+ ` Children="${globEl.Element.Children}")`);
					continue;
				}
				const d = geometryOf(foundChild.Id_Child);
				if(d === undefined)
					continue;

				if(binarySearch(loaded, foundChild.Id) !== -1)
					continue;
				const newPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
				newPath.setAttributeNS(null, "d", d);
				newPath.setAttributeNS(null, "id", foundChild.Id_Child);
				newPath.setAttributeNS(null, "transform", `scale(${resizeVar}, ${resizeVar})`);
				applyStyle(foundChild, newPath);
				fragment.appendChild(newPath);
			}
			htmlPaths.append(fragment);
			htmlPaths.appendChild(pinLayer);
			end = now();
			printStats(`Finished creating Paths for ${globEl.Element.Name_Child}!`);

			// This path does not rebuild a full country row set, so the position-based
			// cache must not be re-enabled for it: TxtData is left undefined on purpose,
			// and the cached branch requires it precisely so this path cannot be taken
			// there. jsonCountry is still cached, which is what the split loader wants.
			if(parseInt(globEl.Element.AdminLevel_Child) === 2)
			{
				[txtLoaded.CC, txtLoaded.Id, txtLoaded.Name, txtLoaded.TxtData] = [globEl.Element.CountryCode_Child, globEl.Element.Id, globEl.Element.Name_Child, undefined];
				[jsonLoaded.CC, jsonLoaded.Id, jsonLoaded.JsonData, jsonLoaded.Name] = [txtLoaded.CC, txtLoaded.Id, jsonCountry, txtLoaded.Name];
			}

			// C's geometry is keyed by relation id, which sidesteps the two index
			// planes entirely - that is the main reason the split path is immune to the
			// DATA-FORMAT.md section 3.1b trap.
			//
			// guardMissingGeometry is FALSE here on purpose, to keep this refactor
			// behaviour-preserving. C's FIRST loop above skips a child whose geometry is
			// undefined, but this second loop does not, so a child with no geometry row
			// reaches addEvListener with a null path and throws - latent defect F8,
			// demonstrated by the `latent` suite. Setting this to true would FIX F8; that
			// is a behaviour change and belongs in its own commit, not in a mechanical
			// consolidation.
			// No loadedList: the original kept `childrenImported` only to drive its
			// progress bar and never read it afterwards, so the caller needs no list -
			// registerChildren tracks that internally.
			registerChildren(globEl, childrenToDraw,
				(g, child) => cache.geom[child.Id_Child],
				{ worldZOrder: true, loadPins: true, guardMissingGeometry: false });
		}

		$.getJSON(`${txt1}${txt7}${txt4}`, function($json)
		{
			globalJson = $json;
			$('#back').hide();
			globalJson.filter(el => emptyCountries.find(el2 => el2 === el.CountryCode_Child) === undefined).forEach((element, index) =>
			{		
				let path = pathsAsValues.find((path) =>
				{
					// Skip missing entries rather than dereferencing them.
					if(path === null || path === undefined || path.id === undefined)
						return false;
					return path.id === element.Id_Child;
				});
				if(path !== undefined)
				{
					global.push({ Element: element, Path: path, D: path.attributes[0].value, Parents: undefined, Children: []});
					applyStyle(element, path);
					if(parseInt(element.AdminLevel_Child) < 0)
						hidePath(path);
				}
			});
			global.forEach((element, index) =>
			{		
				addEvListener(element.Path, index);
			});
		});
	});

	/**
	 * The offline shell (PWA).
	 *
	 * Registered here, outside the SVG load handler: the document itself has to open
	 * with no connection, and the service worker is what serves it then. The app is
	 * online-first — sw.js asks the network first and falls back to its cache — so a
	 * refresh never quietly serves last month's bundle, which this project has already
	 * paid for twice.
	 *
	 * A new worker activates immediately (skipWaiting + clients.claim in sw.js). If it
	 * replaced one that was already controlling the page, the app says so and offers a
	 * reload; that is the visible half of the update path.
	 */
	if ('serviceWorker' in navigator)
	{
		const hadController = navigator.serviceWorker.controller !== null;
		navigator.serviceWorker.addEventListener('controllerchange', () =>
		{
			if (!hadController)
				return; // first install: nothing to refresh
			console.log('[mappu] a new service worker took over; reload to run it');
			const hint = document.getElementById('update-hint');
			const reload = document.getElementById('reload');
			if (hint !== null)
				hint.hidden = false;
			if (reload !== null)
			{
				reload.hidden = false;
				reload.addEventListener('click', () => window.location.reload());
			}
		});
		navigator.serviceWorker.register('sw.js', { scope: './' })
			.then(() => console.log('[mappu] offline shell registered'))
			.catch(error => console.warn('[mappu] offline shell not registered', error));
	}
})
