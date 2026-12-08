

window.__mappuBuild = '2026-12-08-compass-follow';




import { lonLatToXY, accuracyRadius, mapDistanceMetres, ringsOfPath, pointInRings, nearestRingDistance, parishChain, shortlistByBbox, PIN_TIP_DX, PIN_TIP_DY } from './gps-frame.js';


import { fetchGeometryText } from './geometry-fetch.js';

let CC = '';








const IMG_ROOT = (typeof location === 'undefined'
	|| location.protocol === 'file:'
	|| /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname || ''))
	? ''
	: 'https://storage.googleapis.com/bucket-wm8/';






const PIN_SIZE_REFERENCE_HEIGHT = 8.8;
const PIN_SCALE_MAX = 40;






const PROTO_TEST = new URLSearchParams(window.location.search).has('proto');
const protoFix = name =>
{
	if(!PROTO_TEST) return null;
	const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(new URLSearchParams(window.location.search).get(name) || '');
	return m ? { lat: Number(m[1]), lon: Number(m[2]) } : null;
};
const PROTO_FIX = protoFix('fix');




const PROTO_HEADING_RAW = PROTO_TEST ? new URLSearchParams(window.location.search).get('heading') : null;
const PROTO_HEADING = PROTO_HEADING_RAW !== null && PROTO_HEADING_RAW.trim() !== '' && Number.isFinite(Number(PROTO_HEADING_RAW))
	? Number(PROTO_HEADING_RAW) : NaN;
if(PROTO_FIX !== null && Number.isFinite(PROTO_HEADING)) PROTO_FIX.heading = PROTO_HEADING;


const PROTO_ACCURACY_RAW = PROTO_TEST ? new URLSearchParams(window.location.search).get('accuracy') : null;
const PROTO_ACCURACY = PROTO_ACCURACY_RAW !== null && PROTO_ACCURACY_RAW.trim() !== '' && Number.isFinite(Number(PROTO_ACCURACY_RAW))
	? Number(PROTO_ACCURACY_RAW) : null;
const PROTO_COMPASS_RAW = PROTO_TEST ? new URLSearchParams(window.location.search).get('compass') : null;
const PROTO_COMPASS = PROTO_COMPASS_RAW !== null && PROTO_COMPASS_RAW.trim() !== '' && Number.isFinite(Number(PROTO_COMPASS_RAW))
	? Number(PROTO_COMPASS_RAW) : null;
const PROTO_FIX2 = protoFix('fix2');

const PROTO_FIX2_DELAY = Math.max(1000, Number(new URLSearchParams(window.location.search).get('fix2delay') || 7000));
const PROTO_REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

