# @mapconductor/vue-for-googlemaps

Google Maps provider for the MapConductor Vue SDK. The map logic is
`@mapconductor/js-for-googlemaps`; this package adds `<GoogleMapView>` (3D,
`Map3DElement`), `<GoogleMapView2D>` (`google.maps.Map`) and
`useGoogleMapViewState()`.

```vue
<script setup lang="ts">
import { createGeoPoint, createMapCameraPosition } from '@mapconductor/js-sdk-core';
import { Marker } from '@mapconductor/js-sdk-vue';
import { GoogleMapDesign, GoogleMapView2D, useGoogleMapViewState } from '@mapconductor/vue-for-googlemaps';

const tokyo = createGeoPoint({ latitude: 35.681, longitude: 139.767 });
const state = useGoogleMapViewState({
  apiKey: 'YOUR_GOOGLE_MAPS_API_KEY',
  mapDesignType: GoogleMapDesign.Normal,
  cameraPosition: createMapCameraPosition({ position: tokyo, zoom: 12 }),
});
</script>

<template>
  <GoogleMapView2D :state="state" map-id="DEMO_MAP_ID" style="height: 400px">
    <Marker :position="tokyo" />
  </GoogleMapView2D>
</template>
```

Same props as react-for-googlemaps' views, except: `class` / `style` go on the
outer element, callbacks can be written as `@map-click`, `@camera-move-end`,
..., and the children are the default slot. The 3D view takes only the
Normal, Satellite and Hybrid designs and needs a map ID and `version="alpha"`.
The API key is read when the map is created; a new `map-id` recreates the map.
A full example is in `../examples/basic`.
