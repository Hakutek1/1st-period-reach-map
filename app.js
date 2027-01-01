(function () {
  'use strict';

  function detectAssetVersion() {
    var current = document.currentScript;
    var candidates = [];
    if (current && current.src) candidates.push(current.src);
    var scripts = document.querySelectorAll('script[src]');
    for (var i = 0; i < scripts.length; i++) candidates.push(scripts[i].src);
    for (var j = 0; j < candidates.length; j++) {
      try {
        var url = new URL(candidates[j], window.location.href);
        if (/(^|\/)app\.js(\?|$)/.test(url.pathname)) {
          var version = url.searchParams.get('v');
          if (version) return version;
        }
      } catch (error) {}
    }
    return '';
  }

  var ASSET_VERSION = detectAssetVersion();

  function withAssetVersion(url) {
    if (!url || !ASSET_VERSION) return url;
    var parts = String(url).split('?');
    var base = parts[0];
    var query = parts.slice(1).join('?');
    return base + (query ? '?' + query + '&' : '?') + 'v=' + encodeURIComponent(ASSET_VERSION);
  }

  var data = window.APP_DATA;
  var catalog = window.UNIVERSITIES_DATA;
  var searchEl = document.getElementById('university-search');
  var regionEl = document.getElementById('region-filter');
  var selectEl = document.getElementById('university-select');
  var campusEl = document.getElementById('campus-select');
  var campusPickerEl = document.getElementById('campus-picker');
  var reachabilityFilterEl = document.getElementById('reachability-filter');
  var searchStatusEl = document.getElementById('search-status');
  var resultEl = document.getElementById('result');
  var emptyEl = document.getElementById('empty-state');
  var statusEl = document.getElementById('map-status');
  var mapEl = document.getElementById('map');
  var stationSearchBoxEl = document.getElementById('station-search-box');
  var stationSearchEl = document.getElementById('station-search');
  var stationSuggestionsEl = document.getElementById('station-suggestions');
  var stationSearchStatusEl = document.getElementById('station-search-status');
  var stationResultEl = document.getElementById('station-result');
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var reachabilityOnly = false;
  var defaultCenter = [35.68, 139.75];
  var defaultZoom = 11;
  var DEFAULT_EMPTY_HTML = emptyEl.innerHTML;
  var NO_RESULTS_HTML =
    '<p>該当する大学がありません。検索語や地域を変えてください。</p>';

  var TIME_BANDS = [
    {max: 30, label: '30分以内', token: '--band-30min'},
    {max: 60, label: '1時間以内', token: '--band-60min'},
    {max: 90, label: '1時間半以内', token: '--band-90min'},
    {max: 120, label: '2時間以内', token: '--band-120min'},
    {max: 180, label: '3時間以内', token: '--band-180min'},
    {max: 240, label: '4時間以内', token: '--band-240min'},
    {max: Infinity, label: '4時間超', token: '--band-over-240min'},
  ];

  var PREFECTURE_OPTIONS = [
    '北海道',
    '青森県',
    '岩手県',
    '宮城県',
    '秋田県',
    '山形県',
    '福島県',
    '茨城県',
    '栃木県',
    '群馬県',
    '埼玉県',
    '千葉県',
    '東京都',
    '神奈川県',
    '新潟県',
    '富山県',
    '石川県',
    '福井県',
    '山梨県',
    '長野県',
    '岐阜県',
    '静岡県',
    '愛知県',
    '三重県',
    '滋賀県',
    '京都府',
    '大阪府',
    '兵庫県',
    '奈良県',
    '和歌山県',
    '鳥取県',
    '島根県',
    '岡山県',
    '広島県',
    '山口県',
    '徳島県',
    '香川県',
    '愛媛県',
    '高知県',
    '福岡県',
    '佐賀県',
    '長崎県',
    '熊本県',
    '大分県',
    '宮崎県',
    '鹿児島県',
    '沖縄県',
  ];

  function cssColor(token) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  }

  var BAND_COLORS = TIME_BANDS.map(function (band) {
    return cssColor(band.token);
  });
  var PIN_NEUTRAL = cssColor('--pin-neutral');

  var computedList = data && Array.isArray(data.universities) ? data.universities.slice() : [];
  var computedByName = new Map();
  computedList.forEach(function (uni) {
    var key = normalizeName(uni.name);
    if (!computedByName.has(key)) computedByName.set(key, []);
    computedByName.get(key).push(uni);
  });

  var computedById = new Map();
  computedList.forEach(function (uni) {
    if (uni && uni.id && !computedById.has(uni.id)) computedById.set(uni.id, uni);
  });

  var allUniversities = buildCatalog();
  var currentUniversityId = '';
  var currentCampusId = '';
  var campusLayer = null;
  var stationLayer = null;

  var map = null;
  var mapReady = false;

  var ROUTE_INK = '#1f2937';
  var ROUTE_CASING = '#fffdf9';
  var STATION_RADIUS = 6;
  var STATION_ACTIVE_RADIUS = 8.5;
  var STATION_BASE_STYLE = {color: ROUTE_CASING, weight: 1.5, opacity: 1, fillOpacity: 1};
  var STATION_DIM_STYLE = {color: ROUTE_CASING, weight: 1.5, opacity: 0.25, fillOpacity: 0.25};
  var STATION_ACTIVE_STYLE = {color: ROUTE_INK, weight: 3, opacity: 1, fillOpacity: 1};

  var routePane = null;
  var routeLayer = null;
  var routeCache = new Map();
  var routeRequestId = 0;
  var stationCache = new Map();
  var stationRequestId = 0;
  var activeStationMarker = null;
  var stationMarkers = [];

  var stationIndex = null;
  var stationIndexRequest = null;
  var stationIndexMatches = [];
  var stationSearchToken = 0;

  function normalizeName(value) {
    return String(value ?? '')
      .normalize('NFKC')
      .replace(/\s+/g, '')
      .trim();
  }

  function katakanaToHiragana(value) {
    return String(value ?? '').replace(/[\u30a1-\u30f6]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0x60);
    });
  }

  function normalizeQuery(value) {
    return katakanaToHiragana(
      String(value ?? '').normalize('NFKC').toLowerCase(),
    ).replace(/\s+/g, '');
  }

  function campusDisplayName(campus) {
    if (!campus) return '';
    var name = String(campus.name ?? '');
    if (!name) return '';
    return name + (campus.isMain ? '（メイン）' : '');
  }

  function formatDate(iso) {
    var parts = String(iso).split('-');
    return Number(parts[0]) + '年' + Number(parts[1]) + '月' + Number(parts[2]) + '日';
  }

  function distanceKm(a, b) {
    var rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad;
    var dLng = (b.lng - a.lng) * rad;
    var h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.sqrt(h));
  }

  function buildCatalog() {
    if (catalog && Array.isArray(catalog.universities) && catalog.universities.length > 0) {
      var list = catalog.universities.slice();
      var known = new Set(list.map(function (u) {
        return normalizeName(u.name);
      }));
      computedList.forEach(function (computed) {
        if (!known.has(normalizeName(computed.name))) {
          list.push(fallbackUniversity(computed));
        }
      });
      return list;
    }
    return computedList.map(fallbackUniversity);
  }

  function fallbackUniversity(computed) {
    return {
      id: computed.id,
      name: computed.name,
      name_kana: '',
      name_en: '',
      kind: 'university',
      prefecture: '',
      regions: [],
      campuses: [
        {
          campusId: computed.id + '-main',
          name: computed.campus || computed.name || '',
          isMain: true,
          lat: computed.lat,
          lng: computed.lng,
          prefecture: '',
          region: '',
        },
      ],
      __computed: computed,
    };
  }

  function findUniversity(id) {
    for (var i = 0; i < allUniversities.length; i++) {
      if (allUniversities[i].id === id) return allUniversities[i];
    }
    return null;
  }

  function computedCandidates(university) {
    if (!university) return [];
    if (university.__computed) return [university.__computed];
    return computedByName.get(normalizeName(university.name)) || [];
  }

  function findComputed(university, preferredCampus) {
    if (!university) return null;
    if (university.__computed) return university.__computed;
    var candidates = computedCandidates(university);
    if (candidates.length === 0) return null;
    var campus = preferredCampus;
    if (!campus && university.campuses && university.campuses.length > 0) {
      campus =
        university.campuses.find(function (c) {
          return c.isMain;
        }) || university.campuses[0];
    }
    if (!campus) return candidates[0];
    var targetName = normalizeName(campus.name);
    var byName = candidates.find(function (computed) {
      return normalizeName(computed.campus || '') === targetName;
    });
    if (byName) return byName;
    var best = null;
    var bestDistance = 2;
    candidates.forEach(function (computed) {
      var d = distanceKm(
        {lat: computed.lat, lng: computed.lng},
        {lat: campus.lat, lng: campus.lng},
      );
      if (d < bestDistance) {
        best = computed;
        bestDistance = d;
      }
    });
    return best;
  }

  function hasReachability(university) {
    if (!university) return false;
    return computedCandidates(university).length > 0;
  }

  function findComputedCampus(university, computed) {
    if (!university || !computed) return null;
    var best = null;
    var bestDistance = 2;
    university.campuses.forEach(function (campus) {
      var d = distanceKm(
        {lat: campus.lat, lng: campus.lng},
        {lat: computed.lat, lng: computed.lng},
      );
      if (d < bestDistance) {
        best = campus;
        bestDistance = d;
      }
    });
    if (best) return best;
    var targetName = normalizeName(computed.campus || '');
    return (
      university.campuses.find(function (campus) {
        return normalizeName(campus.name).indexOf(targetName) !== -1;
      }) || null
    );
  }

  function renderTimeLegend() {
    var host = document.getElementById('time-legend');
    if (!host) return;
    TIME_BANDS.forEach(function (band, index) {
      var item = document.createElement('li');
      var key = document.createElement('span');
      key.className = 'key key-station';
      key.setAttribute('aria-hidden', 'true');
      key.style.setProperty('--band-color', BAND_COLORS[index]);
      var label = document.createElement('span');
      label.textContent = band.label;
      item.appendChild(key);
      item.appendChild(label);
      host.appendChild(item);
    });
  }

  function bandIndexFor(minutes) {
    for (var i = 0; i < TIME_BANDS.length; i++) {
      if (minutes <= TIME_BANDS[i].max) return i;
    }
    return TIME_BANDS.length - 1;
  }

  function regionFilterValues() {
    return PREFECTURE_OPTIONS.slice();
  }

  function populateRegionFilter() {
    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'すべての都道府県';
    regionEl.appendChild(placeholder);
    regionFilterValues().forEach(function (prefecture) {
      var option = document.createElement('option');
      option.value = prefecture;
      option.textContent = prefecture;
      regionEl.appendChild(option);
    });
  }

  function matchesFilters(university, query, prefecture) {
    if (prefecture) {
      var campusPrefectures = (university.campuses ?? []).map(function (campus) {
        return campus.prefecture;
      });
      var universityPrefectures = university.prefectures ?? [university.prefecture];
      if (
        universityPrefectures.indexOf(prefecture) === -1 &&
        campusPrefectures.indexOf(prefecture) === -1
      ) {
        return false;
      }
    }
    if (!query) return true;
    var haystack = [
      university.name,
      university.name_kana,
      university.name_en,
      university.prefecture,
      (university.prefectures ?? []).join(' '),
      (university.regions ?? []).join(' '),
      (university.campuses ?? [])
        .map(function (campus) {
          return campus.name + ' ' + (campus.city || '');
        })
        .join(' '),
    ].join(' ');
    return normalizeQuery(haystack).indexOf(query) !== -1;
  }

  function filteredUniversities() {
    var query = normalizeQuery(searchEl.value);
    var region = regionEl.value;
    return allUniversities
      .filter(function (university) {
        if (reachabilityOnly && !hasReachability(university)) return false;
        return matchesFilters(university, query, region);
      })
      .sort(function (a, b) {
        var aKey = a.name_kana || a.name;
        var bKey = b.name_kana || b.name;
        return (
          aKey.localeCompare(bKey, 'ja') || a.name.localeCompare(b.name, 'ja')
        );
      });
  }

  function formatCount(n) {
    return new Intl.NumberFormat('ja-JP').format(n);
  }

  function rebuildUniversityOptions() {
    var filtered = filteredUniversities();
    var previous = selectEl.value;
    selectEl.innerHTML = '';

    var placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent =
      filtered.length > 0 ? '大学を選択' : '該当する大学がありません';
    selectEl.appendChild(placeholder);

    filtered.forEach(function (university) {
      var option = document.createElement('option');
      option.value = university.id;
      option.textContent =
        university.name + (university.prefecture ? ' (' + university.prefecture + ')' : '');
      selectEl.appendChild(option);
    });

    if (previous && filtered.some(function (u) { return u.id === previous; })) {
      selectEl.value = previous;
    }

    var hasFilter = Boolean(normalizeQuery(searchEl.value) || regionEl.value || reachabilityOnly);
    if (filtered.length === 0) {
      searchStatusEl.textContent = reachabilityOnly
        ? '通学圏のある大学がありません'
        : '該当する大学がありません';
    } else if (hasFilter) {
      searchStatusEl.textContent =
        formatCount(filtered.length) + '校が該当' + (reachabilityOnly ? '（通学圏のある大学）' : '');
    } else {
      searchStatusEl.textContent = '全国 ' + formatCount(filtered.length) + '校';
    }
    return filtered;
  }

  function populateCampusOptions(university) {
    campusEl.innerHTML = '';
    currentCampusId = '';
    if (!university || !university.campuses || university.campuses.length <= 1) {
      campusPickerEl.hidden = true;
      return;
    }

    university.campuses.forEach(function (campus) {
      var option = document.createElement('option');
      option.value = campus.campusId;
      option.textContent =
        campusDisplayName(campus) + (campus.prefecture ? ' (' + campus.prefecture + ')' : '');
      campusEl.appendChild(option);
    });

    var mainCampus =
      university.campuses.find(function (campus) {
        return campus.isMain;
      }) || university.campuses[0];
    campusPickerEl.hidden = false;
    currentCampusId = mainCampus.campusId;
    campusEl.value = currentCampusId;
  }

  function makePinIcon(color) {
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="44" viewBox="0 0 36 44" aria-hidden="true">' +
      '<path d="M18 2C9.7 2 3 8.7 3 17c0 11 15 25 15 25s15-14 15-25C33 8.7 26.3 2 18 2z" fill="' +
      color +
      '" stroke="#fffdf9" stroke-width="2.5"/>' +
      '<circle cx="18" cy="17" r="6" fill="#fffdf9"/>' +
      '</svg>';
    return L.divIcon({
      html: svg,
      className: 'uni-pin',
      iconSize: [36, 44],
      iconAnchor: [18, 42],
      popupAnchor: [0, -40],
    });
  }

  function orientStationPopup(marker, station, target) {
    if (!marker || !target || !marker.getPopup) return;
    var popup = marker.getPopup();
    if (!popup || !popup._container) return;
    var wrapper = popup._container.querySelector('.leaflet-popup-content-wrapper');
    if (!wrapper) return;
    var width = wrapper.offsetWidth || 240;
    var height = wrapper.offsetHeight || 320;
    var dLat = Number(target.lat) - Number(station.lat);
    var dLng = Number(target.lng) - Number(station.lng);
    var side;
    var offset;
    if (!dLat && !dLng) {
      side = 'bottom';
      offset = [0, -2];
    } else if (Math.abs(dLat) >= Math.abs(dLng)) {
      side = dLat >= 0 ? 'top' : 'bottom';
      var vertical = Math.round(height + 18);
      offset = [0, side === 'top' ? vertical : -vertical];
    } else {
      side = dLng >= 0 ? 'right' : 'left';
      var horizontal = Math.round(width / 2 + 18);
      offset = [side === 'right' ? -horizontal : horizontal, 0];
    }
    popup.options.offset = offset;
    var classes = popup._container.classList;
    classes.remove(
      'route-popup-arrow-top',
      'route-popup-arrow-bottom',
      'route-popup-arrow-right',
      'route-popup-arrow-left',
    );
    classes.add('route-popup', 'route-popup-arrow-' + side);
    popup.update();
  }

  function makeStationPopup(station) {
    var root = document.createElement('div');
    root.className = 'station-popup';

    var title = document.createElement('strong');
    title.textContent = station.name + '駅';

    var bandIndex = bandIndexFor(station.minutes);
    var band = TIME_BANDS[bandIndex];

    var metric = document.createElement('span');
    metric.className = 'popup-metric';
    metric.textContent = station.nearest
      ? '大学の最寄り駅・バス停(大学まで徒歩約' + station.minutes + '分)'
      : '時刻表ベース: 大学まで約' + station.minutes + '分';

    var bandLabel = document.createElement('span');
    bandLabel.className = 'popup-band';
    var bandDot = document.createElement('span');
    bandDot.className = 'popup-band-dot';
    bandDot.style.setProperty('--band-color', BAND_COLORS[bandIndex]);
    bandDot.setAttribute('aria-hidden', 'true');
    var bandText = document.createElement('span');
    bandText.textContent = '通学時間: ' + band.label;
    bandLabel.appendChild(bandDot);
    bandLabel.appendChild(bandText);

    var dep = document.createElement('span');
    dep.className = 'popup-departure';
    dep.textContent = station.nearest
      ? station.departure + ' までに大学へ向けて出発'
      : station.departure + ' までに駅を出発';

    root.appendChild(title);
    root.appendChild(metric);
    root.appendChild(bandLabel);
    root.appendChild(dep);

    var routeBox = document.createElement('div');
    routeBox.className = 'route-steps';
    routeBox.appendChild(makeEl('p', 'route-status', '経路を読み込み中…'));
    root.appendChild(routeBox);
    return root;
  }

  function makeCampusPopup(university, campus) {
    var root = document.createElement('div');
    root.className = 'station-popup';
    var title = document.createElement('strong');
    var displayName = campusDisplayName(campus);
    title.textContent = displayName;
    root.appendChild(title);
    var universityName = university.name || '';
    if (
      displayName !== universityName &&
      displayName !== universityName + '（メイン）'
    ) {
      var subtitle = document.createElement('span');
      subtitle.className = 'popup-metric';
      subtitle.textContent = universityName;
      root.appendChild(subtitle);
    }
    return root;
  }

  function makeEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
  }

  function decodePolyline(encoded, precision) {
    var factor = Math.pow(10, precision || 4);
    var points = [];
    var index = 0;
    var lat = 0;
    var lng = 0;
    var length = encoded.length;
    var result;
    var shift;
    var byte;
    while (index < length) {
      result = 0;
      shift = 0;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 31) << shift;
        shift += 5;
      } while (byte >= 32);
      lat += result & 1 ? ~(result >> 1) : result >> 1;

      result = 0;
      shift = 0;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 31) << shift;
        shift += 5;
      } while (byte >= 32);
      lng += result & 1 ? ~(result >> 1) : result >> 1;

      points.push([lat / factor, lng / factor]);
    }
    return points;
  }

  function stationKey(station) {
    if (station && station.routeKey) return station.routeKey;
    return (
      station.name +
      '@' +
      Number(station.lat).toFixed(3) +
      ',' +
      Number(station.lng).toFixed(3)
    );
  }

  function routeFilePath(university, computed) {
    if (computed && computed.routeFile) return computed.routeFile;
    if (university && university.routeFile) return university.routeFile;
    return 'data/routes/' + ((computed && computed.id) || university.id) + '.json';
  }

  function loadStationData(university, computed) {
    var id = (computed && computed.id) || (university && university.id);
    if (stationCache.has(id)) return stationCache.get(id);
    if (computed && Array.isArray(computed.stations)) {
      var inline = Promise.resolve(computed.stations);
      stationCache.set(id, inline);
      return inline;
    }
    var url = computed && computed.stationFile;
    if (!url) return Promise.reject(new Error('No stationFile for ' + id));
    var request = fetch(withAssetVersion(url))
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (payload) {
        return Array.isArray(payload && payload.stations) ? payload.stations : [];
      })
      .catch(function (error) {
        stationCache.delete(id);
        throw error;
      });
    stationCache.set(id, request);
    return request;
  }

  function loadUniversityRoutes(university, computed) {
    var id = (computed && computed.id) || university.id;
    if (routeCache.has(id)) return routeCache.get(id);
    var request = fetch(withAssetVersion(routeFilePath(university, computed)))
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .catch(function (error) {
        routeCache.delete(id);
        throw error;
      });
    routeCache.set(id, request);
    return request;
  }

  function timeToMinutes(value) {
    var parts = String(value ?? '').split(':');
    if (parts.length < 2) return NaN;
    var hours = Number(parts[0]);
    var mins = Number(parts[1]);
    if (isNaN(hours) || isNaN(mins)) return NaN;
    return hours * 60 + mins;
  }

  function findRouteBox(popup) {
    var el = popup && popup.getElement ? popup.getElement() : null;
    return el ? el.querySelector('.route-steps') : null;
  }

  function removeRouteLayer() {
    if (routeLayer && map) {
      map.removeLayer(routeLayer);
    }
    routeLayer = null;
  }

  function highlightStation(marker) {
    stationMarkers.forEach(function (entry) {
      var item = entry.marker;
      if (item === marker) {
        item.setRadius(STATION_ACTIVE_RADIUS);
        item.setStyle(STATION_ACTIVE_STYLE);
        if (item.bringToFront) item.bringToFront();
      } else {
        item.setRadius(STATION_RADIUS);
        item.setStyle(STATION_DIM_STYLE);
      }
    });
  }

  function restoreStationStyles() {
    stationMarkers.forEach(function (entry) {
      entry.marker.setRadius(STATION_RADIUS);
      entry.marker.setStyle(STATION_BASE_STYLE);
    });
  }

  function resetStationDisplay() {
    routeRequestId++;
    activeStationMarker = null;
    removeRouteLayer();
    restoreStationStyles();
  }

  function normalizeRouteEntry(entry, routeData) {
    if (!entry || !Array.isArray(entry.legs) || entry.legs.length === 0) return entry;
    if (!Array.isArray(entry.legs[0])) return entry;
    var lines = (routeData && routeData.lines) || [];
    var agencies = (routeData && routeData.agencies) || [];
    return {
      legs: entry.legs.map(function (leg) {
        return {
          mode: leg[0] || '',
          line: lines[leg[2]] || '',
          agency: agencies[leg[3]] || '',
          from: leg[4] || '',
          fc:
            leg[5] != null && leg[6] != null
              ? [Number(leg[5]), Number(leg[6])]
              : null,
          to: leg[7] || '',
          tc:
            leg[8] != null && leg[9] != null
              ? [Number(leg[8]), Number(leg[9])]
              : null,
          dep: leg[10] || '',
          arr: leg[11] || '',
          geom: leg[12] || null,
        };
      }),
    };
  }

  function renderRoutePopup(box, university, station, entry, computed, computedCampus) {
    box.textContent = '';
    var legs =
      entry && Array.isArray(entry.legs) && !station.nearest ? entry.legs : [];
    box.appendChild(makeEl('p', 'route-heading', '大学までの経路'));

    if (legs.length === 0) {
      box.appendChild(
        makeEl(
          'p',
          'route-walk-note',
          station.nearest
            ? 'この地点は大学の最寄り駅・バス停のため、徒歩のみの経路です。'
            : 'この駅の経路情報はないため、徒歩のみの経路を表示しています。',
        ),
      );
    } else {
      var list = makeEl('ol', 'route-legs');
      legs.forEach(function (leg, index) {
        if (index > 0) {
          var prev = legs[index - 1];
          var wait = timeToMinutes(leg.dep) - timeToMinutes(prev.arr);
          var transferLabel =
            (prev.to || leg.from || '乗換駅') +
            'で乗り換え' +
            (isFinite(wait) && wait >= 0 ? '(待ち約' + wait + '分)' : '');
          list.appendChild(makeEl('li', 'route-transfer', transferLabel));
        }
        var item = makeEl('li', 'route-leg');
        item.appendChild(makeEl('span', 'route-line', leg.line || leg.mode || '公共交通'));
        if (leg.agency) {
          item.appendChild(makeEl('span', 'route-agency', leg.agency));
        }
        item.appendChild(
          makeEl('span', 'route-stations', (leg.from || '') + ' → ' + (leg.to || '')),
        );
        item.appendChild(
          makeEl(
            'span',
            'route-times',
            (leg.dep || '--:--') + ' 発 → ' + (leg.arr || '--:--') + ' 着',
          ),
        );
        list.appendChild(item);
      });
      box.appendChild(list);
    }

    var nearest = computed.nearestStation;
    var campusLabel =
      (computedCampus && campusDisplayName(computedCampus)) || computed.campus || '大学';
    if (nearest) {
      box.appendChild(
        makeEl(
          'p',
          'route-walk-note',
          '最寄り駅・バス停の' +
            nearest.name +
            'から' +
            campusLabel +
            'まで徒歩約' +
            nearest.walkMinutes +
            '分です。',
        ),
      );
    }
  }

  function routePointsForLeg(leg, routeData) {
    var geometry =
      leg.geom && routeData && routeData.geometries ? routeData.geometries[leg.geom] : null;
    if (geometry) {
      var decoded = decodePolyline(geometry, 4);
      if (decoded.length > 1) return decoded;
    }
    var fallback = [];
    if (leg.fc) fallback.push(leg.fc);
    if (leg.tc) fallback.push(leg.tc);
    return fallback;
  }

  function addRouteNode(layer, bounds, point, filled) {
    if (!point) return;
    L.circleMarker(point, {
      pane: 'routePane',
      radius: 5,
      color: ROUTE_INK,
      weight: 2,
      opacity: 1,
      fillColor: filled ? ROUTE_INK : ROUTE_CASING,
      fillOpacity: 1,
      interactive: false,
    }).addTo(layer);
    bounds.extend(point);
  }

  function drawRoute(university, station, entry, computed, computedCampus, routeData) {
    removeRouteLayer();
    if (!map) return;

    var layer = L.layerGroup();
    var bounds = L.latLngBounds();
    var campusPoint = computedCampus
      ? [computedCampus.lat, computedCampus.lng]
      : [computed.lat, computed.lng];
    bounds.extend(campusPoint);

    var legs =
      entry && Array.isArray(entry.legs) && !station.nearest ? entry.legs : [];
    legs.forEach(function (leg, index) {
      var points = routePointsForLeg(leg, routeData);
      if (points.length > 1) {
        L.polyline(points, {
          pane: 'routePane',
          color: ROUTE_CASING,
          weight: 8,
          opacity: 0.95,
          interactive: false,
        }).addTo(layer);
        L.polyline(points, {
          pane: 'routePane',
          color: ROUTE_INK,
          weight: 4,
          opacity: 1,
          interactive: false,
        }).addTo(layer);
        points.forEach(function (point) {
          bounds.extend(point);
        });
      }
      if (index === 0) {
        addRouteNode(layer, bounds, leg.fc, true);
      }
      if (index > 0) {
        var prev = legs[index - 1];
        addRouteNode(layer, bounds, leg.fc || prev.tc, false);
      }
      if (index === legs.length - 1) {
        addRouteNode(layer, bounds, leg.tc, true);
      }
    });

    var nearest = computed.nearestStation;
    if (nearest) {
      var walk = [
        [nearest.lat, nearest.lng],
        campusPoint,
      ];
      L.polyline(walk, {
        pane: 'routePane',
        color: ROUTE_CASING,
        weight: 7,
        opacity: 0.9,
        interactive: false,
      }).addTo(layer);
      L.polyline(walk, {
        pane: 'routePane',
        color: ROUTE_INK,
        weight: 3,
        opacity: 0.85,
        dashArray: '6 8',
        interactive: false,
      }).addTo(layer);
      bounds.extend(walk[0]);
    }

    routeLayer = layer.addTo(map);
    if (bounds.isValid()) {
      map.fitBounds(bounds, {
        padding: [60, 60],
        maxZoom: 13,
        animate: false,
      });
    }
  }

  function keepPopupInMap(marker) {
    if (!marker || activeStationMarker !== marker || !map) return;
    var popup = marker.getPopup && marker.getPopup();
    if (!popup || !popup.update) return;
    popup.update();
    var popupEl = popup.getElement ? popup.getElement() : null;
    var mapEl = map.getContainer ? map.getContainer() : null;
    if (!popupEl || !mapEl) return;
    var mapRect = mapEl.getBoundingClientRect();
    var rect = popupEl.getBoundingClientRect();
    var pad = 12;
    var dx = 0;
    var dy = 0;
    if (rect.left < mapRect.left + pad) {
      dx = rect.left - (mapRect.left + pad);
    } else if (rect.right > mapRect.right - pad) {
      dx = rect.right - (mapRect.right - pad);
    }
    if (rect.top < mapRect.top + pad) {
      dy = rect.top - (mapRect.top + pad);
    } else if (rect.bottom > mapRect.bottom - pad) {
      dy = rect.bottom - (mapRect.bottom - pad);
    }
    if (dx || dy) {
      map.panBy([dx, dy], {animate: false});
    }
  }

  function activateStation(university, computed, computedCampus, station, marker, event) {
    var box = findRouteBox(event && event.popup);
    if (!box) return;
    activeStationMarker = marker;
    highlightStation(marker);
    var requestId = ++routeRequestId;
    removeRouteLayer();
    box.textContent = '';
    if (station.nearest) {
      renderRoutePopup(box, university, station, null, computed, computedCampus);
      drawRoute(university, station, null, computed, computedCampus, null);
      orientStationPopup(marker, station, computedCampus || computed);
      keepPopupInMap(marker);
      return;
    }
    box.appendChild(makeEl('p', 'route-status', '経路を読み込み中…'));

    loadUniversityRoutes(university, computed)
      .then(function (routeData) {
        if (requestId !== routeRequestId || activeStationMarker !== marker) return;
        var stations = routeData && routeData.stations ? routeData.stations : null;
        var entry = stations ? stations[stationKey(station)] || null : null;
        entry = normalizeRouteEntry(entry, routeData);
        renderRoutePopup(box, university, station, entry, computed, computedCampus);
        drawRoute(university, station, entry, computed, computedCampus, routeData);
        orientStationPopup(marker, station, computedCampus || computed);
        keepPopupInMap(marker);
      })
      .catch(function () {
        if (requestId !== routeRequestId) return;
        box.textContent = '';
        box.appendChild(
          makeEl('p', 'route-status route-error', '経路情報を取得できませんでした。'),
        );
      });
  }

  function clearLayers() {
    routeRequestId++;
    stationRequestId++;
    activeStationMarker = null;
    removeRouteLayer();
    if (map) {
      if (map.closePopup) map.closePopup();
      stationMarkers.forEach(function (entry) {
        if (entry.marker.closeTooltip) entry.marker.closeTooltip();
      });
    }
    stationMarkers = [];
    if (!map) return;
    if (stationLayer) {
      map.removeLayer(stationLayer);
      stationLayer = null;
    }
    if (campusLayer) {
      map.removeLayer(campusLayer);
      campusLayer = null;
    }
  }

  function setRootColor(color) {
    document.documentElement.style.setProperty('--area-color', color || 'oklch(0.52 0.09 190)');
  }

  function drawCampusMarkers(university, color, activeCampusId) {
    campusLayer = L.layerGroup();
    var bounds = L.latLngBounds();
    university.campuses.forEach(function (campus) {
      var marker = L.marker([campus.lat, campus.lng], {
        icon: makePinIcon(color),
        title: university.name + ' ' + campusDisplayName(campus),
        zIndexOffset: campus.campusId === activeCampusId ? 1000 : 0,
      });
      marker.bindPopup(makeCampusPopup(university, campus), {
        closeButton: true,
        offset: [0, -2],
      });
      if (activeCampusId && campus.campusId !== activeCampusId) {
        marker.setOpacity(0.45);
      }
      marker.addTo(campusLayer);
      bounds.extend([campus.lat, campus.lng]);
    });
    campusLayer.addTo(map);
    return bounds;
  }

  function fitBounds(bounds, maxZoom) {
    if (!bounds || !bounds.isValid()) return;
    map.fitBounds(bounds, {
      padding: [48, 48],
      maxZoom: maxZoom || 14,
      animate: !reduceMotion,
    });
  }

  function renderComputedUniversity(university, computed, computedCampus, activeCampusId, stations) {
    stationLayer = L.layerGroup();
    stationMarkers = [];
    var bounds = L.latLngBounds([[computed.lat, computed.lng], [computed.lat, computed.lng]]);

    stations.forEach(function (station) {
      var marker = L.circleMarker([station.lat, station.lng], {
        radius: STATION_RADIUS,
        color: ROUTE_CASING,
        weight: 1.5,
        fillColor: BAND_COLORS[bandIndexFor(station.minutes)],
        fillOpacity: 1,
      });
      bounds.extend([station.lat, station.lng]);
      marker.bindPopup(makeStationPopup(station), {
        closeButton: true,
        offset: [0, -2],
        maxWidth: 260,
        minWidth: 200,
      });
      marker.bindTooltip(station.name + '駅', {
        direction: 'top',
        offset: [0, -4],
        opacity: 0.92,
      });
      marker.on('popupopen', function (event) {
        activateStation(university, computed, computedCampus, station, marker, event);
      });
      marker.on('popupclose', function () {
        if (activeStationMarker !== marker) return;
        resetStationDisplay();
      });
      stationMarkers.push({marker: marker, station: station});
      marker.addTo(stationLayer);
    });
    stationLayer.addTo(map);
    fitBounds(bounds, 14);

    var nearest = computed.nearestStation;
    var campusLabel = computedCampus ? campusDisplayName(computedCampus) : computed.campus;
    var campusNote = '';
    if (university.campuses.length > 1 && !activeCampusId) {
      campusNote =
        '<p class="result-pending">複数キャンパスのうち、' +
        campusLabel +
        'の通学圏を表示しています。</p>';
    }

    resultEl.innerHTML =
      '<h2>' +
      university.name +
      '</h2>' +
      '<p class="result-campus">' +
      campusLabel +
      (university.prefecture ? ' / ' + university.prefecture : '') +
      '</p>' +
      '<div class="time-block">' +
      '<span class="time-label">1限 開始</span>' +
      '<span class="time-value">' +
      computed.firstPeriod.start +
      '</span>' +
      '<span class="time-end">〜 ' +
      computed.firstPeriod.end +
      '</span>' +
      '</div>' +
      '<p class="result-source">出典: ' +
      '<a href="' +
      computed.firstPeriod.sourceUrl +
      '" target="_blank" rel="noopener noreferrer">' +
      computed.firstPeriod.sourceLabel +
      '</a> (' +
      formatDate(computed.firstPeriod.fetchedAt) +
      '取得)</p>' +
      '<hr class="result-divider" />' +
      '<p class="result-summary">1限' +
      computed.firstPeriod.start +
      '開始。大学の最寄り駅・バス停「' +
      nearest.name +
      '」から大学まで徒歩約' +
      nearest.walkMinutes +
      '分のため、最寄り駅・バス停には' +
      computed.stationArrivalDeadline +
      'までに到着する想定です。' +
      data.meta.queryDateLabel +
      'のダイヤで経路検索し、間に合う駅を表示しています。</p>' +
      campusNote +
      '<dl class="stats">' +
      '<div><dt>対象駅</dt><dd>' +
      stations.length +
      '駅</dd></div>' +
      '<div><dt>最寄り駅・バス停到着期限</dt><dd>' +
      computed.stationArrivalDeadline +
      '</dd></div>' +
      '</dl>';

    resultEl.hidden = false;
    emptyEl.hidden = true;
  }

  function renderPendingUniversity(university, activeCampus, computed, computedCampus) {
    var bounds = drawCampusMarkers(
      university,
      computed ? computed.color : PIN_NEUTRAL,
      activeCampus ? activeCampus.campusId : '',
    );
    fitBounds(
      activeCampus
        ? L.latLngBounds([[activeCampus.lat, activeCampus.lng], [activeCampus.lat, activeCampus.lng]])
        : bounds,
      14,
    );

    var campusLabel = activeCampus ? campusDisplayName(activeCampus) : '';
    var message;
    if (computed && activeCampus && computedCampus && activeCampus.campusId !== computedCampus.campusId) {
      message =
        'このキャンパスの通学圏は準備中です。「' +
        campusDisplayName(computedCampus) +
        '」を選ぶと時刻表ベースの通学圏を表示できます。';
    } else {
      message = 'この大学の通学圏は準備中です。キャンパスの位置のみ表示しています。';
    }

    resultEl.innerHTML =
      '<h2>' +
      university.name +
      '</h2>' +
      '<p class="result-campus">' +
      (campusLabel || university.prefecture || '') +
      (university.regions && university.regions.length
        ? ' / ' + university.regions.join('・')
        : '') +
      '</p>' +
      '<p class="result-pending">' +
      message +
      '</p>' +
      '<dl class="stats">' +
      '<div><dt>キャンパス</dt><dd>' +
      university.campuses.length +
      '</dd></div>' +
      '</dl>';

    resultEl.hidden = false;
    emptyEl.hidden = true;
  }

  function clearSelectionViews() {
    clearLayers();
    resultEl.hidden = true;
    resultEl.innerHTML = '';
    emptyEl.hidden = false;
    campusPickerEl.hidden = true;
    campusEl.innerHTML = '';
    selectEl.value = '';
    setRootColor('');
    currentUniversityId = '';
    currentCampusId = '';
  }

  function renderEmptyView(noResults) {
    clearSelectionViews();
    emptyEl.innerHTML = noResults ? NO_RESULTS_HTML : DEFAULT_EMPTY_HTML;
    map.setView(defaultCenter, defaultZoom, {animate: false});
  }

  function renderSelection() {
    var university = findUniversity(currentUniversityId);
    if (!university) {
      renderEmptyView(false);
      return;
    }
    var activeCampus = null;
    if (currentCampusId) {
      activeCampus =
        university.campuses.find(function (campus) {
          return campus.campusId === currentCampusId;
        }) || null;
    }
    var preferredCampus = activeCampus;
    if (!preferredCampus && university.campuses && university.campuses.length > 0) {
      preferredCampus =
        university.campuses.find(function (campus) {
          return campus.isMain;
        }) || university.campuses[0];
    }
    var computed = findComputed(university, preferredCampus);
    var computedCampus = findComputedCampus(university, computed);
    var pendingComputed = computed;
    var pendingComputedCampus = computedCampus;
    if (!pendingComputed) {
      var anyComputed = computedCandidates(university);
      if (anyComputed.length > 0) {
        pendingComputed = anyComputed[0];
        pendingComputedCampus = findComputedCampus(university, pendingComputed);
      }
    }

    clearLayers();
    selectEl.value = university.id;
    setRootColor(pendingComputed ? pendingComputed.color : '');

    var showComputed =
      computed &&
      (!currentCampusId ||
        (computedCampus && currentCampusId === computedCampus.campusId));

    if (showComputed) {
      drawCampusMarkers(
        university,
        computed.color,
        currentCampusId || '',
      );
      resultEl.innerHTML =
        '<h2>' +
        university.name +
        '</h2>' +
        '<p class="result-campus">' +
        ((computedCampus && campusDisplayName(computedCampus)) || computed.campus || '') +
        '</p>' +
        '<p class="result-pending">通学圏データを読み込み中…</p>';
      resultEl.hidden = false;
      emptyEl.hidden = true;
      var stationRequest = stationRequestId;
      loadStationData(university, computed)
        .then(function (stations) {
          if (stationRequest !== stationRequestId) return;
          renderComputedUniversity(
            university,
            computed,
            computedCampus,
            currentCampusId,
            stations,
          );
        })
        .catch(function () {
          if (stationRequest !== stationRequestId) return;
          resultEl.innerHTML =
            '<h2>' +
            university.name +
            '</h2>' +
            '<p class="result-campus">' +
            ((computedCampus && campusDisplayName(computedCampus)) || computed.campus || '') +
            '</p>' +
            '<p class="result-pending">通学圏データを取得できませんでした。ページを再読み込みしてください。</p>';
          resultEl.hidden = false;
          emptyEl.hidden = true;
        });
    } else {
      renderPendingUniversity(university, activeCampus, pendingComputed, pendingComputedCampus);
    }

    if (window.matchMedia('(max-width: 820px)').matches) {
      document.querySelector('.map-wrap').scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    }

    requestAnimationFrame(function () {
      if (map) map.invalidateSize();
    });
  }

  function updateCampusSelect(university) {
    populateCampusOptions(university);
    campusEl.value = currentCampusId;
  }

  function selectUniversity(id, preferredCampusId) {
    var university = findUniversity(id);
    if (!university) {
      renderEmptyView(false);
      return;
    }
    currentUniversityId = id;
    currentCampusId = '';
    updateCampusSelect(university);
    if (preferredCampusId) {
      var exists = university.campuses.some(function (campus) {
        return campus.campusId === preferredCampusId;
      });
      if (exists) {
        currentCampusId = preferredCampusId;
        campusEl.value = preferredCampusId;
      }
    }
    renderSelection();
    setHash(id, currentCampusId, true);
  }

  function onCampusChange() {
    currentCampusId = campusEl.value;
    renderSelection();
    setHash(currentUniversityId, currentCampusId, true);
  }

  function hideStationSuggestions() {
    stationIndexMatches = [];
    if (!stationSuggestionsEl) return;
    stationSuggestionsEl.hidden = true;
    stationSuggestionsEl.textContent = '';
    if (stationSearchEl) stationSearchEl.setAttribute('aria-expanded', 'false');
  }

  function setStationSearchStatus(text) {
    if (stationSearchStatusEl) stationSearchStatusEl.textContent = text || '';
  }

  function hideStationResult() {
    if (!stationResultEl) return;
    stationResultEl.hidden = true;
    stationResultEl.textContent = '';
  }

  function loadStationIndex() {
    if (stationIndex) return Promise.resolve(stationIndex);
    if (stationIndexRequest) return stationIndexRequest;
    var request = fetch(withAssetVersion('data/station-index.json'))
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (payload) {
        if (
          !payload ||
          !Array.isArray(payload.stations) ||
          !Array.isArray(payload.universityIds)
        ) {
          throw new Error('Invalid station index');
        }
        stationIndex = payload;
        return payload;
      })
      .catch(function (error) {
        stationIndex = null;
        if (stationIndexRequest === request) stationIndexRequest = null;
        throw error;
      });
    stationIndexRequest = request;
    return request;
  }

  function findUniversityByComputedName(name) {
    var key = normalizeName(name);
    for (var i = 0; i < allUniversities.length; i++) {
      if (normalizeName(allUniversities[i].name) === key) return allUniversities[i];
    }
    return null;
  }

  function matchStations(query) {
    var payload = stationIndex;
    if (!payload || !Array.isArray(payload.stations)) return [];
    var exact = [];
    var prefix = [];
    var rest = [];
    payload.stations.forEach(function (station) {
      if (!Array.isArray(station) || !station[0]) return;
      var name = normalizeQuery(station[0]);
      if (!name || name.indexOf(query) === -1) return;
      if (name === query) exact.push(station);
      else if (name.indexOf(query) === 0) prefix.push(station);
      else rest.push(station);
    });
    return exact.concat(prefix, rest).slice(0, 8);
  }

  function formatStationReachMeta(minutes, departure, transfers) {
    return (
      '約' +
      (Number(minutes) || 0) +
      '分・' +
      (departure || '--:--') +
      '発・乗換' +
      (Number(transfers) || 0) +
      '回'
    );
  }

  function renderStationSuggestions(matches) {
    stationIndexMatches = matches;
    if (!stationSuggestionsEl) return;
    stationSuggestionsEl.textContent = '';
    matches.forEach(function (station) {
      var reach = Array.isArray(station[3]) ? station[3] : [];
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'station-suggestion';
      button.setAttribute('role', 'option');
      button.appendChild(makeEl('span', 'station-suggestion-name', String(station[0] ?? '')));
      button.appendChild(makeEl('span', 'station-suggestion-meta', reach.length + '件'));
      button.addEventListener('click', function () {
        selectStationResult(station);
      });
      stationSuggestionsEl.appendChild(button);
    });
    stationSuggestionsEl.hidden = false;
    if (stationSearchEl) stationSearchEl.setAttribute('aria-expanded', 'true');
  }

  function applyStationQuery(query) {
    var matches = matchStations(query);
    if (matches.length === 0) {
      hideStationSuggestions();
      setStationSearchStatus('該当する駅がありません');
      return;
    }
    renderStationSuggestions(matches);
    setStationSearchStatus('候補 ' + matches.length + '件');
  }

  function onStationSearchInput() {
    if (!stationSearchEl) return;
    var query = normalizeQuery(stationSearchEl.value);
    if (!query) {
      hideStationSuggestions();
      setStationSearchStatus('');
      hideStationResult();
      return;
    }
    if (!stationIndex) {
      hideStationSuggestions();
      setStationSearchStatus('駅データを読み込み中…');
      var token = ++stationSearchToken;
      loadStationIndex()
        .then(function () {
          if (token !== stationSearchToken) return;
          if (normalizeQuery(stationSearchEl.value) !== query) return;
          applyStationQuery(query);
        })
        .catch(function () {
          if (token !== stationSearchToken) return;
          hideStationSuggestions();
          setStationSearchStatus('駅データを取得できませんでした。');
        });
      return;
    }
    applyStationQuery(query);
  }

  function selectStationResult(station) {
    if (!station || !stationResultEl) return;
    var payload = stationIndex;
    var universityIds =
      payload && Array.isArray(payload.universityIds) ? payload.universityIds : [];
    var reach = Array.isArray(station[3]) ? station[3].slice() : [];
    reach.sort(function (a, b) {
      return (Number(a && a[1]) || 0) - (Number(b && b[1]) || 0);
    });

    var list = makeEl('div', 'station-reach-list');
    var rowCount = 0;
    reach.forEach(function (entry) {
      if (!Array.isArray(entry)) return;
      var computed = computedById.get(universityIds[entry[0]]);
      if (!computed) return;
      var university = findUniversityByComputedName(computed.name);
      if (!university) return;
      var campus = findComputedCampus(university, computed);

      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'station-reach-item';

      var dot = makeEl('span', 'station-reach-dot');
      dot.style.backgroundColor = computed.color || '';
      dot.style.setProperty('--dot-color', computed.color || '');
      dot.setAttribute('aria-hidden', 'true');

      var main = makeEl('span', 'station-reach-main');
      main.appendChild(makeEl('span', 'station-reach-name', university.name));
      main.appendChild(
        makeEl(
          'span',
          'station-reach-campus',
          campus ? campusDisplayName(campus) : computed.campus || '',
        ),
      );

      row.appendChild(dot);
      row.appendChild(main);
      row.appendChild(
        makeEl(
          'span',
          'station-reach-meta',
          formatStationReachMeta(entry[1], entry[2], entry[3]),
        ),
      );
      row.addEventListener('click', function () {
        selectUniversity(university.id, campus ? campus.campusId : '');
      });
      list.appendChild(row);
      rowCount++;
    });

    stationResultEl.textContent = '';
    stationResultEl.appendChild(makeEl('h2', '', String(station[0] ?? '')));
    stationResultEl.appendChild(
      makeEl(
        'p',
        'result-campus',
        'この駅から通学できる大学・キャンパス（' + rowCount + '件）',
      ),
    );
    stationResultEl.appendChild(list);
    stationResultEl.hidden = false;

    hideStationSuggestions();
    setStationSearchStatus('');
    if (stationSearchEl) stationSearchEl.value = String(station[0] ?? '');
  }

  function onStationSearchKeydown(event) {
    if (!event) return;
    if (event.key === 'Escape') {
      hideStationSuggestions();
      setStationSearchStatus('');
      return;
    }
    if (event.key === 'Enter' && stationIndexMatches.length > 0) {
      event.preventDefault();
      selectStationResult(stationIndexMatches[0]);
    }
  }

  function onDocumentClick(event) {
    if (!stationSearchBoxEl) return;
    var target = event && event.target;
    if (target && stationSearchBoxEl.contains(target)) return;
    hideStationSuggestions();
  }

  function setHash(id, campusId, replace) {
    var hash = '';
    if (id) {
      hash = '#' + encodeURIComponent(id);
      if (campusId) hash += '@' + encodeURIComponent(campusId);
    }
    var next = hash || window.location.pathname + window.location.search;
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', next);
    } else if (replace) {
      window.location.hash = hash;
    }
  }

  function parseHash() {
    var raw = window.location.hash.replace(/^#/, '');
    if (!raw) return null;
    try {
      raw = decodeURIComponent(raw);
    } catch (err) {
      return null;
    }
    var parts = raw.split('@');
    var id = parts[0];
    var campusId = parts[1] || '';
    var legacy = computedList.find(function (computed) {
      return computed.id === id;
    });
    if (legacy) {
      var matched = allUniversities.find(function (university) {
        return normalizeName(university.name) === normalizeName(legacy.name);
      });
      if (matched) id = matched.id;
    }
    if (!findUniversity(id)) return null;
    return {id: id, campusId: campusId};
  }

  function onFilterChange() {
    var filtered = rebuildUniversityOptions();
    var stillVisible =
      currentUniversityId &&
      filtered.some(function (university) {
        return university.id === currentUniversityId;
      });
    if (currentUniversityId && !stillVisible) {
      clearSelectionViews();
      setHash('', '', true);
      emptyEl.innerHTML = filtered.length === 0 ? NO_RESULTS_HTML : DEFAULT_EMPTY_HTML;
      if (map) map.setView(defaultCenter, defaultZoom, {animate: false});
    } else if (!currentUniversityId) {
      emptyEl.innerHTML = filtered.length === 0 ? NO_RESULTS_HTML : DEFAULT_EMPTY_HTML;
    }
  }

  if (!window.L || !data) {
    statusEl.textContent =
      '地図を読み込めませんでした。インターネット接続を確認して、ページを再読み込みしてください。';
    statusEl.classList.add('is-error');
    selectEl.disabled = true;
    return;
  }

  renderTimeLegend();
  populateRegionFilter();

  map = L.map(mapEl, {
    center: defaultCenter,
    zoom: defaultZoom,
    zoomControl: false,
    preferCanvas: true,
  });
  mapReady = true;
  if (/[?&]debug=1\b/.test(window.location.search)) {
    window.__reachMap = map;
  }

  routePane = map.createPane('routePane');
  routePane.style.zIndex = 450;
  routePane.style.pointerEvents = 'none';

  L.control.zoom({position: 'bottomright'}).addTo(map);

  var tileLayer = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
  }).addTo(map);

  var hadTileError = false;
  tileLayer.on('tileerror', function () {
    hadTileError = true;
    statusEl.textContent =
      '地図タイルを読み込めませんでした。インターネット接続を確認してください。';
    statusEl.classList.add('is-error');
    statusEl.hidden = false;
  });
  tileLayer.on('load', function () {
    if (!hadTileError) statusEl.hidden = true;
  });

  if ('ResizeObserver' in window) {
    new ResizeObserver(function () {
      map.invalidateSize();
    }).observe(mapEl);
  }

  rebuildUniversityOptions();
  clearSelectionViews();
  emptyEl.innerHTML = DEFAULT_EMPTY_HTML;

  var initial = parseHash();
  if (initial) {
    selectEl.value = initial.id;
    selectUniversity(initial.id, initial.campusId);
  } else {
    map.setView(defaultCenter, defaultZoom, {animate: false});
  }

  searchEl.addEventListener('input', onFilterChange);
  regionEl.addEventListener('change', onFilterChange);
  if (reachabilityFilterEl) {
    reachabilityFilterEl.addEventListener('click', function () {
      reachabilityOnly = !reachabilityOnly;
      reachabilityFilterEl.setAttribute('aria-pressed', reachabilityOnly ? 'true' : 'false');
      onFilterChange();
    });
  }
  selectEl.addEventListener('change', function () {
    if (!selectEl.value) {
      clearSelectionViews();
      setHash('', '', true);
      map.setView(defaultCenter, defaultZoom, {animate: false});
      return;
    }
    selectUniversity(selectEl.value, '');
  });
  campusEl.addEventListener('change', onCampusChange);

  if (stationSearchEl) {
    stationSearchEl.setAttribute('aria-expanded', 'false');
    stationSearchEl.addEventListener('input', onStationSearchInput);
    stationSearchEl.addEventListener('keydown', onStationSearchKeydown);
  }
  if (stationSuggestionsEl) stationSuggestionsEl.hidden = true;
  if (stationResultEl) stationResultEl.hidden = true;
  document.addEventListener('click', onDocumentClick);

  window.addEventListener('hashchange', function () {
    var parsed = parseHash();
    if (!parsed) {
      clearSelectionViews();
      map.setView(defaultCenter, defaultZoom, {animate: false});
      return;
    }
    selectEl.value = parsed.id;
    selectUniversity(parsed.id, parsed.campusId);
  });
})();