$(function()
{
	$('#span').hide();
	if(CC !== '' && CC !== undefined)
	{
		
		
		
		
		
	}
	
	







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
		
		
		
		
		
		const pinLayer = $map[0].createElementNS("http://www.w3.org/2000/svg", "g");
		pinLayer.setAttributeNS(null, "id", "pin-layer");
		htmlPaths.appendChild(pinLayer);
		
		
		
		
		
		
		
		
		
		
		
		
		
		const mapRoot = $map[0].documentElement;
		const GESTURE_MIN_VIEW = 0.35;   
		const GESTURE_SLOP = 8;          
		const gesture = { pointers: new Map(), lastDist: 0, lastMid: null, down: null, moved: 0, suppressClick: false };
		
		
		function readViewBox()
		{
			const box = String(mapRoot.getAttribute('viewBox') || '').trim().split(/\s+/).map(Number);
			if(box.length !== 4 || !box.every(Number.isFinite) || box[2] <= 0 || box[3] <= 0)
				return [0, 0, mapWidth, mapHeight];
			return box;
		}
		
		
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
			catch(error) {  }
			return { x: clientX, y: clientY };
		}
		
		




		function setViewBoxClamped(x, y, width, height)
		{
			let w = Math.min(Math.max(width, GESTURE_MIN_VIEW), mapWidth);
			let h = Math.min(Math.max(height, GESTURE_MIN_VIEW), mapHeight);
			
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
		
		mapRoot.style.touchAction = 'none';   
		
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
				
				
				for(const capturedId of gesture.pointers.keys())
				{
					try { mapRoot.setPointerCapture(capturedId); } catch(error) {  }
				}
			}
			if(gesture.moved <= GESTURE_SLOP && gesture.pointers.size < 2)
				return;   
			
			const mid = pointerMidpoint();
			const view = readViewBox();
			
			
			const before = gesturePoint(gesture.lastMid.x, gesture.lastMid.y);
			const after = gesturePoint(mid.x, mid.y);
			let x = view[0] - (after.x - before.x);
			let y = view[1] - (after.y - before.y);
			let width = view[2], height = view[3];
			
			const distance = pointerDistance();
			if(gesture.pointers.size >= 2 && gesture.lastDist > 0 && distance > 0)
			{
				
				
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
			
			
			const mid = pointerMidpoint();
			if(mid !== null)
				gesture.lastMid = mid;
			gesture.lastDist = pointerDistance();
			if(gesture.pointers.size === 0)
			{
				gesture.down = null;
				
				
				if(gesture.suppressClick)
					setTimeout(function() { gesture.suppressClick = false; }, 250);
			}
		}
		mapRoot.addEventListener('pointerup', endGesture);
		mapRoot.addEventListener('pointercancel', endGesture);
		mapRoot.addEventListener('pointerleave', endGesture);
		
		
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
		
		
		let pendingClick = null;
		
		

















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

		








		const HIDE_NO_IMAGE_KEY = 'mappu.hidePinsWithoutImages';
		let hidePinsWithoutImages = true;
		try
		{
			const stored = window.localStorage.getItem(HIDE_NO_IMAGE_KEY);
			if(stored !== null)
				hidePinsWithoutImages = stored === '1';
		}
		catch (e) {  }

		function pinHasImage(foundPin)
		{
			return foundPin.Image !== undefined && foundPin.Image !== null && foundPin.Image !== '';
		}

		







		const ONLY_NO_IMAGE_KEY = 'mappu.onlyPinsWithoutImages';
		let onlyPinsWithoutImages = false;
		try { onlyPinsWithoutImages = window.localStorage.getItem(ONLY_NO_IMAGE_KEY) === '1'; }
		catch (e) {  }

		









		const HIGHLIGHTS_ONLY_KEY = 'mappu.highlightsOnly';
		let highlightsOnly = false;
		try { highlightsOnly = window.localStorage.getItem(HIGHLIGHTS_ONLY_KEY) === '1'; }
		catch (e) {  }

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
				catch(error) {  }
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
				
				console.log('Copied!');
				
			}
			function error(err)
			{
				
				console.error('Error: ', err);
			}
			
			if(navigator.clipboard)
			{ 	
				console.log('Attempting to copy:');
				console.log(text);
				return navigator.clipboard.writeText(text).then(success, error).catch(error);
			}
			else if(window.clipboardData && window.clipboardData.setData)
			{ 	
				window.clipboardData.setData('Text', text);
				return Promise.resolve();
			}
			else
			{
				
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
				
				
				
				
				if(el === null || el === undefined || el.Element === undefined)
					return false;
				return el.Element.Id_Child === element.Element.Id_Parent || element.Element.Id_Parent.split(', ').find(el2 => el2 === el.Element.Id_Child);
			});
			if(parentEl.length > 1)
				return remember(findCountryCode(parentEl[parentEl.length-1], _memoKey));

			
			
			
			
			
			
			
			
			
			if(parentEl.length === 0)
			{
				
				
				
				
				
				
				
				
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
		
		
		
		
		
		const pinsLoadedFor = new Set();

		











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

		
		
		
		
		console.log(`[mappu] build ${window.__mappuBuild}`);

		
		
		
		
		function describeError(e)
		{
			const err = e.error || e.reason || e;
			const parts = [];
			parts.push(`build=${window.__mappuBuild || '(none)'}`);
			parts.push(`message=${e.message || (err && err.message) || String(err)}`);
			if(e.filename !== undefined)
				parts.push(`at=${e.filename}:${e.lineno}:${e.colno}`);
			parts.push(`countryCode=${countryCode}`);
			
			
			
			
			let current = null;
			try { current = clicked.length ? clicked[clicked.length - 1].Element : null; } catch (ignored) { current = null; }
			parts.push(`current=${current ? `${current.Id_Child} L${current.AdminLevel_Child} "${current.Name_Child}"` : '(none)'}`);
			try { parts.push(`clicked=${clicked.map(c => c.Element.Id_Child).join('>') || '(none)'}`); } catch (ignored) {  }
			parts.push(`global=${global.length}`);
			try
			{
				const broken = global.filter(g => !g || !g.Element).length;
				parts.push(`globalMissingElement=${broken}`);
			} catch (ignored) {  }
			parts.push(`pathsAsValues=${pathsAsValues.length}`);
			try
			{
				const broken = pathsAsValues.filter(p => !p || p.id === undefined).length;
				parts.push(`pathsAsValuesBroken=${broken}`);
			} catch (ignored) {  }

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

		

































		























		function addToDocumentFragment(globEl, data, indexes, jsonOf, rowOf)
		{
			let fragment = document.createDocumentFragment(), pathData = [];
			
			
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
					global.push({ Element: foundChild, Path: pathTemp, D: dAttr(pathTemp), Parents: [globEl], Children: []});
					globalElem = global.at(-1);
					globalElem.Parents[0].Children.push(globalElem);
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

		
		function pinTip(pin)
		{
			return { x: foundPinX(pin) + PIN_TIP_DX, y: foundPinY(pin) + PIN_TIP_DY };
		}
		function foundPinX(pin) { return pin.X; }
		function foundPinY(pin) { return pin.Y; }

		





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

		
		function scaledPinAxis(value, pin, scale, isX)
		{
			if(scale === 1)
				return value;
			const tip = pinTip(pin);
			const base = isX ? tip.x : tip.y;
			return base + (value - base) * scale;
		}

		








		function showRegionPins(globEl, doc)
		{
			
			
			
			let matchingPins = pinsForCurrentRegion(globEl.Element);
			if(matchingPins.length > 0)
			{
				let fragment = document.createDocumentFragment();
				pinClicked = false;
				
				
				
				
				
				
				const pinScale = (() =>
				{
					try
					{
						const box = globEl.Path.getBBox();
						if(!box || !(box.height > 0))
							return 1;
						
						
						
						
						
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
							
							
							
							
							imgPin.addEventListener('error', () => {
								if(foundPin.Img === imgPin)
									foundPin.Img = pathPin;
								imgPin.remove();
								console.log(`Pin image unavailable: ${foundPin.Element_Id}-${foundPin.Id} ${foundPin.Name}`);
							});
						}
						
						foundPin.Path = pathPin;
						
						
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
			
			setStrokeScaleFor(globEl);
			
			
			
			
			
			
			if(parseInt(globEl.Element.AdminLevel_Child) > 12)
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
					loadedPins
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
					|| parseInt(el2.Element.AdminLevel_Child) < parseInt(globEl.Element.AdminLevel_Child)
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
						
						
						
						
						
						if(pinsForCurrentRegion().length === 0)
							hidePath(globEl.Path);
						showRegionPins(globEl, a.target.contentDocument);
					}
					else
					{
						hideLoader();
						span.innerHTML = globEl.Element.Name_Child + pinsFilterNote(globEl.Element);
						
						
						
						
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
						
						
						
						registerChildren(globEl, childrenElements,
							(g, child, i) => txtLoaded.TxtData[indexes[i] - rowOffset],
							{ loadedList: childrenLoaded, counter: [], guardMissingGeometry: true });
						
						
						
						
						
						
						
						if(isWorldPlane)
							loadPins(globEl);
						return;
					}
					else
					{
						let childrenImported = [];
						let fileToLoad = (parseInt(globEl.Element.AdminLevel_Child) < 2) ? `${txt1}${txt2}${txt3}`
						: `${txt1+countryCode}/${countryCode}${txt3}`;

						
						
						
						function loadLegacyWholeCountryFile()
						{
						start = now();
						
						
						fetchGeometryText(fileToLoad)
						.then(text =>
						{
							end = now();
							printStats(`Finished loading txt for ${globEl.Element.Name_Child}!`);
							start = now();
							let parsedData = Papa.parse(text, { delimiter: ':' });
							
							
							
							
							
							
							
							
							
							
							
							
							
							[txtLoaded.CC, txtLoaded.Id, txtLoaded.Name, txtLoaded.TxtData] =
								[globEl.Element.CountryCode_Child, globEl.Element.Id, globEl.Element.Name_Child, parsedData.data];
							if(parseInt(globEl.Element.AdminLevel_Child) === 2)
								[jsonLoaded.CC, jsonLoaded.Id, jsonLoaded.JsonData, jsonLoaded.Name] = [txtLoaded.CC, txtLoaded.Id, jsonCountry, txtLoaded.Name];
							const indexes = childrenElements.map(el => el.Index);
							
							
							
							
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

						
						
						
						
						loadSplitGeometry(globEl, loadLegacyWholeCountryFile);
						return;
					}
					break;
				default:
					console.log(`${JSON.stringify(element)}`);
			}
			
		}
			
		























		

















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
				
				
				
				if(loader)
				{
					
					
					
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
						
						
						
						
						
						
						
						
						
						
						
						
						if(jsonLoaded.Id !== undefined && String(jsonLoaded.CC) === String(globEl.Element.CountryCode_Child))
						{
							
							
							
							
							const isWorldPlane = parseInt(globEl.Element.AdminLevel_Child) < 2;
							const plane = isWorldPlane ? globalJson : jsonCountry;
							if(parseInt(globEl.Element.AdminLevel_Child) === 2)
							{
								global.filter(el => parseInt(el.Element.AdminLevel_Child) < 3
								&& el.Element.Id_Child !== globEl.Element.Id_Child
								&& dAttr(el.Path) !== '').forEach(elem => hidePath(elem.Path))
							}
							
							
							
							
							
							
							
							const childrenRegistered = childrenElements.length > 0
								&& binarySearchGlobal(global, childrenElements[0].Id) !== -1;
							if(!childrenRegistered)
							{
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								
								const registered = new Set();
								for(let i = 0; i < global.length; i++)
								{
									const cur = global[i];
									if(cur !== null && cur !== undefined && cur.Element !== undefined)
										registered.add(cur.Element.Id_Child);
								}
								
								
								
								
								
								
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
									
									
									
									const registered = new Set();
									for(let i = 0; i < global.length; i++)
									{
										const cur = global[i];
										if(cur !== null && cur !== undefined && cur.Element !== undefined)
											registered.add(cur.Element.Id_Child);
									}
									
									
									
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
		
		













		const STROKE_REFERENCE_UNITS = 56;   
		const STROKE_SCALE_MIN = 0.7, STROKE_SCALE_MAX = 1.4;
		let strokeScale = 1;

		function setStrokeScaleFor(globEl)
		{
			strokeScale = 1;
			
			
			
			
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
				
				const base = parseFloat(view.getComputedStyle(path).strokeWidth);
				if(!Number.isFinite(base) || base <= 0)
					return;
				path.style.strokeWidth = (base * strokeScale).toFixed(5);
			}
			catch(error) {  }
		}

		




		function applyStyle(element, path)
		{
			if(element === undefined || element === null || element.AdminLevel_Child === undefined)
				throw new Error(`applyStyle: element is ${element === null ? 'null' : typeof element} `
					+ `(AdminLevel_Child=${element ? element.AdminLevel_Child : 'n/a'}); `
					+ `path is ${path === undefined ? 'undefined' : typeof path}; `
					+ `countryCode=${countryCode}; chain=${clicked.map(c => c.Element.Id_Child).join(' > ')}`);
			if(path === undefined || path === null)
				throw new Error(`applyStyle: path is ${path === null ? 'null' : typeof path} for ${element.Id_Child} (${element.Name_Child})`);
			
			
			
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
			
			
			pinsLoadedFor.clear();
			$('#back').hide();
			jsonLoaded = {CC: '', Id: undefined, jsonData: undefined, Name: ''};
			txtLoaded = {CC: '', Id: undefined, Name: '', TxtData: undefined};
			
			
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

		
		







		function pinsFilterNote(element)
		{
			
			
			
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
			catch (e) {  }
			
			if(hidePinsWithoutImages && onlyPinsWithoutImages)
			{
				onlyPinsWithoutImages = false;
				$('#only-no-image').prop('checked', false);
				try { window.localStorage.setItem(ONLY_NO_IMAGE_KEY, '0'); }
				catch (e) {  }
			}
			applyPinFilters();
		});

		$('#only-no-image').prop('checked', onlyPinsWithoutImages);
		$('#only-no-image').on('change', function()
		{
			onlyPinsWithoutImages = this.checked;
			try { window.localStorage.setItem(ONLY_NO_IMAGE_KEY, onlyPinsWithoutImages ? '1' : '0'); }
			catch (e) {  }
			if(onlyPinsWithoutImages && hidePinsWithoutImages)
			{
				hidePinsWithoutImages = false;
				$('#hide-no-image').prop('checked', false);
				try { window.localStorage.setItem(HIDE_NO_IMAGE_KEY, '0'); }
				catch (e) {  }
			}
			applyPinFilters();
		});

		$('#highlights-only').prop('checked', highlightsOnly);
		$('#highlights-only').on('change', function()
		{
			highlightsOnly = this.checked;
			try { window.localStorage.setItem(HIGHLIGHTS_ONLY_KEY, highlightsOnly ? '1' : '0'); }
			catch (e) {  }
			applyPinFilters();
		});

		































		const GPS_FOLLOW_KEY = 'mappu.gpsFollow';
		
		
		
		
		
		
		
		
		
		const GPS_DOT_R = 0.1;
		
		
		
		
		
		
		
		
		const GPS_NEAREST_PARISH = 0.05;

		let gpsFollow = false;
		try { gpsFollow = window.localStorage.getItem(GPS_FOLLOW_KEY) === '1'; }
		catch (e) {  }
		let gpsWatch = null;       
		let gpsFix = null;         
		let gpsMarker = null;      
		let gpsHeadingLogged;      
		let compassHeading = null; 
		let compassBound = false;
		let gpsNavigating = false; 
		let gpsForceNext = false;  
		let gpsParishId = '';     
		let gpsNearestPin = null;  
		let gpsOpened = false;    
		let gpsCountries = null;   
		let gpsFrames = null;      
		let gpsFrame = null;       
		const gpsParishes = new Map(); 
		let gpsBuckets = new Map(); 

		






		function gpsStatus(text, nearest)
		{
			$('#gps-status').text(text);
			$('#gps-nearest').text(nearest === undefined || nearest === null ? '' : nearest);
			markNearestPin(nearest);
		}

		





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

		
		function openNearestPin()
		{
			if(gpsNearestPin === null || gpsNearestPin.Path === undefined)
				return;
			const pin = gpsNearestPin;
			pinClicked = true;
			focusedPin = pin;
			
			
			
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

		








		async function gpsClickStep(id, nextId)
		{
			const attempt = async () =>
			{
				await gpsIdle();
				
				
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

		








		function loadGpsFrames()
		{
			if (gpsFrames === null)
			{
				gpsFrames = fetch(`${txt1}geom-frames.json`).then(response => response.json())
					.then(data => data.frames)
					.catch(error =>
					{
						gpsFrames = null;   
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
				
				console.warn('[gps] per-country frames unavailable, using the default frame', error);
				return null;
			}
		}

		











		function gpsCountryAt(lon, lat)
		{
			if (gpsCountries === null)
			{
				gpsCountries = fetch(`${txt1}geom-countries.json`).then(response => response.json())
					.then(data => data.countries)
					.catch(error =>
					{
						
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
				
				gpsParishes.delete(cc);
				throw error;
			});
			gpsParishes.set(cc, loading);
			return loading;
		}

		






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
						
						gpsBuckets.delete(key);
						throw error;
					}));
			}
			return gpsBuckets.get(key);
		}

		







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
			
			
			
			
			
			
			if (found === null)
				found = await gpsNearestParish(x, y, data, cc);
			return found;
		}

		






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

		











		function absoluteCompassHeading(alpha, beta, gamma)
		{
			const deg = Math.PI / 180;
			const b = beta * deg, g = gamma * deg, a = alpha * deg;
			const cX = Math.cos(b), cY = Math.cos(g), cZ = Math.cos(a);
			const sX = Math.sin(b), sY = Math.sin(g), sZ = Math.sin(a);
			
			
			const Vx = -cZ * sY - sZ * sX * cY;
			const Vy = -sZ * sY + cZ * sX * cY;
			if(Math.abs(Vx) < 1e-9 && Math.abs(Vy) < 1e-9)
				return null;                   
			let heading = Math.atan(Vx / Vy);
			if(Vy < 0)
				heading += Math.PI;
			if(heading < 0)
				heading += 2 * Math.PI;
			
			
			const screenAngle = Number(screen && screen.orientation && screen.orientation.angle) || 0;
			return ((heading / deg) + screenAngle + 360) % 360;
		}

		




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
				
				if(Number.isFinite(event.webkitCompassHeading))
					degrees = event.webkitCompassHeading;
				else if(event.absolute === true && Number.isFinite(event.alpha) && Number.isFinite(event.beta) && Number.isFinite(event.gamma))
					degrees = absoluteCompassHeading(event.alpha, event.beta, event.gamma);
				if(degrees === null)
					return;
				const next = ((degrees % 360) + 360) % 360;
				
				
				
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

		
		function gpsDrawMarker(fix)
		{
			if (gpsMarker === null)
			{
				const doc = $map[0];
				const ns = 'http://www.w3.org/2000/svg';
				const group = doc.createElementNS(ns, 'g');
				group.setAttribute('id', 'gps-marker');
				group.setAttribute('pointer-events', 'none');
				
				
				
				
				
				const halo = doc.createElementNS(ns, 'circle');
				halo.style.fill = 'rgba(26, 115, 232, 0.12)';
				halo.style.stroke = 'none';
				const dot = doc.createElementNS(ns, 'circle');
				dot.style.fill = '#1a73e8';
				dot.style.stroke = '#ffffff';
				dot.style.strokeWidth = '0.02';
				
				
				
				
				const cone = doc.createElementNS(ns, 'g');
				cone.setAttribute('id', 'gps-heading');
				cone.setAttribute('display', 'none');
				
				
				
				[[0.46, 0.22], [0.57, 0.18], [0.68, 0.14], [0.79, 0.10], [0.90, 0.06], [1, 0.03]]
					.forEach(([part, opacity]) =>
				{
					const layer = doc.createElementNS(ns, 'path');
					layer.style.fill = '#1a73e8';
					layer.style.fillOpacity = String(opacity);
					
					
					
					
					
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
			
			
			const haloR = Math.max(GPS_DOT_R, accuracyRadius(fix.accuracy, fix.lat));
			const { dot, halo, group } = gpsMarker;
			if(gpsHeadingLogged === undefined) gpsHeadingLogged = null;
			dot.setAttribute('cx', x);
			dot.setAttribute('cy', y);
			dot.setAttribute('r', GPS_DOT_R);
			halo.setAttribute('cx', x);
			halo.setAttribute('cy', y);
			halo.setAttribute('r', haloR);
			
			gpsMarker.travelHeading = Number.isFinite(fix.heading) ? ((fix.heading % 360) + 360) % 360 : null;
			if(PROTO_COMPASS !== null && compassHeading === null)
				compassHeading = ((PROTO_COMPASS % 360) + 360) % 360;
			gpsOrientCone();
			htmlPaths.appendChild(group);
			return { x, y };
		}

		












		function gpsRaiseMarker()
		{
			if (gpsMarker !== null && htmlPaths.lastElementChild !== gpsMarker.group)
				htmlPaths.appendChild(gpsMarker.group);
		}

		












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
				
				
				
				country = await gpsCountryAt(fix.lon, fix.lat);
				if (country === null)
					console.log('[gps] the fix is outside every country outline');
				gpsFrame = await gpsFrameFor(country === null ? null : country.cc);
				at = lonLatToXY(fix.lon, fix.lat, gpsFrame || undefined);
				gpsDrawMarker(fix);   
				
				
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
			
			
			
			
			const where = `${fix.lat.toFixed(4)}, ${fix.lon.toFixed(4)} ±${Math.round(fix.accuracy)} m`;
			if (parish === null)
			{
				
				
				
				
				console.log(`[gps] fix ${where} -> map ${at.x.toFixed(1)},${at.y.toFixed(1)}: no level-8 parish`);
				if (country !== null && country.index === false)
					gpsStatus(`You are here (${where}) — no parish index for ${country.name} yet.`);
				else
					gpsStatus(`You are here (${where}) — no parish contains it.`);
				return;
			}
			
			
			if (parish.id !== gpsParishId)
				console.log(`[gps] fix ${where} -> ${parish.name}`);
			
			
			
			
			gpsStatus(parish.name);
			if (gpsNavigating)
				return;
			
			
			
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
			
			
			
			
			const nearest = gpsNearestText(gpsFix ?? fix, parish);
			gpsStatus(nearest === null ? parish.name : `${parish.name} · ${nearest.label}:`,
				nearest === null ? '' : nearest.name);
		}

		function gpsWatchFailed(error)
		{
			const reasons = { 1: 'permission denied', 2: 'position unavailable', 3: 'timed out' };
			gpsStatus(`Location unavailable: ${reasons[error.code] || error.message || 'unknown error'}`);
			console.warn('[gps]', error);
			
			
			
			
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
			
			
			gpsRequestCompass();
			
			
			
			if (window.isSecureContext === false)
			{
				gpsStatus('Location needs a secure page: https, or localhost / 127.0.0.1. This address is plain http.');
				return;
			}
			
			
			
			
			
			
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
			catch (e) {  }
			if (gpsFollow && gpsFix !== null && !gpsNavigating)
				gpsApplyFix(gpsFix);
		});

		gpsFollowLabel();
		if (navigator.geolocation === undefined)
			$('#locate, #gps-follow').prop('disabled', true)
				.attr('title', 'This browser has no geolocation');
		else if (window.isSecureContext === false)
			$('#locate').attr('title', 'Location needs https or localhost — this page is plain http');

		
		$('#gps-nearest').on('click', openNearestPin);
		$('#gps-nearest').on('keydown', function(e)
		{
			if(e.key === 'Enter' || e.key === ' ')
			{
				e.preventDefault();
				openNearestPin();
			}
		});

		
		
		
		if(PROTO_FIX !== null)
		{
			console.log(`[proto] synthetic fix ${PROTO_FIX.lat}, ${PROTO_FIX.lon}`);
			setTimeout(() => gpsApplyFix({ ...PROTO_FIX, accuracy: PROTO_ACCURACY === null ? 20 : PROTO_ACCURACY }), 600);
			if(PROTO_FIX2 !== null)
			{
				
				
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

			
			
			
			
			
			
			
			
			
			
			
			
			
			
			let childrenToDraw = childrenElements;
			if(parseInt(globEl.Element.AdminLevel_Child) >= 2)
			{
				
				const byId = {};
				for(let i = 0; i < jsonCountry.length; i++)
					byId[jsonCountry[i].Id_Child] = jsonCountry[i];
				childrenToDraw = (globEl.Element.Children || '').split(', ')
					.map(id => byId[id])
					.filter(el => el !== undefined);

				
				
				
				
				countryElementById = byId;
			}

			
			
			
			
			if(loadedBuckets[countryCode] === undefined)
				loadedBuckets[countryCode] = { files: {}, geom: {}, index: undefined };
			const cache = loadedBuckets[countryCode];

			
			
			
			
			
			
			
			
			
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

			
			
			
			
			if(parseInt(globEl.Element.AdminLevel_Child) === 2)
			{
				[txtLoaded.CC, txtLoaded.Id, txtLoaded.Name, txtLoaded.TxtData] = [globEl.Element.CountryCode_Child, globEl.Element.Id, globEl.Element.Name_Child, undefined];
				[jsonLoaded.CC, jsonLoaded.Id, jsonLoaded.JsonData, jsonLoaded.Name] = [txtLoaded.CC, txtLoaded.Id, jsonCountry, txtLoaded.Name];
			}

			
			
			
			
			
			
			
			
			
			
			
			
			
			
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

	












	if ('serviceWorker' in navigator)
	{
		const hadController = navigator.serviceWorker.controller !== null;
		navigator.serviceWorker.addEventListener('controllerchange', () =>
		{
			if (!hadController)
				return; 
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
