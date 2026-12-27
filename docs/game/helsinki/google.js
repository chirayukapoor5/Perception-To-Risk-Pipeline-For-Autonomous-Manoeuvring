const destinationTitle = document.querySelector('#destination');
const googleLink = document.querySelector('#open-google');
const setup = document.querySelector('#setup');
const setupTitle = document.querySelector('#setup-title');
const status = document.querySelector('#status');
const keyForm = document.querySelector('#key-form');
const keyInput = document.querySelector('#key');
const retry = document.querySelector('#retry');
const mapRegion = document.querySelector('#map');

async function loadDestination() {
  const id = new URLSearchParams(location.search).get('id');
  if (!id || !/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) {
    showStatus('Open the 3D view from a destination in the game.', true);
    return;
  }

  let destination;
  try {
    const response = await fetch('./district.json');
    if (!response.ok) throw new Error('Destination data unavailable');
    const { addresses } = await response.json();
    destination = Array.isArray(addresses) ? addresses[Number(id)] : undefined;
  } catch {
    showStatus('Could not load the destination data. Reload the page to try again.', true);
    return;
  }
  if (
    typeof destination?.label !== 'string' ||
    !Number.isFinite(destination.lat) || Math.abs(destination.lat) > 90 ||
    !Number.isFinite(destination.lon) || Math.abs(destination.lon) > 180
  ) {
    showStatus('This destination is unavailable. Choose a destination in the game.', true);
    return;
  }

  const { label, lat, lon } = destination;
  destinationTitle.textContent = label;
  document.querySelector('#back').href = './?address=' + encodeURIComponent(label);
  document.title = `${label} · Google Maps 3D`;
  const googleUrl = new URL('https://www.google.com/maps/search/');
  googleUrl.search = new URLSearchParams({ api: '1', query: `${lat},${lon}` });
  googleLink.href = googleUrl.href;
  googleLink.hidden = false;
  showStatus('You can load an interactive 3D map with your Google Maps key, or open the address in Google Maps.');
  keyForm.hidden = false;

  keyForm.addEventListener('submit', event => {
    event.preventDefault();
    const key = keyInput.value.trim();
    if (!key) {
      showStatus('Enter your Maps JavaScript API key.', true);
      keyInput.focus();
      return;
    }

    keyInput.value = '';
    keyForm.hidden = true;
    loadMap(key, label, { lat, lng: lon });
  });
}

function showStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function loadMap(key, label, coordinates) {
  setup.classList.add('compact');
  setupTitle.hidden = true;
  showStatus('Loading Google Maps 3D…');

  const script = document.createElement('script');
  let failed = false;
  const timer = setTimeout(() => {
    fail('The 3D map took too long to render. Check your connection or open the destination in Google Maps.');
  }, 40000);

  function fail(message) {
    if (failed) return;
    failed = true;
    clearTimeout(timer);
    script.remove();
    mapRegion.replaceChildren();
    mapRegion.hidden = true;
    setup.hidden = false;
    setup.classList.remove('compact');
    setupTitle.hidden = false;
    setupTitle.textContent = 'Could not load the 3D map';
    showStatus(message, true);
    retry.hidden = false;
  }

  window.gm_authFailure = () => {
    fail('Google rejected the key. Check that Maps JavaScript API is enabled and that your key allows this website.');
  };

  window.initDestinationMap = async () => {
    script.remove();
    if (failed) return;
    try {
      const { Map3DElement, Marker3DElement } = await google.maps.importLibrary('maps3d');
      if (failed) return;
      const map = new Map3DElement({
        center: { ...coordinates, altitude: 0 },
        tilt: 62,
        range: 420,
        mode: 'SATELLITE',
        description: `3D imagery around ${label}`,
      });
      map.append(new Marker3DElement({ position: coordinates, label, drawsWhenOccluded: true }));
      map.addEventListener('gmp-error', () => {
        fail('The 3D renderer could not start. Check your connection and your browser’s WebGL and hardware acceleration settings.');
      }, { once: true });
      map.addEventListener('gmp-steadychange', event => {
        if (failed || !event.isSteady) return;
        clearTimeout(timer);
        setup.hidden = true;
      });
      mapRegion.hidden = false;
      mapRegion.append(map);
    } catch {
      fail('Google Maps 3D is unavailable. Check your connection and key settings, or open the destination in Google Maps.');
    }
  };

  const scriptUrl = new URL('https://maps.googleapis.com/maps/api/js');
  scriptUrl.search = new URLSearchParams({
    key,
    v: 'weekly',
    loading: 'async',
    libraries: 'maps3d',
    callback: 'initDestinationMap',
  });
  script.async = true;
  script.src = scriptUrl.href;
  script.onerror = () => fail('The Google Maps script did not load. Check your connection or open the destination in Google Maps.');
  document.head.append(script);
}

window.addEventListener('pagehide', () => { keyInput.value = ''; });
void loadDestination();
